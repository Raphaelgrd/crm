import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { OutlookError, readMail } from "@/lib/server/outlook";

// Un mail complet (texte) d'une boîte branchée : ?mailbox=<adresse>&id=<identifiant Outlook>. Réservé aux admins.
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
  try {
    const p = req.nextUrl.searchParams;
    return Response.json({ message: await readMail(p.get("mailbox") ?? "", p.get("id") ?? "") }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return Response.json({ error: e instanceof OutlookError ? e.message : "Lecture impossible." }, { status: 502 });
  }
}
