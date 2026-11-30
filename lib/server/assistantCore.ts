// Cœur de l'Assistant IA du CRM : consignes, choix des outils utiles et boucle d'appels d'outils.
// Utilisé par la page « Assistant IA » et par WhatsApp (canal « whatsapp » : texte seul, sans action à l'écran).
import { TOOLS, ToolError, type ToolDef } from "./mcpTools";
import { ChatMessage, chatCompletion } from "./llm";
import { assistantTools, type AssistantAction, type AssistantCtx, type Person } from "./assistantTools";

export type Channel = "crm" | "whatsapp";

/** Outils qui agissent sur l'écran du CRM (ouvrir une page, un brouillon, un fichier) : inutiles sur WhatsApp. */
const SCREEN_TOOLS = new Set(["navigate", "draft_email", "prepare_contract", "show_file"]);

export function systemPrompt(me: Person, isAdmin: boolean, channel: Channel = "crm") {
  const today = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Paris" });
  const iso = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());
  return `Tu es l'assistant du CRM de Netforce (gants tactiques pour forces de l'ordre et défense). Tu parles à ${me.name}, ${isAdmin ? "admin du CRM : tu peux lire ET modifier toutes les données" : "membre de l'équipe : tu peux lire les données et gérer ses propres tâches"}.
Nous sommes le ${today} (${iso}).

Règles :
- Réponds en français, de façon concise et concrète. Utilise des tirets pour les listes.
- Utilise TOUJOURS les outils pour lire les données avant de répondre ; n'invente jamais un contact, un chiffre ou un id.
- Avant de créer un contact, vérifie qu'il n'existe pas (search_contacts).
- Pour écrire un email à des contacts, utilise draft_email : l'utilisateur relira et enverra lui-même. Ne prétends jamais avoir envoyé un email.
- Pour un modèle réutilisable, utilise create_email_template. S'il doit être illustré, cherche des visuels avec list_images (banque d'images Netforce) et place-les dans content ; n'invente jamais d'URL d'image.
- « Rappelle-moi de… », « ajoute une tâche… » → create_todo (dates au format YYYY-MM-DD, calculées à partir d'aujourd'hui).
- Après une modification, résume en une ligne ce que tu as fait.
- NDA ou MOU à faire signer → prepare_contract avec l'id du contact : l'utilisateur vérifie et clique sur Envoyer. Ne prétends jamais avoir envoyé un contrat. Signale les champs manquants (missing) qu'il devra compléter. « A-t-il signé ? » → list_signatures.
- « Quand… / à chaque fois que… / automatiquement… » → create_automation. Pour un email automatique, trouve le modèle avec list_email_templates (ou crée-le avec create_email_template) puis utilise son id. Ensuite, résume en une phrase ce que fait l'automatisation (champ summary) et précise qu'elle s'applique aux prochains contacts.
- Data Room : share_dataroom envoie l'invitation immédiatement — confirme d'abord l'adresse et la Data Room avec l'utilisateur. Prêt ou envoi de gants → create_loan ; retour → return_loan ; réception ou casse → adjust_stock.
- Pour envoyer l'utilisateur vers une page, utilise navigate.${
    channel === "whatsapp"
      ? `\n\nTu réponds sur WhatsApp : messages courts (moins de 120 mots sauf demande), listes avec des tirets, *gras* avec une seule étoile, pas de tableau ni de titre. Tu ne peux ni ouvrir une page, ni préparer un brouillon d'email ou un contrat à l'écran : propose de le faire depuis le CRM (crm.netforce-defense.com).`
      : ""
  }`;
}

