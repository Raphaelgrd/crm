import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { listAccounts } from "@/lib/server/outlook";
import {
  createContactFromUnmatched,
  dismissUnmatched,
  getMailSettings,
  listUnmatched,
  runMailSync,
  saveMailSettings,
} from "@/lib/server/mailSync";

export const runtime = "nodejs";
export const maxDuration = 300;

const forbidden = () =>
  Response.json(
    { error: "L'entonnoir des mails entrants est réservé aux admins." },
    { status: 403 },
  );

/** État de l'entonnoir : réglage, dernière exécution, boîtes branchées, file « à rapprocher ». */
export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return forbidden();
  const [settings, unmatched, accounts] = await Promise.all([
    getMailSettings(),
    listUnmatched(),
    listAccounts(),
  ]);
  return Response.json({
    ...settings,
    unmatched,
    mailboxes: accounts.map((a) => a.email),
  });
}

/** Actions : activer/désactiver, lancer, ignorer un inconnu, créer le contact. */
export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return forbidden();
  const b = (await req.json().catch(() => ({}))) as {
    action?: string;
    enabled?: boolean;
    days?: number;
    id?: string;
  };

  if (b.action === "settings") {
    const s = await saveMailSettings({ enabled: b.enabled === true });
    return Response.json({ ok: true, ...s });
  }
  if (b.action === "run") {
    const result = await runMailSync({
      days: typeof b.days === "number" ? b.days : 3,
    });
    return Response.json({ ok: true, result });
  }
  if (b.action === "dismiss") {
    await dismissUnmatched(String(b.id ?? ""));
    return Response.json({ ok: true });
  }
  if (b.action === "create") {
    const c = await createContactFromUnmatched(String(b.id ?? ""));
    if (!c)
      return Response.json(
        { error: "Expéditeur introuvable." },
        { status: 404 },
      );
    return Response.json({ ok: true, contactId: c.id });
  }
  return Response.json({ error: "Action inconnue." }, { status: 400 });
}
