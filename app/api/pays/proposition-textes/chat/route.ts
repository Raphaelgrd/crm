import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { isOwnerEmail } from "@/lib/owners";
import { claudeClient, claudeErrorText } from "@/lib/server/claude";
import { budgetStatus, recordUsage } from "@/lib/server/aiUsage";
import { lastJson } from "@/lib/server/analysis360Store";
import { FACT_SEP } from "@/lib/proposalTexts";

// Assistant de la proposition commerciale : « modifie ça, ça et ça » → Claude renvoie les textes à changer.
// Rien n'est enregistré ici : la page surligne les changements, puis « Enregistrer » ou « Annuler ».
// POST { lang, country, texts: { id: texte }, figures, instruction, history? } → { reply, changes: { id: texte } }
// Réservé aux propriétaires du CRM. Nécessite ANTHROPIC_API_KEY.
export const runtime = "nodejs";
export const maxDuration = 120;

const editModel = () => process.env.ANTHROPIC_EDIT_MODEL?.trim() || process.env.ANTHROPIC_RESEARCH_MODEL?.trim() || "claude-sonnet-5-5";

type Turn = { role: "user" | "assistant"; text: string };

function prompt(lang: "fr" | "en", country: string, texts: Record<string, string>, figures: string) {
  return `Tu es l'assistant de rédaction de Netforce. Tu modifies la proposition de partenariat envoyée à un futur distributeur ${country ? `pour ${country}` : ""} (${lang === "fr" ? "en français" : "en anglais britannique"}). Le produit est le G.I.E (Gant à Impulsion Électrique ; en anglais « E-StunGlove »), fabriqué en France par Netforce.

Voici les textes actuels du document, par identifiant :
\`\`\`json
${JSON.stringify(texts, null, 1)}
\`\`\`

Chiffres calculés par le CRM (pour information, ils ne se modifient pas ici : ils viennent des prix et des effectifs) :
${figures || "—"}

Règles :
- Fais exactement ce qui est demandé, rien de plus ; ne touche pas aux autres textes.
- N'invente aucun chiffre, certification, brevet, prix ou engagement qui ne figure pas déjà dans le document. Si la demande en exige un que tu n'as pas, ne l'invente pas : dis-le dans ta réponse.
- Les identifiants "facts", "support" et "steps" sont des listes : un élément par ligne (séparées par \\n). Dans "facts", chaque ligne est « titre${FACT_SEP}détail ».
- Si on te demande de changer un chiffre calculé (montants, paires, marge), explique qu'il vient des réglages de prix ou des effectifs du pays (Pays & distributeurs).
- Si on te pose une simple question, réponds sans rien modifier.

Réponds par une phrase ou deux (ce que tu as changé, ou la réponse), puis termine par un seul bloc JSON, sans rien après :
\`\`\`json
{"reply": "…", "changes": {"visionLead": "nouveau texte…"}}
\`\`\`
"changes" ne contient que les textes modifiés, avec leur texte complet ; aucun changement : "changes": {}.`;
}

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!isOwnerEmail(user.email)) return Response.json({ error: "Page réservée." }, { status: 403 });
  if (!process.env.ANTHROPIC_API_KEY) {
    return Response.json({ error: "L'assistant sera disponible quand la clé Claude (ANTHROPIC_API_KEY) sera ajoutée sur Vercel. Tu peux déjà modifier le texte à la main." }, { status: 503 });
  }
  const b = await budgetStatus().catch(() => null);
  if (b?.reached) return Response.json({ error: `Plafond IA du mois atteint (${b.spentUsd.toFixed(2)} $ / ${b.budgetUsd} $) : relève-le dans « Historique IA ».` }, { status: 429 });

  const body = (await req.json().catch(() => null)) as { lang?: string; country?: string; texts?: unknown; figures?: string; instruction?: string; history?: unknown } | null;
  const lang = body?.lang === "en" ? "en" : "fr";
  const instruction = String(body?.instruction ?? "").trim().slice(0, 4000);
  if (!instruction) return Response.json({ error: "Écris ce qu'il faut modifier." }, { status: 400 });
  const raw = body?.texts && typeof body.texts === "object" && !Array.isArray(body.texts) ? (body.texts as Record<string, unknown>) : {};
  const texts = Object.fromEntries(
    Object.entries(raw)
      .filter(([k, v]) => /^[A-Za-z0-9_]{1,60}$/.test(k) && typeof v === "string")
      .slice(0, 300)
      .map(([k, v]) => [k, String(v).slice(0, 3000)]),
  );
  if (!Object.keys(texts).length) return Response.json({ error: "Document vide." }, { status: 400 });
  const history = (Array.isArray(body?.history) ? (body!.history as Turn[]) : [])
    .filter((x) => x && (x.role === "user" || x.role === "assistant") && typeof x.text === "string" && x.text.trim())
    .slice(-8)
    .map((x) => ({ role: x.role, content: x.text.slice(0, 2000) }));
  while (history.length && history[0].role !== "user") history.shift();
  if (history.length && history[history.length - 1].role === "user") history.pop();

  const model = editModel();
  let usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  try {
    const res = await claudeClient()
      .beta.messages.stream(
        {
          model,
          max_tokens: 16000,
          system: prompt(lang, String(body?.country ?? "").slice(0, 80), texts, String(body?.figures ?? "").slice(0, 2000)),
          messages: [...history, { role: "user", content: instruction }],
          thinking: { type: "adaptive" },
          output_config: { effort: "low" },
        },
        { timeout: 110_000 },
      )
      .finalMessage();
    usage = {
      input: res.usage.input_tokens ?? 0,
      output: res.usage.output_tokens ?? 0,
      cacheRead: res.usage.cache_read_input_tokens ?? 0,
      cacheWrite: res.usage.cache_creation_input_tokens ?? 0,
    };
    if (res.stop_reason === "refusal") return Response.json({ error: "Claude a décliné la demande." }, { status: 502 });
    if (res.stop_reason === "max_tokens") return Response.json({ error: "Réponse trop longue, interrompue : découpe la demande en plusieurs messages." }, { status: 502 });
    const text = res.content.map((x) => (x.type === "text" ? x.text : "")).join("");
    let j: { reply?: unknown; changes?: unknown };
    try {
      j = lastJson(text) as typeof j;
    } catch {
      return Response.json({ error: "Réponse de Claude illisible : reformule ou réessaie." }, { status: 502 });
    }
    const rawChanges = j.changes && typeof j.changes === "object" && !Array.isArray(j.changes) ? (j.changes as Record<string, unknown>) : {};
    // Seuls les textes existants du document peuvent changer.
    const changes = Object.fromEntries(
      Object.entries(rawChanges)
        .filter(([k, v]) => k in texts && typeof v === "string" && v.trim() && v.trim() !== texts[k].trim())
        .map(([k, v]) => [k, String(v).trim().slice(0, 3000)]),
    );
    const n = Object.keys(changes).length;
    const reply = String(j.reply ?? "").trim().slice(0, 2000) || (n ? "C'est fait." : "Aucun changement.");
    return Response.json({ reply, changes });
  } catch (e) {
    return Response.json({ error: claudeErrorText(e).text }, { status: 502 });
  } finally {
    if (usage.input || usage.output) await recordUsage({ email: user.email, feature: "pays-proposition-assistant", provider: "claude", model, premium: false, ...usage });
  }
}
