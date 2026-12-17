import { NextRequest } from "next/server";
import type Anthropic from "@anthropic-ai/sdk";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { store } from "@/lib/server/store";
import { isOwnerEmail } from "@/lib/owners";
import { claudeClient, claudeErrorText } from "@/lib/server/claude";
import { budgetStatus, recordUsage } from "@/lib/server/aiUsage";
import { cleanSettings, countryName, type MarketCountry } from "@/lib/distributorProposal";
import { L360_TPL_EN, PRIORITY_ISO, baseTotal, cleanAnalysis, cleanLocalChrome, globalScore, type Analysis360 } from "@/lib/analysis360";
import { SEEDS } from "@/lib/analysis360Seeds";
import { COLLECTION, cleanSources, lastJson, loadAnalysis, resolveIso, saveAnalysis, type StoredAnalysis } from "@/lib/server/analysis360Store";

// Analyse de marché 360° par pays (modèle Netforce v5), en français et en anglais.
// GET  ?pays=<code ISO ou id de la fiche> : l'analyse du pays et les réglages de prix (projections recalculées par la page).
// GET  sans paramètre : état des pays prioritaires (date de mise à jour, score).
// POST { pays, step } : « Mettre à jour » en trois étapes, chacune dans le temps d'une requête Vercel :
//   1. research  — Claude cherche sur le web ce qui a changé depuis la version actuelle (sources avec liens) ;
//   2. write     — Claude réécrit l'analyse française avec ces éléments (rien d'inventé, chaque chiffre sourcé) ;
//   3. translate — Claude traduit la version française en anglais.
// Réservé aux propriétaires du CRM, comme la page Pays & distributeurs. Nécessite ANTHROPIC_API_KEY.
export const runtime = "nodejs";
export const maxDuration = 300;

const hidden = () => Response.json({ error: "Page réservée." }, { status: 403 });
const researchModel = () => process.env.ANTHROPIC_RESEARCH_MODEL?.trim() || "claude-sonnet-5-5";
/** Temps laissé à Claude pour une étape (sous la limite de 300 s de la fonction). */
const STEP_TIMEOUT = 270_000;

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return hidden();
  const key = req.nextUrl.searchParams.get("pays") ?? "";
  const s = await store();
  if (!key) {
    // Tous les pays qui ont une analyse : versions initiales livrées avec le CRM et analyses créées depuis.
    const saved = (await s.list(COLLECTION)) as unknown as StoredAnalysis[];
    const isos = [...new Set([...PRIORITY_ISO, ...Object.keys(SEEDS), ...saved.filter((d) => d.fr || d.en).map((d) => d.iso)])];
    const list = await Promise.all(
      isos.map(async (iso) => {
        const d = await loadAnalysis(iso);
        return {
          iso,
          nameFr: d?.fr?.country ?? SEEDS[iso]?.fr.country ?? iso,
          nameEn: d?.en?.country ?? SEEDS[iso]?.en.country ?? iso,
          updatedAt: d?.updatedAt ?? null,
          seed: d?.seed ?? true,
          enStale: d?.enStale ?? false,
          score: d?.fr ? globalScore(d.fr) : null,
          base: d?.fr ? baseTotal(d.fr) : 0,
        };
      }),
    );
    // Les plus gros marchés d'abord.
    return Response.json({ countries: list.sort((x, y) => y.base - x.base || x.nameFr.localeCompare(y.nameFr, "fr")) });
  }
  const { iso, country } = await resolveIso(key);
  if (!iso) return Response.json({ error: "Pays non reconnu." }, { status: 404 });
  const [doc, cfg] = await Promise.all([loadAnalysis(iso), s.get("distributorSettings", "config")]);
  if (!doc?.fr) {
    const name = country ? countryName(country, "fr") : frName(iso);
    return Response.json({ error: "Pas encore d'analyse 360° pour ce pays.", iso, name, canCreate: true, pending: !!doc?.pending }, { status: 404 });
  }
  return Response.json({ iso, countryId: country?.id ?? null, doc, settings: cleanSettings(cfg) });
}

// --- Consignes communes ---

