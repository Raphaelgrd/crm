// Lecture et écriture des analyses 360° (collection « marketAnalyses », identifiant = code ISO du pays).
// Tant qu'un pays n'a jamais été mis à jour, c'est la version initiale fournie avec le CRM qui sert.
import { store } from "@/lib/server/store";
import { cleanAnalysis, type Analysis360, type Analysis360Doc } from "@/lib/analysis360";
import { SEEDS } from "@/lib/analysis360Seeds";
import { countryIso, type MarketCountry } from "@/lib/distributorProposal";

export const COLLECTION = "marketAnalyses";

/** Recherche en cours (étape 1) en attendant la rédaction (étape 2). */
export interface PendingResearch {
  at: string;
  by: string;
  findings: string;
  sources: { text: string; url?: string }[];
  searches: number;
  model: string;
}

export type StoredAnalysis = Analysis360Doc & { pending?: PendingResearch | null };

/** Code ISO à partir d'un code (« FR ») ou d'un identifiant de pays de la fiche (« france »). */
export async function resolveIso(key: string): Promise<{ iso: string | null; country: MarketCountry | null }> {
  const k = key.trim();
  if (/^[A-Za-z]{2}$/.test(k)) return { iso: k.toUpperCase(), country: null };
  if (!k) return { iso: null, country: null };
  const s = await store();
  const c = (await s.get("marketCountries", k)) as unknown as MarketCountry | null;
  return { iso: c ? countryIso(c) : null, country: c };
}

function fromSeed(iso: string): StoredAnalysis | null {
  const seed = SEEDS[iso];
  if (!seed) return null;
  return {
    countryId: iso,
    iso,
    fr: cleanAnalysis(seed.fr),
    en: cleanAnalysis(seed.en),
    enStale: false,
    updatedAt: `${seed.date}T00:00:00.000Z`,
    updatedBy: "Netforce (version initiale)",
    seed: true,
    history: [],
  };
}

/** Analyse du pays : celle enregistrée, sinon la version initiale, sinon null. */
export async function loadAnalysis(iso: string): Promise<StoredAnalysis | null> {
  const s = await store();
  const saved = (await s.get(COLLECTION, iso)) as unknown as StoredAnalysis | null;
  if (saved && (saved.fr || saved.en)) return saved;
  const seed = fromSeed(iso);
  // Une recherche en cours sur un pays jamais enregistré : on la garde avec la version initiale.
  if (seed && saved?.pending) seed.pending = saved.pending;
  // Pays sans version initiale dont la création a commencé (recherche faite, analyse pas encore écrite).
  if (!seed && saved?.pending) return saved;
  return seed;
}

export async function saveAnalysis(doc: StoredAnalysis) {
  const s = await store();
  await s.set(COLLECTION, doc.iso, JSON.parse(JSON.stringify(doc)) as Record<string, unknown>);
}

/** Dernier bloc JSON d'une réponse de Claude. */
export function lastJson(text: string): unknown {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const raw = blocks.length ? blocks[blocks.length - 1] : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  return JSON.parse(raw);
}

export const cleanSources = (v: unknown) =>
  (Array.isArray(v) ? v : [])
    .slice(0, 40)
    .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
    .map((x) => ({ text: String(x.text ?? "").trim().slice(0, 300), url: String(x.url ?? "").trim().slice(0, 400) || undefined }))
    .filter((x) => x.text);

export type { Analysis360 };
