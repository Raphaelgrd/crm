import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { listAccounts, outlookConfigured, removeAccount } from "@/lib/server/outlook";
import { MAIL_REPLY_TO } from "@/lib/mailSender";

// Boîtes Outlook branchées au CRM (Paramètres → Boîtes mail). Réservé aux admins.
// GET : configuration et boîtes ; DELETE ?id= : débrancher une boîte.
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
  const accounts = outlookConfigured() ? await listAccounts() : [];
  return Response.json(
    {
      configured: outlookConfigured(),
      redirectUri: `${req.nextUrl.origin}/api/outlook/callback`,
      senderEmail: MAIL_REPLY_TO,
      accounts: accounts.map(({ id, email, name, connectedBy, connectedAt, lastError, lastUsedAt, canSend, canMeetings }) => ({ id, email, name, connectedBy, connectedAt, lastError: lastError ?? null, lastUsedAt: lastUsedAt ?? null, canSend: !!canSend, canMeetings: !!canMeetings })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function DELETE(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^[a-f0-9]{24}$/.test(id)) return Response.json({ error: "Boîte inconnue." }, { status: 400 });
  await removeAccount(id);
  return Response.json({ ok: true });
}
