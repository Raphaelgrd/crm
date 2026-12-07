import { NextRequest } from "next/server";
import type Anthropic from "@anthropic-ai/sdk";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { store } from "@/lib/server/store";
import { isOwnerEmail } from "@/lib/owners";
import { claudeClient, claudeErrorText } from "@/lib/server/claude";
import { budgetStatus, recordUsage } from "@/lib/server/aiUsage";
import { DATA_FIELDS, countryName, totalForces, type MarketCountry } from "@/lib/distributorProposal";
import { parseResearch } from "@/lib/server/countryResearch";

// « Actualiser avec Claude » : Claude cherche sur le web les chiffres les plus récents d'un pays (population, forces,
// indices) avec leurs sources. Rien n'est enregistré ici : la page montre ce qui monterait ou baisserait, et c'est
// l'utilisateur qui applique (PATCH /api/pays). Nécessite ANTHROPIC_API_KEY.
export const runtime = "nodejs";
export const maxDuration = 300;

/** Modèle de recherche : Sonnet par défaut (recherche web avec filtrage), réglable sur Vercel. */
const researchModel = () => process.env.ANTHROPIC_RESEARCH_MODEL?.trim() || "claude-sonnet-5-5";

const fmt = (v: number | null | undefined) => (v === null || v === undefined ? "inconnu" : String(v));

function prompt(c: MarketCountry) {
  const en = countryName(c, "en");
  return `Tu prépares la mise à jour des données de marché d'un pays pour Netforce (gant à impulsion électrique pour forces de l'ordre et de sécurité).

Pays : ${en} (${c.name}).
Valeurs actuelles dans le CRM :
- population : ${fmt(c.population)}
- police : ${fmt(c.police)} (effectif total des forces de l'ordre : police et gendarmerie nationales, polices locales)
- military : ${fmt(c.military)} (militaires d'active)
- security : ${fmt(c.security)} (agents de sécurité privée)
- crimeIndex : ${fmt(c.crimeIndex)} (Numbeo Crime Index, 0 à 100)
- safetyIndex : ${fmt(c.safetyIndex)} (Numbeo Safety Index, 0 à 100)

Cherche sur le web le chiffre le plus récent et le plus fiable pour chacune de ces six données (sources de référence : Banque mondiale ou ONU pour la population, IISS Military Balance ou Global Firepower pour les militaires, ministères de l'Intérieur, ONUDC ou rapports officiels pour la police, Numbeo pour les deux indices). Ne donne une valeur que si une source la publie : pas d'estimation de ta part. Si tu ne trouves rien de fiable pour une donnée, mets null.

Réponds en terminant par un seul bloc JSON, sans rien après :
\`\`\`json
{"values": {"population": 0, "police": 0, "military": 0, "security": null, "crimeIndex": 0, "safetyIndex": 0},
 "sources": {"population": "Organisme, année", "police": "…", "military": "…", "security": "…", "crimeIndex": "Numbeo, période", "safetyIndex": "Numbeo, période"},
 "notes": "une ou deux phrases en français sur ce qui a changé ou les doutes"}
\`\`\``;
}

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return Response.json({ error: "Page réservée." }, { status: 403 });
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json({ error: "Disponible quand la clé Claude (ANTHROPIC_API_KEY) sera ajoutée sur Vercel." }, { status: 503 });
  }
  const b = await budgetStatus().catch(() => null);
  if (b?.reached) return Response.json({ error: `Plafond IA du mois atteint (${b.spentUsd.toFixed(2)} $ / ${b.budgetUsd} $) : relève-le dans « Historique IA ».` }, { status: 429 });
  const body = (await req.json().catch(() => null)) as { countryId?: string } | null;
  const s = await store();
  const c = body?.countryId ? ((await s.get("marketCountries", String(body.countryId))) as unknown as MarketCountry | null) : null;
  if (!c) return Response.json({ error: "Pays introuvable." }, { status: 404 });

  const model = researchModel();
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt(c) }];
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let searches = 0;
  let text = "";
  try {
    // Une recherche longue peut s'interrompre (pause_turn) : on renvoie le tour pour que Claude continue.
    for (let turn = 0; turn < 4; turn++) {
      const res = await claudeClient().beta.messages.create({
        model,
        max_tokens: 8000,
        messages,
        tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 8 }],
        thinking: { type: "adaptive" },
        output_config: { effort: "medium" },
      });
      usage.input += res.usage.input_tokens ?? 0;
      usage.output += res.usage.output_tokens ?? 0;
      usage.cacheRead += res.usage.cache_read_input_tokens ?? 0;
      usage.cacheWrite += res.usage.cache_creation_input_tokens ?? 0;
      searches += res.usage.server_tool_use?.web_search_requests ?? 0;
      if (res.stop_reason === "refusal") throw new Error("Claude a décliné la recherche.");
      text = res.content.map((x) => (x.type === "text" ? x.text : "")).join("");
      if (res.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
    }
  } catch (e) {
    return Response.json({ error: claudeErrorText(e).text }, { status: 502 });
  } finally {
    await recordUsage({ email: user.email, feature: "pays-actualiser", provider: "claude", model, premium: false, ...usage });
  }
  let found: ReturnType<typeof parseResearch>;
  try {
    found = parseResearch(text);
  } catch {
    return Response.json({ error: "Réponse de Claude illisible : réessaie." }, { status: 502 });
  }
  // Ce qui changerait, valeur par valeur (rien n'est encore enregistré).
  const changes = DATA_FIELDS.filter((f) => found.values[f.key] !== undefined && found.values[f.key] !== (c[f.key] ?? null)).map((f) => ({
    field: f.key,
    old: c[f.key] ?? null,
    new: found.values[f.key] as number,
    source: found.sources[f.key] ?? "",
  }));
  const next = { ...c, ...found.values };
  return Response.json({
    countryId: c.id,
    values: found.values,
    sources: found.sources,
    notes: found.notes,
    changes,
    forces: { old: totalForces(c), new: totalForces(next as MarketCountry) },
    searches,
  });
}
