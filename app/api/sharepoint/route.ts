import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { browseDrive, filesAccount, outlookConfigured } from "@/lib/server/outlook";

// Navigation dans SharePoint / OneDrive pour importer des images et vidéos dans la banque (admins).
// GET ?node=root | site:<id> | drive:<id> | item:<driveId>:<itemId>
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
  if (!outlookConfigured()) return Response.json({ configured: false, connected: false });
  const acc = await filesAccount();
  if (!acc) return Response.json({ configured: true, connected: false });
  try {
    const { entries } = await browseDrive(acc, req.nextUrl.searchParams.get("node") || "root");
    return Response.json({ configured: true, connected: true, account: acc.email, entries }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ configured: true, connected: true, account: acc.email, error: e instanceof Error ? e.message : "SharePoint injoignable." }, { status: 502 });
  }
}
