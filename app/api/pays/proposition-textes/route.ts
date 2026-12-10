import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { store } from "@/lib/server/store";
import { isOwnerEmail } from "@/lib/owners";
import { cleanLabels, proposalDocId, type ProposalTextsDoc } from "@/lib/proposalTexts";

// Textes modifiés de la proposition commerciale d'un pays (collection « proposalTexts », un document par pays et langue).
// GET ?pays=<id de la fiche>&lang=fr|en → { labels } ; PUT { pays, lang, labels, summary? } → enregistre.
// Réservé aux propriétaires du CRM, comme la page Pays & distributeurs.
export const runtime = "nodejs";

const COLLECTION = "proposalTexts";
const hidden = () => Response.json({ error: "Page réservée." }, { status: 403 });
const langOf = (v: unknown) => (v === "en" ? "en" : v === "fr" ? "fr" : null);
const validId = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(v);

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return hidden();
  const pays = req.nextUrl.searchParams.get("pays");
  const lang = langOf(req.nextUrl.searchParams.get("lang"));
  if (!validId(pays) || !lang) return Response.json({ error: "Requête incomplète." }, { status: 400 });
  const doc = (await (await store()).get(COLLECTION, proposalDocId(pays!, lang))) as unknown as ProposalTextsDoc | null;
  return Response.json({ labels: cleanLabels(doc?.labels), updatedAt: doc?.updatedAt ?? null, updatedBy: doc?.updatedBy ?? null }, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return hidden();
  const body = (await req.json().catch(() => null)) as { pays?: unknown; lang?: unknown; labels?: unknown; summary?: unknown } | null;
  const lang = langOf(body?.lang);
  if (!validId(body?.pays) || !lang || !body?.labels) return Response.json({ error: "Requête incomplète." }, { status: 400 });
  const pays = String(body.pays);
  const s = await store();
  if (!(await s.get("marketCountries", pays))) return Response.json({ error: "Pays introuvable." }, { status: 404 });
  const id = proposalDocId(pays, lang);
  const prev = (await s.get(COLLECTION, id)) as unknown as ProposalTextsDoc | null;
  const at = new Date().toISOString();
  const summary = (String(body.summary ?? "").trim() || "Modification manuelle.").slice(0, 600);
  const doc: ProposalTextsDoc = {
    countryId: pays,
    lang,
    labels: cleanLabels(body.labels),
    updatedAt: at,
    updatedBy: user.email ?? "",
    history: [{ at, by: user.email ?? "", summary }, ...(prev?.history ?? [])].slice(0, 20),
  };
  await s.set(COLLECTION, id, JSON.parse(JSON.stringify(doc)) as Record<string, unknown>);
  return Response.json({ labels: doc.labels, updatedAt: at });
}
