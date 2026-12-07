// Lecture de la réponse de Claude pour « Actualiser avec Claude » (page Pays & distributeurs).
import { DATA_FIELDS, type DataField } from "@/lib/distributorProposal";

/** Dernier bloc JSON de la réponse, validé : nombres positifs, indices entre 0 et 100. */
export function parseResearch(text: string) {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const raw = blocks.length ? blocks[blocks.length - 1] : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  const j = JSON.parse(raw) as { values?: Record<string, unknown>; sources?: Record<string, unknown>; notes?: unknown };
  const values: Partial<Record<DataField, number>> = {};
  const sources: Partial<Record<DataField, string>> = {};
  for (const f of DATA_FIELDS) {
    const v = Number(j.values?.[f.key]);
    if (j.values?.[f.key] === null || j.values?.[f.key] === undefined || !Number.isFinite(v) || v < 0) continue;
    if (f.index && v > 100) continue;
    values[f.key] = f.index ? Math.round(v * 10) / 10 : Math.round(v);
    const src = String(j.sources?.[f.key] ?? "").trim().slice(0, 160);
    if (src) sources[f.key] = src;
  }
  return { values, sources, notes: String(j.notes ?? "").trim().slice(0, 600) };
}
