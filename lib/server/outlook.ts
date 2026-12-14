// Boîtes mail Outlook / Microsoft 365 branchées au CRM (lecture ; la boîte d'envoi peut aussi envoyer).
// Chaque boîte est connectée une fois par un admin (connexion Microsoft officielle, OAuth) ; le CRM garde un jeton
// de renouvellement chiffré et lit les mails via Microsoft Graph. Claude y accède par le connecteur MCP du CRM.
//
// Variables Vercel : MS_CLIENT_ID, MS_CLIENT_SECRET (application Azure « Netforce CRM »),
// MS_TENANT_ID facultatif (défaut « common » : comptes professionnels et personnels),
// MAIL_ENCRYPTION_KEY facultatif (sinon la clé de chiffrement est dérivée de MS_CLIENT_SECRET).
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { safeEqual } from "./apiKey";
import { store } from "./store";

export const MAIL_COLLECTION = "mailAccounts";
/** Lecture des mails + identité + renouvellement de l'accès sans reconnexion. */
export const SCOPES = ["offline_access", "User.Read", "Mail.Read"];
/** Boîte d'envoi (Laurent) : en plus, envoi des mails du CRM en son nom, depuis sa vraie boîte. */
export const SEND_SCOPES = [...SCOPES, "Mail.Send"];
const scopesOf = (send?: boolean) => (send ? SEND_SCOPES : SCOPES);

export interface MailAccountRecord {
  id: string;
  email: string;
  name: string;
  /** Jeton de renouvellement Microsoft, chiffré (AES-256-GCM). */
  refreshToken: string;
  connectedBy: string;
  connectedAt: string;
  /** Dernière erreur d'accès (jeton expiré, accès retiré…) : il faut reconnecter la boîte. */
  lastError?: string | null;
  lastUsedAt?: string | null;
  /** Autorisation d'envoyer (Mail.Send) accordée à la connexion. */
  canSend?: boolean;
}

export interface MailMessage {
  mailbox: string;
  id: string;
  subject: string;
  from: string;
  fromName: string;
  to: string[];
  date: string;
  preview: string;
  webLink: string;
  hasAttachments: boolean;
}

export class OutlookError extends Error {}

export const outlookConfigured = () => !!(process.env.MS_CLIENT_ID?.trim() && process.env.MS_CLIENT_SECRET?.trim());
const tenant = () => process.env.MS_TENANT_ID?.trim() || "common";
const authBase = () => `https://login.microsoftonline.com/${encodeURIComponent(tenant())}/oauth2/v2.0`;
const GRAPH = "https://graph.microsoft.com/v1.0";

// --- Chiffrement du jeton ---

function key() {
  const base = process.env.MAIL_ENCRYPTION_KEY?.trim() || process.env.MS_CLIENT_SECRET?.trim() || "";
  if (!base) throw new OutlookError("Connexion Outlook non configurée (MS_CLIENT_SECRET manquant sur Vercel).");
  return createHash("sha256").update(`netforce-mail-tokens:${base}`).digest();
}
export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${data.toString("base64url")}`;
}
export function unseal(box: string): string {
  const [v, iv, tag, data] = box.split(".");
  if (v !== "v1" || !iv || !tag || !data) throw new OutlookError("Jeton illisible : reconnecte la boîte.");
  try {
    const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
  } catch {
    throw new OutlookError("Jeton illisible (clé changée ?) : reconnecte la boîte.");
  }
}

// --- « state » OAuth signé : qui a lancé la connexion, valable 10 minutes ---

export function signState(payload: { uid: string; email: string; back?: string; send?: boolean }): string {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Date.now() + 10 * 60_000, n: randomBytes(8).toString("hex") })).toString("base64url");
  const sig = createHmac("sha256", key()).update(body).digest("base64url");
  return `${body}.${sig}`;
}
export function readState(state: string): { uid: string; email: string; back?: string; send?: boolean } {
  const [body, sig] = state.split(".");
  if (!body || !sig || !safeEqual(sig, createHmac("sha256", key()).update(body).digest("base64url"))) throw new OutlookError("Lien de connexion invalide.");
  const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { uid: string; email: string; back?: string; send?: boolean; exp: number };
  if (!p.exp || p.exp < Date.now()) throw new OutlookError("Lien de connexion expiré : recommence.");
  return p;
}

export function authorizeUrl(redirectUri: string, state: string, send = false): string {
  const u = new URL(`${authBase()}/authorize`);
  u.searchParams.set("client_id", process.env.MS_CLIENT_ID!.trim());
  u.searchParams.set("response_type", "code");
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("response_mode", "query");
  u.searchParams.set("scope", scopesOf(send).join(" "));
  u.searchParams.set("state", state);
  // Toujours proposer le choix du compte : on branche une boîte différente à chaque fois.
  u.searchParams.set("prompt", "select_account");
  return u.toString();
}

async function tokenRequest(params: Record<string, string>, send = false) {
  const r = await fetch(`${authBase()}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: process.env.MS_CLIENT_ID!.trim(), client_secret: process.env.MS_CLIENT_SECRET!.trim(), scope: scopesOf(send).join(" "), ...params }),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; error?: string; error_description?: string };
  if (!r.ok || !j.access_token) throw new OutlookError(`Microsoft a refusé l'accès${j.error ? ` (${j.error})` : ""} : reconnecte la boîte.`);
  return j as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
}

