import { NextRequest } from "next/server";
import type Anthropic from "@anthropic-ai/sdk";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { store } from "@/lib/server/store";
import { isOwnerEmail } from "@/lib/owners";
import { claudeClient, claudeErrorText } from "@/lib/server/claude";
import { budgetStatus, recordUsage } from "@/lib/server/aiUsage";
import { lastJson } from "@/lib/server/analysis360Store";
import { TEXTS_TPL_EN, cleanProposalChrome, countryName, type MarketCountry } from "@/lib/distributorProposal";
import { cleanLabels, proposalDocId, type ProposalTextsDoc } from "@/lib/proposalTexts";

// Textes modifiés de la proposition commerciale d'un pays (collection « proposalTexts », un document par pays et langue).
// GET ?pays=<id de la fiche>&lang=fr|en|local → { labels, (chrome, localLang, localName) } ;
// PUT { pays, lang, labels, summary? } → enregistre ;
// POST { pays } → génère la 3ᵉ langue (Claude choisit la langue du pays, traduit le modèle et les textes modifiés).
// Réservé aux propriétaires du CRM, comme la page Pays & distributeurs.
export const runtime = "nodejs";
export const maxDuration = 300;

const COLLECTION = "proposalTexts";
const hidden = () => Response.json({ error: "Page réservée." }, { status: 403 });
const langOf = (v: unknown) => (v === "en" ? "en" : v === "fr" ? "fr" : v === "local" ? "local" : null);
const validId = (v: unknown) => typeof v === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(v);
const translateModel = () => process.env.ANTHROPIC_EDIT_MODEL?.trim() || process.env.ANTHROPIC_RESEARCH_MODEL?.trim() || "claude-sonnet-5-5";

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return hidden();
  const pays = req.nextUrl.searchParams.get("pays");
  const lang = langOf(req.nextUrl.searchParams.get("lang"));
  if (!validId(pays) || !lang) return Response.json({ error: "Requête incomplète." }, { status: 400 });
  const doc = (await (await store()).get(COLLECTION, proposalDocId(pays!, lang))) as unknown as ProposalTextsDoc | null;
  return Response.json(
    {
      labels: cleanLabels(doc?.labels),
      chrome: lang === "local" && doc?.chrome ? cleanProposalChrome(doc.chrome) : undefined,
      localLang: lang === "local" ? (doc?.localLang ?? null) : undefined,
      localName: lang === "local" ? (doc?.localName ?? null) : undefined,
      updatedAt: doc?.updatedAt ?? null,
      updatedBy: doc?.updatedBy ?? null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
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
    // La 3ᵉ langue garde ses étiquettes fixes traduites et le nom de la langue, qui ne se modifient pas à la main.
    ...(lang === "local" ? { chrome: prev?.chrome, localLang: prev?.localLang, localName: prev?.localName } : {}),
    updatedAt: at,
    updatedBy: user.email ?? "",
    history: [{ at, by: user.email ?? "", summary }, ...(prev?.history ?? [])].slice(0, 20),
  };
  await s.set(COLLECTION, id, JSON.parse(JSON.stringify(doc)) as Record<string, unknown>);
  return Response.json({ labels: doc.labels, updatedAt: at });
}

