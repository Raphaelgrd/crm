import { NextRequest } from "next/server";
import { aiGuard } from "@/lib/server/permissions";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { getMeetingSettings, runMeetingSync, saveMeetingSettings } from "@/lib/server/meetingSync";
import { meetingsAccounts } from "@/lib/server/outlook";

// Comptes rendus Teams automatiques : état, réglages et lancement manuel. Réservé à Gérard et Laurent.
export const runtime = "nodejs";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const noAi = aiGuard(user);
  if (noAi) return noAi;
  const [settings, accounts] = await Promise.all([getMeetingSettings(), meetingsAccounts()]);
  return Response.json(
    { settings, mailboxes: accounts.map((a) => a.email) },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const noAi = aiGuard(user);
  if (noAi) return noAi;
  const b = (await req.json().catch(() => ({}))) as { action?: string; enabled?: unknown; days?: unknown };
  if (b.action === "settings") {
    const s = await saveMeetingSettings({ enabled: b.enabled !== false });
    return Response.json({ settings: s });
  }
  if (b.action === "run") {
    const days = Math.min(Math.max(Number(b.days) || 7, 1), 30);
    return Response.json(await runMeetingSync({ days }));
  }
  return Response.json({ error: "Action inconnue." }, { status: 400 });
}