const PRODUCT = `Produit : le G.I.E (Gant à Impulsion Électrique, en anglais IEG — Impulse Electric Glove) de Netforce, fabriqué en France. C'est une arme électrique de contact (aucun projectile), portée comme un gant, qui laisse les mains libres. En France, il est classé en catégorie D c) (article R311-2 du code de la sécurité intérieure). Son exportation hors de l'Union européenne demande une autorisation au titre du règlement (UE) 2019/125, annexe III (et non du règlement « double usage » 2021/821). N'attribue au produit aucune autre caractéristique (caméra, Bluetooth, niveau TRL, homologations étrangères…) : si une source en parle, signale-le comme non confirmé.`;

const RULES = `Règles absolues :
- Aucune valeur inventée ni tirée de ta mémoire : chaque chiffre, date, texte de loi, salon ou acteur vient d'une source publiée que tu cites.
- Si un chiffre n'est pas publié, mets headcount à null et dis-le dans la colonne source ; signale les points incertains par « ⚠ ».
- Les sources sont numérotées : [n] dans le texte renvoie à sources[n-1]. Chaque source a un intitulé clair et, si possible, une URL.
- Les projections (unités, chiffre d'affaires, marge) ne s'écrivent pas : le CRM les calcule à partir des effectifs.
- « accessible » vaut true pour les segments ouverts ou ouverts sous simple condition administrative (pas de changement de loi nécessaire).
- Le score de chaque critère est une note de 0 à 5 (pondérations : marché 25, réglementaire 25, commercial 15, contexte 15, différenciation 10, solvabilité 10).
- Style : phrases courtes et factuelles, en français correct.`;

const SCHEMA_HINT = `Le JSON suit exactement la structure de l'analyse actuelle (mêmes clés : country, territory, baseLabel, segments[{name, headcount, qualifier, source, accessible}], baseNote, phases, competitors, advantages, complementarity, regulatory{intro, classification, qa, operationalUse, keyPoint, access[{segment, status: open|conditional|closed|evaluate, conditions}], pathway, pathwayNote}, customs, decisionMakers, procurement, budgetCycle, exhibitions, attention, accelerators, scores{market, regulatory, commercial, context, differentiation, solvency: {score, rationale}}, recommendation, conclusion[], sources[{text, url}]).`;

const today = () => new Date().toISOString().slice(0, 10);

/** Nom français d'un pays à partir de son code ISO. */
function frName(iso: string) {
  try {
    return new Intl.DisplayNames("fr", { type: "region" }).of(iso) ?? iso;
  } catch {
    return iso;
  }
}

/** Ce que la fiche pays du CRM sait déjà (point de départ d'une analyse créée de zéro). */
function sheetFacts(c: MarketCountry | null) {
  if (!c) return "Aucune donnée dans le CRM pour ce pays.";
  const v = (x: number | null | undefined) => (x === null || x === undefined ? "inconnu" : String(x));
  return `Données de la fiche pays du CRM (à vérifier, sources non détaillées) : population ${v(c.population)}, forces de l'ordre ${v(c.police)}, militaires d'active ${v(c.military)}, sécurité privée ${v(c.security)}.`;
}

function createResearchPrompt(name: string, c: MarketCountry | null) {
  return `Tu prépares l'analyse de marché 360° d'un pays pour Netforce, à destination d'un distributeur. Nous sommes le ${today()}.

${PRODUCT}

Pays : ${name}.
${sheetFacts(c)}

Cherche sur le web, avec des sources officielles ou reconnues :
1. les effectifs de chaque force susceptible d'utiliser le produit : police nationale, gendarmerie ou équivalent, polices régionales ou municipales, administration pénitentiaire, douane, autres forces ; et, à part, les forces armées et la sécurité privée ;
2. la réglementation des armes électriques ou à impulsion électrique : classement, usage par les forces de l'ordre, importation, vente aux particuliers ;
3. le régime douanier (licence d'importation, droits, TVA) ;
4. les décideurs et le cadre des achats publics de sécurité, le cycle budgétaire ;
5. les concurrents présents (TASER, BolaWrap, etc.) ;
6. les salons de sécurité et de défense (dates) et le contexte (grands événements, réformes, criminalité) qui crée une demande.

Ne rédige pas l'analyse : donne seulement tes constats.

${RULES}

Termine par un seul bloc JSON, sans rien après :
\`\`\`json
{"findings": "liste des constats, un par ligne, chacun avec sa source entre crochets [S1], [S2]…",
 "sources": [{"text": "S1 — Organisme, titre, date", "url": "https://…"}]}
\`\`\``;
}

