import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { store } from "@/lib/server/store";
import { isOwnerEmail } from "@/lib/owners";
import { cleanSettings, slug, type MarketCountry } from "@/lib/distributorProposal";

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
  const [countries, cfg, meta] = await Promise.all([s.list("marketCountries"), s.get("distributorSettings", "config"), s.get("distributorSettings", "import")]);
  return Response.json({
    countries: (countries as unknown as MarketCountry[]).sort((a, b) => a.name.localeCompare(b.name, "fr")),
    settings: cleanSettings(cfg),
    importedAt: meta?.at ?? null,
    importedBy: meta?.by ?? null,
    isAdmin: user.isAdmin,
  });
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

/** Import de la fiche : remplace la liste des pays (lue dans le navigateur, vérifiée ici). */
export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return hidden();
  const body = (await req.json().catch(() => null)) as { countries?: MarketCountry[] } | null;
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
      crimeIndex: n(c.crimeIndex),
      safetyIndex: n(c.safetyIndex),
    }))
    .filter((c) => c.id && c.name);
  const s = await store();
  const keep = new Set(clean.map((c) => c.id));
  for (const c of clean) await s.set("marketCountries", c.id, c);
  for (const old of await s.list("marketCountries")) if (!keep.has(String(old.id))) await s.remove("marketCountries", String(old.id));
  await s.set("distributorSettings", "import", { at: new Date().toISOString(), by: user.email, count: clean.length });
  return Response.json({ ok: true, count: clean.length });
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
