import { NextRequest } from "next/server";
import { apiKeyOk, safeEqual } from "@/lib/server/apiKey";
import { getMeetingSettings, runMeetingSync } from "@/lib/server/meetingSync";

// Tâche planifiée (vercel.json) : récupère les transcriptions Teams et prépare les comptes rendus.
// Appelée par Vercel avec `Authorization: Bearer $CRON_SECRET`, ou lançable avec la clé d'API.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

function cronOk(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  return (!!secret && safeEqual(auth, `Bearer ${secret}`)) || apiKeyOk(req, { allowQuery: true });
}

export async function GET(req: NextRequest) {
  if (!cronOk(req)) return Response.json({ error: "Non autorisé" }, { status: 401 });
  if (!(await getMeetingSettings()).enabled) return Response.json({ skipped: "Comptes rendus automatiques désactivés dans le CRM." });
  // Le lundi, on reprend tout le week-end.
  const monday = new Date().getUTCDay() === 1;
  return Response.json(await runMeetingSync({ days: monday ? 4 : 2 }));
}
