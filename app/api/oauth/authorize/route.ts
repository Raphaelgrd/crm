import { issueCode, loginWithPassword, readClient } from "@/lib/server/oauth";

// Page de connexion du connecteur : la personne tape l'e-mail et le mot de passe de son compte CRM.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = {
  client_id: string;
  redirect_uri: string;
  state: string;
  code_challenge: string;
  code_challenge_method: string;
  response_type: string;
};

const KEYS: (keyof Params)[] = ["client_id", "redirect_uri", "state", "code_challenge", "code_challenge_method", "response_type"];

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
};

/** form-action s'applique aussi à la redirection qui suit l'envoi : l'adresse de retour (Claude) doit y figurer. */
function headersFor(redirectUri?: string) {
  let back = "";
  try {
    if (redirectUri) back = " " + new URL(redirectUri).origin;
  } catch {}
  return {
    ...HEADERS,
    "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'${back}; frame-ancestors 'none'`,
  };
}

function check(p: Params): string | null {
  const client = readClient(p.client_id);
  if (!client) return "Client inconnu : retire le connecteur dans Claude puis ajoute-le de nouveau.";
  if (!client.r.includes(p.redirect_uri)) return "Adresse de retour non enregistrée pour ce client.";
  if (p.response_type !== "code") return "response_type doit valoir « code ».";
  if (!p.code_challenge || p.code_challenge_method !== "S256") return "PKCE (S256) obligatoire.";
  return null;
}

function page(p: Params, opts: { error?: string; email?: string } = {}, status = 200) {
  const hidden = KEYS.map((k) => `<input type="hidden" name="${k}" value="${esc(p[k] ?? "")}">`).join("");
  const html = `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connexion au CRM Netforce</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0f172a;font-family:system-ui,-apple-system,sans-serif;color:#0f172a}
.card{background:#fff;width:min(380px,92vw);padding:32px;border-radius:14px;box-shadow:0 20px 50px rgba(0,0,0,.35)}
h1{font-size:20px;margin:0 0 6px}p{margin:0 0 22px;color:#475569;font-size:14px;line-height:1.45}
label{display:block;font-size:13px;font-weight:600;margin:14px 0 6px}
input[type=email],input[type=password]{width:100%;padding:11px 12px;border:1px solid #cbd5e1;border-radius:8px;font-size:15px}
input:focus{outline:2px solid #2563eb;border-color:transparent}
button{margin-top:22px;width:100%;padding:12px;border:0;border-radius:8px;background:#0f172a;color:#fff;font-size:15px;font-weight:600;cursor:pointer}
.err{background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;padding:10px 12px;border-radius:8px;font-size:13px;margin-bottom:6px}
small{display:block;margin-top:16px;color:#64748b;font-size:12px;text-align:center}
</style></head><body>
<form class="card" method="post" action="/api/oauth/authorize">
<h1>CRM Netforce</h1>
<p>Connecte-toi avec ton compte du CRM pour autoriser Claude à y accéder.</p>
${opts.error ? `<div class="err">${esc(opts.error)}</div>` : ""}
${hidden}
<label for="email">E-mail</label>
<input id="email" name="email" type="email" autocomplete="username" required value="${esc(opts.email ?? "")}">
<label for="password">Mot de passe</label>
<input id="password" name="password" type="password" autocomplete="current-password" required>
<button type="submit">Se connecter et autoriser</button>
<small>Mêmes identifiants que sur le site du CRM.</small>
</form></body></html>`;
  return new Response(html, { status, headers: headersFor(p.redirect_uri) });
}

function errorPage(message: string) {
  return new Response(
    `<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><title>Erreur</title><body style="font-family:system-ui;padding:40px"><h1>Connexion impossible</h1><p>${esc(message)}</p></body></html>`,
    { status: 400, headers: headersFor() },
  );
}

const pick = (get: (k: string) => string | null): Params =>
  Object.fromEntries(KEYS.map((k) => [k, get(k) ?? ""])) as Params;

export function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const p = pick((k) => sp.get(k));
  const problem = check(p);
  return problem ? errorPage(problem) : page(p);
}

export async function POST(req: Request) {
  const form = await req.formData();
  const p = pick((k) => (form.get(k) as string | null) ?? null);
  const problem = check(p);
  if (problem) return errorPage(problem);

  const email = String(form.get("email") ?? "").trim();
  const password = String(form.get("password") ?? "");
  if (!email || !password) return page(p, { error: "E-mail et mot de passe obligatoires.", email }, 400);

  const login = await loginWithPassword(email, password);
  if (!login.ok) return page(p, { error: login.error, email }, 401);

  const back = new URL(p.redirect_uri);
  back.searchParams.set("code", issueCode({ user: login.user, clientId: p.client_id, redirectUri: p.redirect_uri, challenge: p.code_challenge }));
  if (p.state) back.searchParams.set("state", p.state);
  return Response.redirect(back.toString(), 302);
}