function createWritePrompt(name: string, findings: string, sources: { text: string; url?: string }[]) {
  const example = SEEDS.MA.fr;
  return `Tu rédiges l'analyse de marché 360° de ${name} pour Netforce (à destination d'un distributeur), à partir d'une recherche faite aujourd'hui (${today()}).

${PRODUCT}

Constats de la recherche (les renvois [S1], [S2]… désignent les sources ci-dessous) :
${findings}

Sources de la recherche :
${sources.map((s) => `- ${s.text}${s.url ? ` — ${s.url}` : ""}`).join("\n")}

Voici, pour la structure et le ton seulement, l'analyse d'un autre pays (le Maroc). N'en reprends aucun contenu :
\`\`\`json
${JSON.stringify(example)}
\`\`\`

Consignes :
- Remplis chaque rubrique avec les constats ; quand une information manque, dis-le (« ⚠ à confirmer avec le distributeur ») plutôt que de l'inventer.
- Numérote les sources de 1 à n dans « sources » et utilise ces numéros [n] dans le texte.
- Marque « accessible: false » les forces armées et la sécurité privée.
${SCHEMA_HINT}

${RULES}

Termine par un seul bloc JSON, sans rien après :
\`\`\`json
{"analysis": { … l'analyse complète en français … }, "changeSummary": "Création de l'analyse : 1 à 2 phrases sur les points clés"}
\`\`\``;
}

function researchPrompt(a: Analysis360) {
  return `Tu mets à jour l'analyse de marché 360° d'un pays pour Netforce, à destination d'un distributeur. Nous sommes le ${today()}.

${PRODUCT}

Voici la version actuelle (française) de l'analyse pour ${a.country} :
\`\`\`json
${JSON.stringify(a)}
\`\`\`

Cherche sur le web ce qui a changé ou ce qui manque, en priorité :
1. les effectifs de chaque segment (police, gendarmerie, polices locales, pénitentiaire, autres forces) : chiffres officiels les plus récents ;
2. la réglementation des armes électriques ou à impulsion électrique pour les forces de l'ordre et l'importation (lois, décrets, homologations) ;
3. les droits de douane et taxes à l'importation ;
4. les achats publics récents d'équipements non létaux, les concurrents (TASER, BolaWrap, etc.) et leur présence ;
5. les salons de sécurité et de défense à venir (dates) et les grands événements qui créent une demande.

Vérifie aussi les éléments marqués « ⚠ ». Ne réécris pas l'analyse : donne seulement tes constats.

${RULES}

Termine par un seul bloc JSON, sans rien après :
\`\`\`json
{"findings": "liste des constats, un par ligne, chacun avec sa source entre crochets [S1], [S2]… ; précise ce qui confirme, corrige ou complète la version actuelle",
 "sources": [{"text": "S1 — Organisme, titre, date", "url": "https://…"}]}
\`\`\``;
}

function writePrompt(a: Analysis360, findings: string, sources: { text: string; url?: string }[]) {
  return `Tu réécris l'analyse de marché 360° de ${a.country} pour Netforce (à destination d'un distributeur), en intégrant une recherche faite aujourd'hui (${today()}).

${PRODUCT}

Version actuelle :
\`\`\`json
${JSON.stringify(a)}
\`\`\`

Constats de la recherche (les renvois [S1], [S2]… désignent les sources ci-dessous) :
${findings}

Sources de la recherche :
${sources.map((s) => `- ${s.text}${s.url ? ` — ${s.url}` : ""}`).join("\n")}

Consignes :
- Garde tout ce qui reste valable ; corrige ce que la recherche contredit ; ajoute ce qu'elle apporte.
- Fusionne les sources de la version actuelle et celles de la recherche en une seule liste numérotée, et remets à jour tous les renvois [n] du texte en conséquence (aucun renvoi ne doit pointer hors de la liste).
- Ajuste les scores seulement si les constats le justifient, et explique-le dans la justification.
${SCHEMA_HINT}

${RULES}

Termine par un seul bloc JSON, sans rien après :
\`\`\`json
{"analysis": { … l'analyse complète en français … }, "changeSummary": "2 à 4 phrases : ce qui a changé par rapport à la version précédente"}
\`\`\``;
}

