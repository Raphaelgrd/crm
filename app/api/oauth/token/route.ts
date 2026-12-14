import { JSON_CORS, issueTokens, readClient, readRefresh, redeemCode, userIfMember } from "@/lib/server/oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (error: string, description: string, status = 400) =>
  Response.json({ error, error_description: description }, { status, headers: JSON_CORS });

export async function POST(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  const f: Record<string, string> = type.includes("application/json")
    ? ((await req.json().catch(() => ({}))) as Record<string, string>)
    : Object.fromEntries(new URLSearchParams(await req.text()));

  const clientId = f.client_id ?? "";
  if (!readClient(clientId)) return fail("invalid_client", "Client inconnu.", 401);

  if (f.grant_type === "authorization_code") {
    const who = redeemCode(f.code ?? "", clientId, f.redirect_uri ?? "", f.code_verifier ?? "");
    if (!who) return fail("invalid_grant", "Code invalide, expiré ou vérificateur PKCE incorrect.");
    return Response.json(issueTokens(who.uid, who.email, clientId), { headers: JSON_CORS });
  }

  if (f.grant_type === "refresh_token") {
    const who = readRefresh(f.refresh_token ?? "", clientId);
    if (!who) return fail("invalid_grant", "Jeton de rafraîchissement invalide ou expiré.");
    // Un compte retiré du CRM ou désactivé perd l'accès au prochain renouvellement (au plus 1 h).
    const user = await userIfMember(who.uid, who.email);
    if (!user) return fail("invalid_grant", "Ce compte n'a plus accès au CRM.");
    return Response.json(issueTokens(user.uid, user.email, clientId), { headers: JSON_CORS });
  }

  return fail("unsupported_grant_type", "grant_type non pris en charge.");
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: JSON_CORS });
}