/** Retour de la connexion Microsoft : enregistre la boîte (ou la met à jour si elle était déjà branchée). */
export async function connectFromCode(code: string, redirectUri: string, by: string, send = false): Promise<MailAccountRecord> {
  const t = await tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri }, send);
  const canSend = send && /(^|\s|\/)Mail\.Send(\s|$)/i.test(t.scope ?? "");
  if (send && !canSend) throw new OutlookError("Microsoft n'a pas accordé l'envoi de mails (Mail.Send) : ajoute cette autorisation à l'application Azure, puis recommence.");
  if (!t.refresh_token) throw new OutlookError("Microsoft n'a pas donné d'accès durable (offline_access) : vérifie les autorisations de l'application.");
  const me = await graph<{ mail?: string; userPrincipalName?: string; displayName?: string }>(t.access_token, "/me?$select=mail,userPrincipalName,displayName");
  const email = String(me.mail || me.userPrincipalName || "").toLowerCase();
  if (!email) throw new OutlookError("Adresse de la boîte introuvable.");
  const id = createHash("sha256").update(email).digest("hex").slice(0, 24);
  const rec: MailAccountRecord = { id, email, name: me.displayName || email, refreshToken: seal(t.refresh_token), connectedBy: by, connectedAt: new Date().toISOString(), lastError: null, lastUsedAt: null, canSend };
  await (await store()).set(MAIL_COLLECTION, id, rec as unknown as Record<string, unknown>);
  tokens.set(id, { token: t.access_token, until: Date.now() + ((t.expires_in ?? 3600) - 120) * 1000 });
  return rec;
}

export async function listAccounts(): Promise<MailAccountRecord[]> {
  const rows = (await (await store()).list(MAIL_COLLECTION)) as unknown as MailAccountRecord[];
  return rows.sort((a, b) => a.email.localeCompare(b.email));
}

export async function removeAccount(id: string) {
  tokens.delete(id);
  await (await store()).remove(MAIL_COLLECTION, id);
}

// Jetons d'accès en mémoire (valables environ une heure).
const tokens = new Map<string, { token: string; until: number }>();

async function accessToken(acc: MailAccountRecord): Promise<string> {
  const c = tokens.get(acc.id);
  if (c && c.until > Date.now()) return c.token;
  const s = await store();
  try {
    const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: unseal(acc.refreshToken) }, !!acc.canSend);
    tokens.set(acc.id, { token: t.access_token, until: Date.now() + ((t.expires_in ?? 3600) - 120) * 1000 });
    // Microsoft renouvelle le jeton de renouvellement : on garde le dernier.
    await s.update(MAIL_COLLECTION, acc.id, { ...(t.refresh_token ? { refreshToken: seal(t.refresh_token) } : {}), lastError: null, lastUsedAt: new Date().toISOString() });
    return t.access_token;
  } catch (e) {
    await s.update(MAIL_COLLECTION, acc.id, { lastError: e instanceof Error ? e.message : String(e) }).catch(() => null);
    throw e;
  }
}