function translatePrompt(a: Analysis360) {
  return `Translate this 360° market analysis from French into professional British English, for a distribution partner of Netforce.

- Keep exactly the same JSON structure, keys, numbers, booleans, "status" values, [n] references, "⚠" markers and URLs.
- Translate every text value, including source titles (keep organisation names and law titles in their original language when they have no official English name).
- The product is called "IEG (Impulse Electric Glove)" in English.
- Use English labels for the recommendation (e.g. "PROCEED", "CONDITIONAL PRIORITY", "OPPORTUNISTIC").

\`\`\`json
${JSON.stringify(a)}
\`\`\`

Answer with a single JSON block containing only the translated analysis, nothing after it.`;
}

/** Traduction dans la langue du pays (3ᵉ langue) : contenu + étiquettes fixes du modèle. */
function translateLocalPrompt(a: Analysis360, name: string) {
  return `You translate Netforce's 360° market analysis of ${name} into the country's own main language, for a local reader.

STEP 1 — Choose the target language:
- Determine the main official (or most widely used) language of ${name}.
- If that language is French or English, use the next most widely used official or national language of the country instead (examples: United States → Spanish; France → Spanish; United Kingdom → Welsh; Singapore → Mandarin Chinese; South Africa → Zulu; Senegal → Wolof; Gabon → French is official, so use a widely spoken national language such as Fang).
- Report it as "localLang" (ISO 639-1 code, e.g. "es", "vi", "ar", "zh") and "localName" (the language's name written in its own script, e.g. "Español", "Tiếng Việt", "العربية", "中文").

STEP 2 — Translate the analysis CONTENT (below) into that language:
- Keep exactly the same JSON structure, keys, numbers, booleans, "status" values (open|conditional|closed|evaluate), [n] references, "⚠" markers and URLs.
- Translate every text value, including the country name ("country"). Keep organisation names and law titles in their original language when they have no established name in the target language.
- The product is the "IEG (Impulse Electric Glove)"; use the local-language name for it if one is customary, otherwise keep "IEG".

STEP 3 — Translate the fixed template LABELS (the "chrome" dictionary below) into the same language:
- Return the same keys. Translate each value.
- Keep every placeholder token EXACTLY as written and in a natural place in the sentence: {p} {c} {r} {split} {sell} {buy} {n}. Do not translate, remove or duplicate them.
- These are document headings, table headers and computed sentences; keep them concise and formal.

Analysis content (French, source of truth):
\`\`\`json
${JSON.stringify(a)}
\`\`\`

Fixed template labels (English, to translate):
\`\`\`json
${JSON.stringify(L360_TPL_EN)}
\`\`\`

Answer with a single JSON block, nothing after it:
\`\`\`json
{"localLang": "xx", "localName": "…", "analysis": { … translated content … }, "chrome": { … translated labels, same keys … }}
\`\`\``;
}

// --- Appel à Claude (en flux, pour les réponses longues) ---

