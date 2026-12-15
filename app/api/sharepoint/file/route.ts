import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { driveFile, filesAccount } from "@/lib/server/outlook";

// Relaie le contenu d'un fichier SharePoint / OneDrive au navigateur (admins), qui l'importe dans la banque.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
  const acc = await filesAccount();
  if (!acc) return Response.json({ error: "SharePoint non connecté." }, { status: 409 });
  try {
    const r = await driveFile(acc, req.nextUrl.searchParams.get("node") ?? "");
    const headers = new Headers({ "Content-Type": r.headers.get("content-type") || "application/octet-stream", "Cache-Control": "no-store" });
    const len = r.headers.get("content-length");
    if (len) headers.set("Content-Length", len);
    return new Response(r.body, { headers });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Lecture impossible." }, { status: 502 });
  }
}
