import { JSON_CORS, authServerMetadata, origin } from "@/lib/server/oauth";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  return Response.json(authServerMetadata(origin(req)), { headers: JSON_CORS });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: JSON_CORS });
}