async function graph<T>(token: string, path: string): Promise<T> {
  const r = await fetch(`${GRAPH}${path}`, { headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' } });
  const j = (await r.json().catch(() => ({}))) as T & { error?: { code?: string; message?: string } };
  if (!r.ok) throw new OutlookError(`Outlook : ${j.error?.message ?? `erreur ${r.status}`}`);
  return j;
}

type GraphMsg = {
  id: string;
  subject?: string;
  from?: { emailAddress?: { address?: string; name?: string } };
  toRecipients?: { emailAddress?: { address?: string } }[];
  receivedDateTime?: string;
  bodyPreview?: string;
  webLink?: string;
  hasAttachments?: boolean;
  body?: { content?: string };
  ccRecipients?: { emailAddress?: { address?: string } }[];
};
const SELECT = "id,subject,from,toRecipients,receivedDateTime,bodyPreview,webLink,hasAttachments";
const toMsg = (mailbox: string, m: GraphMsg): MailMessage => ({
  mailbox,
  id: m.id,
  subject: m.subject || "(sans objet)",
  from: (m.from?.emailAddress?.address ?? "").toLowerCase(),
  fromName: m.from?.emailAddress?.name ?? "",
  to: (m.toRecipients ?? []).map((x) => (x.emailAddress?.address ?? "").toLowerCase()).filter(Boolean),
  date: m.receivedDateTime ?? "",
  preview: (m.bodyPreview ?? "").slice(0, 300),
  webLink: m.webLink ?? "",
  hasAttachments: !!m.hasAttachments,
});

/** Guillemets retirés : la recherche Microsoft (KQL) les utilise comme délimiteurs. */
const kql = (s: string) => s.replace(/["\\]/g, " ").trim();

/**
 * Mails d'une ou de toutes les boîtes : recherche libre, échanges avec une adresse, ou les plus récents.
 * Les boîtes en erreur sont signalées sans bloquer les autres.
 */
export async function searchMail(opts: { query?: string; participant?: string; mailbox?: string; limit?: number }) {
  const accounts = (await listAccounts()).filter((a) => !opts.mailbox || a.email === opts.mailbox.toLowerCase() || a.id === opts.mailbox);
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 50);
  const terms = [opts.participant ? `participants:${kql(opts.participant)}` : "", opts.query ? kql(opts.query) : ""].filter(Boolean).join(" ");
  const errors: { mailbox: string; error: string }[] = [];
  const results = await Promise.all(
    accounts.map(async (a) => {
      try {
        const token = await accessToken(a);
        const path = terms
          ? `/me/messages?$search=${encodeURIComponent(`"${terms}"`)}&$top=${limit}&$select=${SELECT}`
          : `/me/messages?$top=${limit}&$orderby=receivedDateTime desc&$select=${SELECT}`;
        const j = await graph<{ value?: GraphMsg[] }>(token, path);
        return (j.value ?? []).map((m) => toMsg(a.email, m));
      } catch (e) {
        errors.push({ mailbox: a.email, error: e instanceof Error ? e.message : String(e) });
        return [];
      }
    }),
  );
  const messages = results
    .flat()
    .sort((x, y) => y.date.localeCompare(x.date))
    .slice(0, limit);
  return { mailboxes: accounts.map((a) => a.email), messages, errors };
}

/** Un mail complet (texte brut). */
export async function readMail(mailbox: string, id: string) {
  const acc = (await listAccounts()).find((a) => a.email === mailbox.toLowerCase() || a.id === mailbox);
  if (!acc) throw new OutlookError("Boîte mail inconnue.");
  if (!/^[A-Za-z0-9_\-=+/]{10,400}$/.test(id)) throw new OutlookError("Identifiant de mail invalide.");
  const token = await accessToken(acc);
  const m = await graph<GraphMsg>(token, `/me/messages/${encodeURIComponent(id)}?$select=${SELECT},body,ccRecipients`);
  return {
    ...toMsg(acc.email, m),
    cc: (m.ccRecipients ?? []).map((x) => (x.emailAddress?.address ?? "").toLowerCase()).filter(Boolean),
    body: (m.body?.content ?? "").replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim().slice(0, 20000),
  };
}

// --- Envoi depuis la boîte d'envoi ---

/** La boîte qui envoie les mails du CRM : celle de Laurent, si elle est branchée avec l'autorisation d'envoi. */
export async function senderAccount(email: string): Promise<MailAccountRecord | null> {
  if (!outlookConfigured()) return null;
  const acc = (await listAccounts()).find((a) => a.email === email.toLowerCase());
  return acc?.canSend ? acc : null;
}

/** Envoie un mail depuis la boîte (il apparaît dans ses « Éléments envoyés »). */
export async function sendFromMailbox(acc: MailAccountRecord, m: { to: string; subject: string; html: string }): Promise<void> {
  const token = await accessToken(acc);
  const r = await fetch(`${GRAPH}/me/sendMail`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: { subject: m.subject, body: { contentType: "HTML", content: m.html }, toRecipients: [{ emailAddress: { address: m.to } }] },
      saveToSentItems: true,
    }),
  });
  if (!r.ok) {
    const j = (await r.json().catch(() => ({}))) as { error?: { message?: string } };
    const msg = `Envoi Outlook refusé : ${j.error?.message ?? `erreur ${r.status}`}`;
    if (r.status === 401 || r.status === 403) await (await store()).update(MAIL_COLLECTION, acc.id, { lastError: msg }).catch(() => null);
    throw new OutlookError(msg);
  }
}
