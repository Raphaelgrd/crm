import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { sectionGuard, aiGuard } from "@/lib/server/permissions";
import { store } from "@/lib/server/store";
import {
  SIGNALS_COL,
  getSignalSettings,
  runSignals,
  saveSignalSettings,
  type ProspectSignal,
} from "@/lib/server/prospectSignals";

export const runtime = "nodejs";
export const maxDuration = 300;

// Prospects du matin : signaux d'achat repérés par l'agent (appels d'offres, presse), à traiter par l'équipe.
export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const noAi = aiGuard(user);
  if (noAi) return noAi;
  const denied = await sectionGuard(user, ["/prospects"]);
  if (denied) return denied;
  const rows = (await (
    await store()
  ).list(SIGNALS_COL)) as unknown as ProspectSignal[];
  const visible = rows
    .filter((r) => r.status !== "irrelevant")
    .sort((a, b) => b.foundAt.localeCompare(a.foundAt) || b.score - a.score);
  const ignored = rows.length - visible.length;
  const last = rows.reduce((m, r) => (r.foundAt > m ? r.foundAt : m), "");
  return Response.json(
    {
      signals: visible.slice(0, 400),
      ignored,
      lastRun: last,
      settings: await getSignalSettings(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

// Admins : lancer un passage tout de suite, ou régler l'agent.
export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const noAi = aiGuard(user);
  if (noAi) return noAi;
  if (!user.isAdmin)
    return Response.json({ error: "Réservé aux admins." }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    days?: number;
    settings?: Record<string, unknown>;
  };
  if (body.action === "run") {
    const days = Math.max(1, Math.min(14, Math.round(Number(body.days) || 3)));
    return Response.json(await runSignals({ days, mail: false }));
  }
  if (body.action === "settings" && body.settings)
    return Response.json({ settings: await saveSignalSettings(body.settings) });
  return Response.json({ error: "Action inconnue." }, { status: 400 });
}
