import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { getNotify, saveNotify } from "@/lib/server/notifySettings";

// Destinataires des emails internes (nouveaux contacts, rapport quotidien). Admins uniquement.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
  return Response.json(await getNotify(), { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { leadTo?: unknown; dailyTo?: unknown };
  try {
    return Response.json(await saveNotify(b));
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Enregistrement impossible." }, { status: 500 });
  }
}
