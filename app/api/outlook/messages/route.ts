import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { outlookConfigured, searchMail } from "@/lib/server/outlook";

// Mails des boîtes Outlook branchées : ?contact=<adresse> (échanges avec une personne), ?q= (recherche), ?mailbox=.
// Réservé aux admins (les boîtes contiennent les échanges avec les investisseurs).
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
  if (!outlookConfigured()) return Response.json({ configured: false, mailboxes: [], messages: [], errors: [] });
  const p = req.nextUrl.searchParams;
  const contact = (p.get("contact") ?? "").trim().slice(0, 200);
  if (contact && !/^[^\s@"]+@[^\s@"]+$/.test(contact)) return Response.json({ error: "Adresse invalide." }, { status: 400 });
  const r = await searchMail({ participant: contact || undefined, query: (p.get("q") ?? "").slice(0, 200) || undefined, mailbox: p.get("mailbox") ?? undefined, limit: Number(p.get("limit")) || 20 });
  return Response.json({ configured: true, ...r }, { headers: { "Cache-Control": "no-store" } });
}