async function runClaude(prompt: string, opts: { search: boolean; maxTokens: number; maxSearches?: number }) {
  const model = researchModel();
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let searches = 0;
  let text = "";
  // Une recherche longue peut s'interrompre (pause_turn) : on renvoie le tour pour que Claude continue.
  for (let turn = 0; turn < 4; turn++) {
    const res = await claudeClient()
      .beta.messages.stream(
        {
          model,
          max_tokens: opts.maxTokens,
          messages,
          ...(opts.search ? { tools: [{ type: "web_search_20260209" as const, name: "web_search" as const, max_uses: opts.maxSearches ?? 10 }] } : {}),
          thinking: { type: "adaptive" },
          output_config: { effort: opts.search ? "medium" : "low" },
        },
        { timeout: STEP_TIMEOUT },
      )
      .finalMessage();
    usage.input += res.usage.input_tokens ?? 0;
    usage.output += res.usage.output_tokens ?? 0;
    usage.cacheRead += res.usage.cache_read_input_tokens ?? 0;
    usage.cacheWrite += res.usage.cache_creation_input_tokens ?? 0;
    searches += res.usage.server_tool_use?.web_search_requests ?? 0;
    if (res.stop_reason === "refusal") throw new Error("Claude a décliné la demande.");
    if (res.stop_reason === "max_tokens") throw new Error("Réponse trop longue, interrompue : réessaie.");
    text = res.content.map((x) => (x.type === "text" ? x.text : "")).join("");
    if (res.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
  }
  return { model, usage, searches, text };
}

type Step = "research" | "write" | "translate" | "local";

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return hidden();
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json({ error: "Disponible quand la clé Claude (ANTHROPIC_API_KEY) sera ajoutée sur Vercel." }, { status: 503 });
  }
  const b = await budgetStatus().catch(() => null);
  if (b?.reached) return Response.json({ error: `Plafond IA du mois atteint (${b.spentUsd.toFixed(2)} $ / ${b.budgetUsd} $) : relève-le dans « Historique IA ».` }, { status: 429 });

  const body = (await req.json().catch(() => null)) as { pays?: string; step?: Step } | null;
  const step = body?.step;
  if (step !== "research" && step !== "write" && step !== "translate" && step !== "local") return Response.json({ error: "Étape inconnue." }, { status: 400 });
  const { iso, country } = await resolveIso(String(body?.pays ?? ""));
  if (!iso) return Response.json({ error: "Pays non reconnu." }, { status: 404 });
  const name = country ? countryName(country, "fr") : frName(iso);
  // Sans version de départ, l'analyse est créée de zéro (recherche plus large, puis rédaction complète).
  const doc: StoredAnalysis = (await loadAnalysis(iso)) ?? { countryId: country?.id ?? iso, iso, fr: null, en: null, updatedAt: new Date().toISOString(), updatedBy: user.email, history: [] };
  const creating = !doc.fr;
  if (creating && (step === "translate" || step === "local")) return Response.json({ error: "Pas encore de version française à traduire." }, { status: 409 });

  let run: Awaited<ReturnType<typeof runClaude>> | null = null;
  try {
    if (step === "research") {
      run = await runClaude(creating ? createResearchPrompt(name, country) : researchPrompt(doc.fr!), { search: true, maxTokens: 16000, maxSearches: creating ? 15 : 10 });
      const j = lastJson(run.text) as { findings?: unknown; sources?: unknown };
      const findings = String(j.findings ?? "").trim().slice(0, 12000);
      if (!findings) throw new SyntaxError("Aucun constat.");
      const next: StoredAnalysis = {
        ...doc,
        pending: { at: new Date().toISOString(), by: user.email, findings, sources: cleanSources(j.sources), searches: run.searches, model: run.model },
      };
      await saveAnalysis(next);
      return Response.json({ step, findings, sources: next.pending!.sources, searches: run.searches });
    }

    if (step === "write") {
      const p = doc.pending;
      if (!p) return Response.json({ error: "Lance d'abord la recherche." }, { status: 409 });
      run = await runClaude(creating ? createWritePrompt(name, p.findings, p.sources) : writePrompt(doc.fr!, p.findings, p.sources), { search: false, maxTokens: 32000 });
      const j = lastJson(run.text) as { analysis?: unknown; changeSummary?: unknown };
      const fr = cleanAnalysis(j.analysis);
      const summary = String(j.changeSummary ?? "").trim().slice(0, 1200);
      const at = new Date().toISOString();
      const next: StoredAnalysis = {
        ...doc,
        countryId: doc.countryId || iso,
        iso,
        fr,
        enStale: true,
        updatedAt: at,
        updatedBy: user.email,
        changeSummary: summary,
        model: run.model,
        searches: p.searches,
        seed: false,
        pending: null,
        history: [{ at, by: user.email, summary }, ...(doc.history ?? [])].slice(0, 20),
        en: creating ? null : doc.en,
        local: creating ? null : doc.local,
        localStale: true,
      };
      await saveAnalysis(next);
      return Response.json({ step, doc: next });
    }

    if (step === "translate") {
      run = await runClaude(translatePrompt(doc.fr!), { search: false, maxTokens: 32000 });
      const en = cleanAnalysis(lastJson(run.text));
      const next: StoredAnalysis = { ...doc, en, enStale: false };
      await saveAnalysis(next);
      return Response.json({ step, doc: next });
    }

    // step === "local" : traduction dans la langue du pays (contenu + étiquettes fixes).
    run = await runClaude(translateLocalPrompt(doc.fr!, name), { search: false, maxTokens: 32000 });
    const j = lastJson(run.text) as { localLang?: unknown; localName?: unknown; analysis?: unknown; chrome?: unknown };
    const local = cleanAnalysis(j.analysis);
    const localChrome = cleanLocalChrome(j.chrome);
    const localLang = String(j.localLang ?? "").trim().slice(0, 12);
    const localName = String(j.localName ?? "").trim().slice(0, 60) || localLang.toUpperCase();
    const next: StoredAnalysis = { ...doc, local, localChrome, localLang, localName, localStale: false };
    await saveAnalysis(next);
    return Response.json({ step, doc: next });
  } catch (e) {
    if (e instanceof SyntaxError || (e instanceof Error && e.message.startsWith("Analyse incomplète"))) {
      return Response.json({ error: "Réponse de Claude illisible : réessaie cette étape." }, { status: 502 });
    }
    return Response.json({ error: e instanceof Error && !("status" in e) ? e.message : claudeErrorText(e).text }, { status: 502 });
  } finally {
    if (run) await recordUsage({ email: user.email, feature: `pays-analyse360-${step}`, provider: "claude", model: run.model, premium: false, ...run.usage });
  }
}