/** POST { pays } : génère (ou retraduit) la proposition dans la langue du pays (3ᵉ langue). */
export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return hidden();
  if (!process.env.ANTHROPIC_API_KEY) return Response.json({ error: "Disponible quand la clé Claude (ANTHROPIC_API_KEY) sera ajoutée sur Vercel." }, { status: 503 });
  const b = await budgetStatus().catch(() => null);
  if (b?.reached) return Response.json({ error: `Plafond IA du mois atteint (${b.spentUsd.toFixed(2)} $ / ${b.budgetUsd} $) : relève-le dans « Historique IA ».` }, { status: 429 });
  const body = (await req.json().catch(() => null)) as { pays?: unknown } | null;
  if (!validId(body?.pays)) return Response.json({ error: "Requête incomplète." }, { status: 400 });
  const pays = String(body!.pays);
  const s = await store();
  const country = (await s.get("marketCountries", pays)) as unknown as MarketCountry | null;
  if (!country) return Response.json({ error: "Pays introuvable." }, { status: 404 });
  const name = countryName(country, "en");
  // Textes déjà modifiés à la main en français : à traduire aussi, pour que la 3ᵉ langue parte du dossier réel.
  const frDoc = (await s.get(COLLECTION, proposalDocId(pays, "fr"))) as unknown as ProposalTextsDoc | null;
  const frLabels = cleanLabels(frDoc?.labels);

  const prompt = `You prepare Netforce's commercial distribution proposal for ${name} in the country's own main language, for a local reader.

STEP 1 — Choose the target language:
- Determine the main official (or most widely used) language of ${name}.
- If that language is French or English, use the next most widely used official or national language of the country instead (e.g. United States → Spanish; France → Spanish; Singapore → Mandarin Chinese; South Africa → Zulu; Senegal → Wolof).
- Report it as "localLang" (ISO 639-1 code, e.g. "es", "vi", "ar", "zh") and "localName" (the language's own name in its own script, e.g. "Español", "Tiếng Việt", "العربية", "中文").

STEP 2 — Translate the fixed template labels ("chrome") into that language:
- Return the same keys. Translate each value. Keep it concise and formal (document headings, table headers, short sentences).
- Keep every placeholder token EXACTLY as written and well placed: {country} {rate} {years}. Do not translate, remove or duplicate them.
- For list values ("facts", "support", "steps"), keep one item per line (same number of lines); in "facts" keep the " :: " separator between the title and its detail.
- "E-StunGlove" / "G.I.E" is the product name; keep it, or use the customary local-language name if there is one.

STEP 3 — Translate these manually-edited texts, if any (same keys), into the same language:
${Object.keys(frLabels).length ? `\`\`\`json\n${JSON.stringify(frLabels)}\n\`\`\`` : "(none — return an empty object for \"labels\")"}

Fixed template labels to translate (English):
\`\`\`json
${JSON.stringify(TEXTS_TPL_EN)}
\`\`\`

Answer with a single JSON block, nothing after it:
\`\`\`json
{"localLang": "xx", "localName": "…", "chrome": { … same keys, translated … }, "labels": { … translated manual texts, or {} … }}
\`\`\``;

  const model = translateModel();
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  try {
    const res = await claudeClient()
      .beta.messages.stream(
        { model, max_tokens: 8000, messages: [{ role: "user", content: prompt }] as Anthropic.Beta.BetaMessageParam[], thinking: { type: "adaptive" }, output_config: { effort: "low" } },
        { timeout: 270_000 },
      )
      .finalMessage();
    usage.input += res.usage.input_tokens ?? 0;
    usage.output += res.usage.output_tokens ?? 0;
    usage.cacheRead += res.usage.cache_read_input_tokens ?? 0;
    usage.cacheWrite += res.usage.cache_creation_input_tokens ?? 0;
    if (res.stop_reason === "refusal") throw new Error("Claude a décliné la demande.");
    const text = res.content.map((x) => (x.type === "text" ? x.text : "")).join("");
    const j = lastJson(text) as { localLang?: unknown; localName?: unknown; chrome?: unknown; labels?: unknown };
    const chrome = cleanProposalChrome(j.chrome);
    if (!Object.keys(chrome).length) throw new SyntaxError("Traduction vide.");
    const localLang = String(j.localLang ?? "").trim().slice(0, 12);
    const localName = String(j.localName ?? "").trim().slice(0, 60) || localLang.toUpperCase();
    const at = new Date().toISOString();
    const doc: ProposalTextsDoc = {
      countryId: pays,
      lang: "local",
      labels: cleanLabels(j.labels),
      chrome,
      localLang,
      localName,
      updatedAt: at,
      updatedBy: user.email ?? "",
      history: [{ at, by: user.email ?? "", summary: `Génération de la version ${localName}.` }],
    };
    await s.set(COLLECTION, proposalDocId(pays, "local"), JSON.parse(JSON.stringify(doc)) as Record<string, unknown>);
    return Response.json({ labels: doc.labels, chrome, localLang, localName, updatedAt: at });
  } catch (e) {
    if (e instanceof SyntaxError) return Response.json({ error: "Réponse de Claude illisible : réessaie." }, { status: 502 });
    return Response.json({ error: e instanceof Error && !("status" in e) ? e.message : claudeErrorText(e).text }, { status: 502 });
  } finally {
    await recordUsage({ email: user.email, feature: "pays-proposition-local", provider: "claude", model, premium: false, ...usage });
  }
}
