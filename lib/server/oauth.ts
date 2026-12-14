import { createHash, createHmac } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { rapportAdminApp } from "./admin";
import { safeEqual } from "./apiKey";
import { memberStatus, RAPPORT_WEB_KEY, type CrmUser } from "./auth";

// OAuth 2.1 sans base de données pour le connecteur MCP : chaque personne se connecte avec
// l'e-mail et le mot de passe de son compte CRM. Clients, codes et jetons sont signés (HMAC),
// donc rien à stocker. Secret : OAUTH_SECRET sur Vercel, sinon dérivé de CRM_API_KEY.

export const ACCESS_TTL = 60 * 60; // 1 h
const CODE_TTL = 5 * 60; // 5 min
const REFRESH_TTL = 60 * 60 * 24 * 30; // 30 jours

function secret(): string {
  const own = process.env.OAUTH_SECRET?.trim();
  if (own) return own;
  const key = (process.env.CRM_API_KEY ?? "").split(",")[0]?.trim();
  if (!key) throw new Error("OAUTH_SECRET (ou CRM_API_KEY) absente sur Vercel");
  return createHmac("sha256", key).update("netforce-mcp-oauth").digest("hex");
}

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");

export function sign(payload: Record<string, unknown>): string {
  const body = b64(JSON.stringify(payload));
  return `${body}.${createHmac("sha256", secret()).update(body).digest("base64url")}`;
}

/** Vérifie la signature, le type et l'expiration. Renvoie le contenu ou null. */
export function verify<T extends Record<string, unknown>>(token: string, typ: string): T | null {
  const [body, mac] = (token ?? "").split(".");
  if (!body || !mac) return null;
  let expected: string;
  try {
    expected = createHmac("sha256", secret()).update(body).digest("base64url");
  } catch {
    return null;
  }
  if (!safeEqual(mac, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T & { typ?: string; exp?: number };
    if (p.typ !== typ) return null;
    if (typeof p.exp === "number" && p.exp < Date.now() / 1000) return null;
    return p;
  } catch {
    return null;
  }
}

const now = () => Math.floor(Date.now() / 1000);

// ---------- Clients (enregistrement dynamique) ----------

export function registerClient(redirectUris: string[], name: string): string {
  return sign({ typ: "client", r: redirectUris, n: name.slice(0, 80) });
}

export function readClient(clientId: string): { r: string[]; n: string } | null {
  return verify<{ r: string[]; n: string }>(clientId, "client");
}

export function validRedirect(uri: string): boolean {
  try {
    const u = new URL(uri);
    return u.protocol === "https:" || u.hostname === "localhost" || u.hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

// ---------- Connexion e-mail + mot de passe ----------

export type LoginResult = { ok: true; user: CrmUser } | { ok: false; error: string };

export async function loginWithPassword(email: string, password: string): Promise<LoginResult> {
  let r: Response;
  try {
    r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${RAPPORT_WEB_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    });
  } catch {
    return { ok: false, error: "Service de connexion injoignable : réessaie dans un instant." };
  }
  const j = (await r.json().catch(() => ({}))) as { localId?: string; email?: string; error?: { message?: string } };
  if (!r.ok || !j.localId) {
    const m = j.error?.message ?? "";
    if (/TOO_MANY_ATTEMPTS/.test(m)) return { ok: false, error: "Trop d'essais : réessaie dans quelques minutes." };
    if (/USER_DISABLED/.test(m)) return { ok: false, error: "Ce compte est désactivé." };
    return { ok: false, error: "E-mail ou mot de passe incorrect." };
  }
  const user = await userIfMember(j.localId, j.email ?? email);
  if (!user) return { ok: false, error: "Ce compte n'est pas membre du CRM : demande à un admin de t'ajouter dans Équipe et accès." };
  return { ok: true, user };
}

/** Relit le compte (création, statut membre). Null si le compte n'existe plus ou n'est plus membre. */
export async function userIfMember(uid: string, email: string): Promise<CrmUser | null> {
  let createdAt: string | undefined;
  const app = rapportAdminApp();
  if (app) {
    try {
      const rec = await getAuth(app).getUser(uid);
      if (rec.disabled) return null;
      createdAt = new Date(rec.metadata.creationTime).toISOString();
      email = rec.email ?? email;
    } catch {
      return null;
    }
  }
  const { member, isAdmin } = await memberStatus(uid, email, createdAt);
  return member ? { uid, email, isAdmin } : null;
}

// ---------- Codes et jetons ----------

export function issueCode(p: { user: CrmUser; clientId: string; redirectUri: string; challenge: string }): string {
  return sign({ typ: "code", u: p.user.uid, e: p.user.email, c: p.clientId, r: p.redirectUri, pk: p.challenge, exp: now() + CODE_TTL });
}

export function redeemCode(code: string, clientId: string, redirectUri: string, verifier: string) {
  const p = verify<{ u: string; e: string; c: string; r: string; pk: string }>(code, "code");
  if (!p || p.c !== clientId || p.r !== redirectUri) return null;
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  if (!safeEqual(challenge, p.pk)) return null;
  return { uid: p.u, email: p.e };
}

export function issueTokens(uid: string, email: string, clientId: string) {
  return {
    access_token: sign({ typ: "access", u: uid, e: email, exp: now() + ACCESS_TTL }),
    token_type: "Bearer",
    expires_in: ACCESS_TTL,
    refresh_token: sign({ typ: "refresh", u: uid, e: email, c: clientId, exp: now() + REFRESH_TTL }),
  };
}

export function readRefresh(token: string, clientId: string) {
  const p = verify<{ u: string; e: string; c: string }>(token, "refresh");
  return p && p.c === clientId ? { uid: p.u, email: p.e } : null;
}

/** Jeton d'accès OAuth valide : renvoie le compte, sinon null. */
export function readAccess(token: string): { uid: string; email: string } | null {
  const p = verify<{ u: string; e: string }>(token, "access");
  return p ? { uid: p.u, email: p.e } : null;
}

// ---------- Métadonnées ----------

export function origin(req: Request): string {
  const h = req.headers;
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  return host ? `${proto}://${host}` : new URL(req.url).origin;
}

export function authServerMetadata(base: string) {
  return {
    issuer: base,
    authorization_endpoint: `${base}/api/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["crm"],
  };
}

export function resourceMetadata(base: string) {
  return {
    resource: `${base}/api/mcp`,
    authorization_servers: [base],
    bearer_methods_supported: ["header"],
    scopes_supported: ["crm"],
    resource_name: "CRM Netforce",
  };
}

export const JSON_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version",
  "Cache-Control": "no-store",
};