/**
 * PUT { pays, lang, analysis } : enregistre l'analyse modifiée à la main ou avec l'assistant.
 * Une modification de la version française marque l'anglaise comme à retraduire.
 */
export async function PUT(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return hidden();
  const body = (await req.json().catch(() => null)) as { pays?: string; lang?: string; analysis?: unknown; summary?: string } | null;
  const lang = body?.lang === "en" ? "en" : body?.lang === "fr" ? "fr" : body?.lang === "local" ? "local" : null;
  if (!lang || !body?.analysis) return Response.json({ error: "Requête incomplète." }, { status: 400 });
  const { iso } = await resolveIso(String(body.pays ?? ""));
  if (!iso) return Response.json({ error: "Pays non reconnu." }, { status: 404 });
  const doc = await loadAnalysis(iso);
  if (!doc?.fr) return Response.json({ error: "Pas encore d'analyse 360° pour ce pays." }, { status: 404 });
  let analysis: Analysis360;
  try {
    analysis = cleanAnalysis(body.analysis);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Analyse illisible." }, { status: 400 });
  }
  const at = new Date().toISOString();
  const langLabel = lang === "fr" ? "version française" : lang === "en" ? "version anglaise" : `version ${doc.localName || "langue du pays"}`;
  const summary = (String(body.summary ?? "").trim() || `Modification manuelle (${langLabel}).`).slice(0, 600);
  const next: StoredAnalysis = {
    ...doc,
    [lang]: analysis,
    // Une modification du français désynchronise l'anglais ET la 3ᵉ langue.
    enStale: lang === "fr" ? true : doc.enStale,
    localStale: lang === "fr" ? true : doc.localStale,
    updatedAt: at,
    updatedBy: user.email,
    changeSummary: summary,
    seed: false,
    history: [{ at, by: user.email, summary }, ...(doc.history ?? [])].slice(0, 20),
  };
  await saveAnalysis(next);
  return Response.json({ doc: next });
}
