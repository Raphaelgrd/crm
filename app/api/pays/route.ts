import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { store } from "@/lib/server/store";
import { isOwnerEmail } from "@/lib/owners";
import { DATA_FIELDS, cleanSettings, diffCountries, slug, type DataField, type MarketCountry } from "@/lib/distributorProposal";

// Pays & distributeurs : données de marché par pays (fiche « 5 continents ») et réglages de la proposition.
// Page cachée : réservée aux propriétaires du CRM (Gérard et Laurent), en lecture comme en écriture.
const hidden = () => Response.json({ error: "Page réservée." }, { status: 403 });
export const runtime = "nodejs";
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return hidden();
  const s = await store();
  const [countries, cfg, meta, updates] = await Promise.all([
    s.list("marketCountries"),
    s.get("distributorSettings", "config"),
    s.get("distributorSettings", "import"),
    s.list("marketUpdates"),
  ]);
  return Response.json({
    // Mises à jour des données, la plus récente d'abord (ce qui a augmenté ou baissé).
    updates: (updates as unknown as MarketUpdate[]).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10),
    countries: (countries as unknown as MarketCountry[]).sort((a, b) => a.name.localeCompare(b.name, "fr")),
    settings: cleanSettings(cfg),
    importedAt: meta?.at ?? null,
    importedBy: meta?.by ?? null,
    isAdmin: user.isAdmin,
  });
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const idx = (v: unknown) => {
  const x = n(v);
  return x !== null && x <= 100 ? Math.round(x * 10) / 10 : null;
};

export interface MarketUpdate {
  id: string;
  at: string;
  by: string;
  /** D'où viennent les nouveaux chiffres (fiche importée, Claude, fichier de mise à jour…). */
  source: string;
  changes: ReturnType<typeof diffCountries>["changes"];
  added: string[];
  removed: string[];
}

/** Garde une trace de ce qui a changé (rien n'est enregistré si rien n'a bougé). */
async function recordUpdate(s: Awaited<ReturnType<typeof store>>, by: string, source: string, d: ReturnType<typeof diffCountries>) {
  if (!d.changes.length && !d.added.length && !d.removed.length) return null;
  const at = new Date().toISOString();
  const u: MarketUpdate = { id: `mu_${Date.now().toString(36)}`, at, by, source: source.slice(0, 200), changes: d.changes.slice(0, 3000), added: d.added.slice(0, 400), removed: d.removed.slice(0, 400) };
  await s.set("marketUpdates", u.id, u as unknown as Record<string, unknown>);
  return u;
}

/** Import de la fiche : remplace la liste des pays (lue dans le navigateur, vérifiée ici). */
export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return hidden();
  const body = (await req.json().catch(() => null)) as { countries?: MarketCountry[]; source?: string } | null;
  const list = Array.isArray(body?.countries) ? body.countries : [];
  if (!list.length || list.length > 400) return Response.json({ error: "Fiche vide ou illisible." }, { status: 400 });
  const clean = list
    .map((c) => ({
      id: slug(String(c.name ?? "")),
      name: String(c.name ?? "").trim().slice(0, 80),
      continent: String(c.continent ?? "").trim().slice(0, 40),
      population: n(c.population),
      police: n(c.police),
      military: n(c.military),
      security: n(c.security),
      forcesTotal: n(c.forcesTotal),
      crimeIndex: idx(c.crimeIndex),
      safetyIndex: idx(c.safetyIndex),
    }))
    .filter((c) => c.id && c.name);
  const s = await store();
  const previous = (await s.list("marketCountries")) as unknown as MarketCountry[];
  const keep = new Set(clean.map((c) => c.id));
  for (const c of clean) await s.set("marketCountries", c.id, c);
  for (const old of previous) if (!keep.has(String(old.id))) await s.remove("marketCountries", String(old.id));
  await s.set("distributorSettings", "import", { at: new Date().toISOString(), by: user.email, count: clean.length });
  // Premier import : rien à comparer. Ensuite : on note ce qui a augmenté ou baissé.
  const update = previous.length ? await recordUpdate(s, user.email, String(body?.source ?? "Fiche pays importée"), diffCountries(previous, clean)) : null;
  return Response.json({ ok: true, count: clean.length, changes: update?.changes.length ?? 0, added: update?.added.length ?? 0, removed: update?.removed.length ?? 0 });
}

/**
 * Mise à jour de quelques chiffres seulement (Claude, fichier de mise à jour) : les autres valeurs ne bougent pas.
 * Corps : { source, updates: [{ id, values: { population?, police?, … }, sources?: { population?: "Banque mondiale, 2024" } }] }
 */
export async function PATCH(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return hidden();
  const body = (await req.json().catch(() => null)) as {
    source?: string;
    updates?: { id?: string; values?: Record<string, unknown>; sources?: Record<string, unknown> }[];
  } | null;
  const list = Array.isArray(body?.updates) ? body.updates.slice(0, 400) : [];
  if (!list.length) return Response.json({ error: "Aucune mise à jour." }, { status: 400 });
  const s = await store();
  const previous = (await s.list("marketCountries")) as unknown as MarketCountry[];
  const byId = new Map(previous.map((c) => [c.id, c]));
  const next = new Map(byId);
  const at = new Date().toISOString();
  for (const u of list) {
    const cur = byId.get(String(u.id ?? ""));
    if (!cur) continue;
    const upd: MarketCountry = { ...cur, sources: { ...(cur.sources ?? {}) } };
    let touched = false;
    // Pays dont la fiche ne donne que le total des forces (sans détail) : on ne mélange pas un détail partiel avec ce total.
    const totalOnly = (cur.police ?? 0) + (cur.military ?? 0) + (cur.security ?? 0) === 0 && (cur.forcesTotal ?? 0) > 0;
    for (const f of DATA_FIELDS) {
      if (!u.values || !(f.key in u.values)) continue;
      if (totalOnly && (f.key === "police" || f.key === "military" || f.key === "security")) continue;
      const v = f.index ? idx(u.values[f.key]) : n(u.values[f.key]);
      if (v === null) continue; // une valeur manquante ne supprime jamais un chiffre existant
      upd[f.key] = f.index ? v : Math.round(v);
      const src = String(u.sources?.[f.key] ?? body?.source ?? "").trim().slice(0, 160);
      if (src) upd.sources![f.key as DataField] = src;
      touched = true;
    }
    if (!touched) continue;
    upd.updatedAt = at;
    next.set(upd.id, upd);
  }
  const after = [...next.values()];
  const d = diffCountries(previous, after);
  const changed = new Set(d.changes.map((c) => c.id));
  for (const c of after) if (changed.has(c.id)) await s.set("marketCountries", c.id, c as unknown as Record<string, unknown>);
  const update = await recordUpdate(s, user.email, String(body?.source ?? "Mise à jour"), d);
  return Response.json({ ok: true, changes: update?.changes ?? [] });
}

/** Réglages de la proposition (prix, pourcentages, coordonnées). */
export async function PUT(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return hidden();
  const settings = cleanSettings(await req.json().catch(() => ({})));
  await (await store()).set("distributorSettings", "config", { ...settings, updatedAt: new Date().toISOString(), updatedBy: user.email });
  return Response.json({ ok: true, settings });
}
