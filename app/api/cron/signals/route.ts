import { NextRequest } from "next/server";
import { apiKeyOk, safeEqual } from "@/lib/server/apiKey";
import { getSignalSettings, runSignals } from "@/lib/server/prospectSignals";

// Tâche planifiée (vercel.json), les matins de semaine : l'agent « Prospects du matin ».
// Vercel l'appelle avec `Authorization: Bearer $CRON_SECRET` ; on peut aussi la lancer avec la clé d'API.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function cronOk(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  return (
    (!!secret && safeEqual(auth, `Bearer ${secret}`)) ||
    apiKeyOk(req, { allowQuery: true })
  );
}

export async function GET(req: NextRequest) {
  if (!cronOk(req))
    return Response.json({ error: "Non autorisé" }, { status: 401 });
  if (!(await getSignalSettings()).enabled)
    return Response.json({ skipped: "Agent désactivé dans le CRM." });
  // Le lundi, on reprend tout le week-end.
  const monday = new Date().getUTCDay() === 1;
  return Response.json(await runSignals({ days: monday ? 4 : 2 }));
}
