import { NextRequest, after } from "next/server";
import { LlmError } from "@/lib/server/llm";
import { isOwnerEmail } from "@/lib/owners";
import { runAssistant } from "@/lib/server/assistantCore";
import {
  firstTime,
  loadHistory,
  markRead,
  parseIncoming,
  resolveUser,
  saveHistory,
  sendText,
  signatureOk,
  transcribeAudio,
  type IncomingMessage,
} from "@/lib/server/whatsapp";

// Webhook WhatsApp (API Cloud de Meta) : un membre de l'équipe écrit au numéro de Netforce, l'Assistant IA répond.
export const runtime = "nodejs";
export const maxDuration = 300;

/** Vérification du webhook par Meta (une fois, à la configuration). */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;
  if (expected && q.get("hub.mode") === "subscribe" && q.get("hub.verify_token") === expected) {
    return new Response(q.get("hub.challenge") ?? "", { status: 200, headers: { "Content-Type": "text/plain" } });
  }
  return new Response("Refusé", { status: 403 });
}

/** Messages reçus : réponse 200 immédiate à Meta, traitement juste après (Meta renvoie sinon la notification). */
export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (!signatureOk(raw, req.headers.get("x-hub-signature-256"))) return new Response("Signature invalide", { status: 401 });
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return new Response("JSON invalide", { status: 400 });
  }
  const messages = parseIncoming(payload);
  if (messages.length) after(() => Promise.all(messages.map((m) => handle(m).catch((e) => console.error("[whatsapp]", e)))));
  return new Response("OK", { status: 200 });
}

async function handle(m: IncomingMessage) {
  if (!(await firstTime(m.id))) return;
  const user = await resolveUser(m.from);
  if (!user) {
    await sendText(
      m.from,
      "Bonjour, ce numéro est réservé à l'équipe Netforce. Pour nous contacter : netforce-defense.com.",
    ).catch(() => {});
    console.warn(`[whatsapp] numéro non autorisé : ${m.from.slice(0, 4)}…`);
    return;
  }
  if (!isOwnerEmail(user.email)) {
    await sendText(m.from, "L'assistant IA de Netforce est réservé à Gérard et Laurent.").catch(() => {});
    return;
  }
  await markRead(m.id);

  let text = m.text?.trim() ?? "";
  if (m.type === "audio" && m.audioId) {
    try {
      text = await transcribeAudio(m.audioId);
      if (!text) throw new Error("note vocale vide");
    } catch (e) {
      await sendText(m.from, `Je n'ai pas pu écouter ta note vocale (${e instanceof Error ? e.message : "erreur"}). Écris-moi ta demande.`);
      return;
    }
  }
  if (!text) {
    await sendText(m.from, "Je lis les messages texte et les notes vocales. Écris-moi ta demande (contacts, agenda, tâches, stock, Data Room…).");
    return;
  }

  const history = await loadHistory(m.from);
  // Mémoire courte : les échanges des 12 dernières heures seulement.
  const recent = history.filter((h) => Date.now() - h.at < 12 * 3600_000).slice(-8);
  const now = Date.now();
  let reply: string;
  try {
    const r = await runAssistant({
      user,
      me: { uid: user.uid, name: user.name },
      team: [],
      files: [],
      messages: [...recent.map((h) => ({ role: h.role, content: h.content })), { role: "user", content: text }],
      channel: "whatsapp",
    });
    reply = r.reply || "…";
  } catch (e) {
    reply = e instanceof LlmError ? "L'IA du CRM est saturée pour le moment. Réessaie dans quelques minutes." : "Une erreur est survenue, réessaie dans un instant.";
    console.error("[whatsapp] assistant", e);
  }
  const prefix = m.type === "audio" ? `🎙️ « ${text.length > 160 ? text.slice(0, 160) + "…" : text} »\n\n` : "";
  await sendText(m.from, prefix + reply);
  await saveHistory(m.from, [...history, { role: "user", content: text, at: now }, { role: "assistant", content: reply, at: Date.now() }], user.email);
}
