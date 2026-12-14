import { JSON_CORS, registerClient, validRedirect } from "@/lib/server/oauth";

// Enregistrement dynamique des clients (RFC 7591) : Claude s'enregistre seul au premier branchement.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { redirect_uris?: unknown; client_name?: unknown };
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!uris.length || !uris.every(validRedirect)) {
    return Response.json(
      { error: "invalid_redirect_uri", error_description: "redirect_uris doit contenir des adresses https." },
      { status: 400, headers: JSON_CORS },
    );
  }
  const name = typeof body.client_name === "string" ? body.client_name : "Client MCP";
  return Response.json(
    {
      client_id: registerClient(uris, name),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: name,
      redirect_uris: uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    { status: 201, headers: JSON_CORS },
  );
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: JSON_CORS });
}
