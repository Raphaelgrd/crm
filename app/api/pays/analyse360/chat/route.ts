import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { isOwnerEmail } from "@/lib/owners";
import { claudeClient, claudeErrorText } from "@/lib/server/claude";
import { budgetStatus, recordUsage } from "@/lib/server/aiUsage";
import { cleanAnalysis, type Analysis360 } from "@/lib/analysis360";
import { applyPatches, changedPaths, cleanPatches } from "@/lib/analysis360Edit";
import { lastJson } from "@/lib/server/analysis360Store";

// Assistant de l'analyse 360° : on lui écrit « modifie ça, ça et ça » et Claude renvoie les changements
// à appliquer à l'analyse affichée. Rien n'est enregistré ici : la page montre les changements surlignés,
// puis « Enregistrer » (PUT /api/pays/analyse360) ou « Annuler ».
// POST { lang, analysis, instruction, history? } → { reply, analysis, changed }
// Réservé aux propriétaires du CRM. Nécessite ANTHROPIC_API_KEY.
export const runtime = "nodejs";
export const maxDuration = 300;

const editModel = () => process.env.ANTHROPIC_EDIT_MODEL?.trim() || process.env.ANTHROPIC_RESEARCH_MODEL?.trim() || "claude-sonnet-5-5";

type Turn = { role: "user" | "assistant"; text: string };

function prompt(a: Analysis360, lang: "fr" | "en") {
  return `Tu es l'assistant de rédaction de Netforce. Tu modifies une analyse de marché 360° (${lang === "fr" ? "version française" : "version anglaise, à rédiger en anglais britannique"}) du G.I.E (Gant à Impulsion Électrique, en anglais IEG — Impulse Electric Glove), à la demande d'un dirigeant de Netforce.

Voici l'analyse actuelle, au format JSON :
\`\`\`json
${JSON.stringify(a)}
\`\`\`

Règles :
- Fais exactement ce qui est demandé, rien de plus. Ne touche pas au reste.
- N'invente aucun chiffre, texte de loi, nom ou source. Si la demande en exige un que tu n'as pas, ne l'invente pas : dis-le dans ta réponse.
- Les renvois [n] du texte pointent vers sources[n-1] : garde-les cohérents si tu ajoutes, retires ou déplaces une source.
- Les projections (unités, chiffre d'affaires, marge) et le score global sont calculés par le CRM : modifie seulement les effectifs (segments[i].headcount, nombre entier ou null) et les notes (scores.<critère>.score, de 0 à 5).
- regulatory.access[i].status vaut open, conditional, closed ou evaluate.
- Les titres, en-têtes de colonnes et mentions fixes du modèle ne sont pas dans ce JSON (sauf ceux déjà remplacés, dans "labels") : si on te demande d'en changer un, explique qu'il suffit de cliquer dessus dans la page pour le modifier.
- Si on te pose une simple question, réponds sans rien modifier.

Réponds par une phrase ou deux (ce que tu as changé, ou la réponse à la question), puis termine par un seul bloc JSON, sans rien après :
\`\`\`json
{"reply": "…", "patches": [{"path": "competitors.1.price", "value": "…"}]}
\`\`\`
Un chemin est une suite de clés séparées par des points (index des listes à partir de 0). Pour ajouter, retirer ou réordonner des lignes d'un tableau, remplace la liste entière (par exemple {"path": "competitors", "value": [ … toutes les lignes … ]}). Aucun changement : "patches": [].`;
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

  const body = (await req.json().catch(() => null)) as { lang?: string; analysis?: unknown; instruction?: string; history?: unknown } | null;
  const lang = body?.lang === "en" ? "en" : "fr";
  const instruction = String(body?.instruction ?? "").trim().slice(0, 4000);
  if (!instruction) return Response.json({ error: "Écris ce qu'il faut modifier." }, { status: 400 });
  let current: Analysis360;
  try {
    current = cleanAnalysis(body?.analysis);
  } catch {
    return Response.json({ error: "Analyse illisible." }, { status: 400 });
  }
  // Les derniers échanges, pour que « non, plutôt… » ait un sens.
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
          max_tokens: 32000,
          system: prompt(current, lang),
          messages: [...history, { role: "user", content: instruction }],
          thinking: { type: "adaptive" },
          output_config: { effort: "low" },
        },
        { timeout: 270_000 },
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
    let j: { reply?: unknown; patches?: unknown };
    try {
      j = lastJson(text) as typeof j;
    } catch {
      return Response.json({ error: "Réponse de Claude illisible : reformule ou réessaie." }, { status: 502 });
    }
    const patches = cleanPatches(j.patches);
    let next: Analysis360;
    try {
      next = patches.length ? applyPatches(current, patches) : current;
    } catch (e) {
      return Response.json({ error: e instanceof Error ? `Changement refusé : ${e.message}` : "Changement refusé." }, { status: 502 });
    }
    const changed = changedPaths(current, next);
    const reply = String(j.reply ?? "").trim().slice(0, 2000) || (changed.length ? "C'est fait." : "Aucun changement.");
    return Response.json({ reply, analysis: next, changed });
  } catch (e) {
    return Response.json({ error: claudeErrorText(e).text }, { status: 502 });
  } finally {
    if (usage.input || usage.output) await recordUsage({ email: user.email, feature: "pays-analyse360-assistant", provider: "claude", model, premium: false, ...usage });
  }
}