// Groupes d'outils : on n'envoie au modèle que ceux utiles à la demande (limite de jetons/minute de Groq).
const GROUPS: { tools: string[]; keywords: RegExp }[] = [
  {
    tools: ["get_contact", "create_contact", "update_contact", "add_contact_activity", "list_follow_ups", "pipeline_summary", "list_organizations", "create_organization"],
    keywords: /contact|relan|pipeline|investiss|prospect|client|distribut|organisation|societe|categorie|etape|note|appel|fiche|lead/,
  },
  {
    tools: ["draft_email", "list_email_templates", "get_email_template", "create_email_template", "update_email_template", "list_images"],
    keywords: /mail|message|modele|template|redige|ecri|newsletter|campagne|objet|image|photo|visuel|banque|illustr/,
  },
  { tools: ["list_todos", "create_todo", "update_todo"], keywords: /tache|rappel|todo|a faire|priorit|top 3|oublie/ },
  {
    tools: ["list_agenda", "create_agenda_event", "update_agenda_event"],
    keywords: /rdv|agenda|rendez|calendrier|planifi|semaine|demain|lundi|mardi|mercredi|jeudi|vendredi/,
  },
  { tools: ["get_team_activity", "get_activity_report"], keywords: /equipe|activite|heure|pointage|qui a|travaill|tracker|canva|journee/ },
  {
    tools: ["list_loans", "get_stock", "list_meetings", "adjust_stock", "create_loan", "return_loan"],
    keywords: /stock|gant|paire|pret|prete|envoi|echantillon|demo|rendu|retour|compte rendu|reunion|decision/,
  },
  {
    tools: ["list_automations", "create_automation", "update_automation", "delete_automation", "list_email_templates", "create_email_template"],
    keywords: /automati|workflow|scenario|quand un|des qu|chaque fois|a chaque|declench|regle auto|auto(?:matiquement)?\b/,
  },
  {
    tools: ["prepare_contract", "list_signatures"],
    keywords: /\bnda\b|\bmou\b|contrat|signature|signe|yousign|confidentialit|memorandum|accord/,
  },
  { tools: ["list_dataroom_folders", "list_files_in_folder", "show_file", "share_dataroom", "set_dataroom_visibility"], keywords: /data ?room|fichier|dossier|document|pdf|plaquette|deck|partag|invit|acces|prive|public/ },
];
const CORE_TOOLS = ["search_contacts", "navigate"];
const DEFAULT_GROUPS = [0, 1, 2];

function pickTools(recentUserText: string): Set<string> {
  const t = recentUserText.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const matched = GROUPS.map((g, i) => (g.keywords.test(t) ? i : -1)).filter((i) => i >= 0);
  const names = new Set(CORE_TOOLS);
  for (const i of matched.length ? matched : DEFAULT_GROUPS) GROUPS[i].tools.forEach((n) => names.add(n));
  return names;
}


export interface AssistantUser {
  uid: string;
  email: string;
  isAdmin: boolean;
}

/** Fait répondre l'assistant à une conversation ; renvoie la réponse et les actions à afficher dans le CRM. */
export async function runAssistant(opts: {
  user: AssistantUser;
  me: Person;
  team: Person[];
  files: AssistantCtx["files"];
  messages: { role: "user" | "assistant"; content: string }[];
  channel?: Channel;
}): Promise<{ reply: string; actions: AssistantAction[]; provider?: string }> {
  const { user, me } = opts;
  const channel = opts.channel ?? "crm";
  const actions: AssistantAction[] = [];
  const ctx: AssistantCtx = { isAdmin: user.isAdmin, me, team: [me, ...opts.team.filter((p) => p.uid !== me.uid)], files: opts.files, actions };

  const recentUser = opts.messages.filter((m) => m.role === "user").slice(-3).map((m) => m.content).join(" ");
  const wanted = pickTools(recentUser);
  const tools: ToolDef[] = [...TOOLS.filter((t) => user.isAdmin || t.annotations?.readOnlyHint), ...assistantTools(ctx)].filter(
    (t) => wanted.has(t.name) && !(channel === "whatsapp" && SCREEN_TOOLS.has(t.name)),
  );
  const groqTools = tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));

  const runTool = async (name: string, rawArgs: string) => {
    const tool = tools.find((t) => t.name === name);
    if (!tool) return `Outil indisponible : ${name}${user.isAdmin ? "" : " (réservé aux admins)"}.`;
    try {
      const args = rawArgs ? (JSON.parse(rawArgs) as Record<string, unknown>) : {};
      const out = JSON.stringify(await tool.run(args));
      return out.length > 6_000 ? `${out.slice(0, 6_000)}… (tronqué : précise ta recherche)` : out;
    } catch (e) {
      return e instanceof ToolError ? `Erreur : ${e.message}` : `Erreur interne : ${e instanceof Error ? e.message : String(e)}`;
    }
  };

  const conversation: ChatMessage[] = [
    { role: "system", content: systemPrompt(me, user.isAdmin, channel) },
    ...opts.messages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
  ];
  // On reste sur le fournisseur qui a répondu, pour ne pas mélanger les modèles en cours de raisonnement.
  let provider = 0;
  for (let i = 0; i < 6; i++) {
    const r = await chatCompletion({
      messages: conversation,
      tools: groqTools,
      maxTokens: 2000,
      startAt: provider,
      meta: { email: user.email, feature: channel === "whatsapp" ? "whatsapp" : "assistant" },
    });
    provider = r.provider;
    if (r.toolCalls?.length) {
      conversation.push({ role: "assistant", content: r.content, tool_calls: r.toolCalls, raw: r.raw });
      for (const tc of r.toolCalls) {
        conversation.push({ role: "tool", tool_call_id: tc.id, content: await runTool(tc.function.name, tc.function.arguments) });
      }
      continue;
    }
    return { reply: r.content, actions, provider: r.providerName };
  }
  return { reply: "Je n'ai pas pu terminer : la demande demande trop d'étapes. Reformule-la en plus petit.", actions };
}
