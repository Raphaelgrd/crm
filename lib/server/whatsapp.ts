// WhatsApp ↔ IA du CRM (API WhatsApp Cloud de Meta).
// Un membre de l'équipe écrit (ou envoie une note vocale) au numéro WhatsApp de Netforce ; l'Assistant IA lui répond
// avec les données du CRM. Seuls les numéros autorisés dans Paramètres → WhatsApp sont servis.
//
// Variables Vercel : WHATSAPP_TOKEN (jeton d'accès permanent), WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_VERIFY_TOKEN
// (mot de passe choisi pour la vérification du webhook), WHATSAPP_APP_SECRET (clé secrète de l'appli Meta).
import { createHmac, timingSafeEqual } from "node:crypto";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { rapportAdminApp } from "./admin";
import { isOwnerEmail } from "@/lib/owners";
import { store } from "./store";

const GRAPH = () => `https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION?.trim() || "v23.0"}`;

export const whatsappConfig = () => ({
  token: !!process.env.WHATSAPP_TOKEN,
  phoneNumberId: !!process.env.WHATSAPP_PHONE_NUMBER_ID,
  verifyToken: !!process.env.WHATSAPP_VERIFY_TOKEN,
  appSecret: !!process.env.WHATSAPP_APP_SECRET,
});

/** Numéro au format international sans « + » ni espaces (ex. 33612345678). */
export function normalizeNumber(raw: string): string | null {
  let n = String(raw ?? "").replace(/[\s.\-()]/g, "");
  if (n.startsWith("+")) n = n.slice(1);
  else if (n.startsWith("00")) n = n.slice(2);
  else if (/^0[1-9]\d{8}$/.test(n)) n = "33" + n.slice(1); // numéro français saisi en 06…
  return /^\d{8,15}$/.test(n) ? n : null;
}

/** Signature Meta (en-tête X-Hub-Signature-256) : HMAC SHA-256 du corps brut avec la clé secrète de l'appli. */
export function signatureOk(rawBody: string, header: string | null): boolean {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret || !header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const given = header.slice(7);
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export interface IncomingMessage {
  id: string;
  from: string;
  name?: string;
  type: string;
  text?: string;
  audioId?: string;
}

/** Messages reçus dans une notification du webhook (les accusés de lecture et statuts sont ignorés). */
export function parseIncoming(payload: unknown): IncomingMessage[] {
  const out: IncomingMessage[] = [];
  const entries = (payload as { entry?: unknown[] })?.entry ?? [];
  for (const e of entries as { changes?: { value?: Record<string, unknown> }[] }[]) {
    for (const c of e.changes ?? []) {
      const v = c.value ?? {};
      const contacts = (v.contacts as { wa_id?: string; profile?: { name?: string } }[]) ?? [];
      for (const m of (v.messages as Record<string, unknown>[]) ?? []) {
        const from = String(m.from ?? "");
        const name = contacts.find((x) => x.wa_id === from)?.profile?.name;
        const type = String(m.type ?? "");
        out.push({
          id: String(m.id ?? ""),
          from,
          name,
          type,
          text: type === "text" ? String((m.text as { body?: string })?.body ?? "") : type === "button" ? String((m.button as { text?: string })?.text ?? "") : undefined,
          audioId: type === "audio" ? String((m.audio as { id?: string })?.id ?? "") : undefined,
        });
      }
    }
  }
  return out.filter((m) => m.id && m.from);
}

/** Markdown de l'IA → mise en forme WhatsApp (*gras*, pas de titres). */
export function toWhatsAppText(md: string): string {
  return md
    .replace(/\*\*(.+?)\*\*/g, "*$1*")
    .replace(/^#{1,6}\s+(.+)$/gm, "*$1*")
    .replace(/^\s*[-*]\s+/gm, "- ")
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1 : $2")
    .trim();
}

/** Découpe un long message (limite WhatsApp : 4 096 caractères) aux fins de paragraphe. */
export function splitMessage(text: string, max = 3900): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n\n", max);
    if (cut < max / 2) cut = rest.lastIndexOf("\n", max);
    if (cut < max / 2) cut = rest.lastIndexOf(" ", max);
    if (cut < 1) cut = max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

async function graph(path: string, init: RequestInit = {}) {
  const res = await fetch(`${GRAPH()}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`WhatsApp ${res.status} : ${(await res.text()).slice(0, 200)}`);
  return res;
}

export async function sendText(to: string, text: string) {
  for (const body of splitMessage(toWhatsAppText(text))) {
    await graph(`${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body, preview_url: false } }),
    });
  }
}

/** Marque le message comme lu (coches bleues) : l'expéditeur voit que sa demande est prise en compte. */
export async function markRead(messageId: string) {
  await graph(`${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: messageId }),
  }).catch(() => {});
}

/** Note vocale → texte (téléchargement chez Meta, transcription Whisper sur Groq). */
export async function transcribeAudio(mediaId: string): Promise<string> {
  const meta = (await (await graph(mediaId)).json()) as { url?: string; mime_type?: string };
  if (!meta.url) throw new Error("note vocale introuvable");
  // L'adresse du fichier (chez Meta) se télécharge avec le même jeton.
  const dl = await fetch(meta.url, { headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}` }, signal: AbortSignal.timeout(20_000) });
  if (!dl.ok) throw new Error(`note vocale illisible (${dl.status})`);
  const audio = await dl.blob();
  if (audio.size > 25 * 1024 * 1024) throw new Error("note vocale trop longue");
  if (!process.env.GROQ_API_KEY) throw new Error("transcription indisponible (GROQ_API_KEY manquante)");
  const fd = new FormData();
  fd.append("file", audio, "note.ogg");
  fd.append("model", "whisper-large-v3-turbo");
  fd.append("language", "fr");
  fd.append("response_format", "json");
  const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    body: fd,
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`transcription impossible (${res.status})`);
  return String(((await res.json()) as { text?: string }).text ?? "").trim();
}

export interface WhatsAppUser {
  uid: string;
  email: string;
  name: string;
  isAdmin: boolean;
}

/** Membre de l'équipe associé à ce numéro (Paramètres → WhatsApp), ou null si le numéro n'est pas autorisé. */
export async function resolveUser(number: string): Promise<WhatsAppUser | null> {
  const s = await store();
  const link = await s.get("whatsappUsers", number);
  const email = String(link?.email ?? "").toLowerCase();
  if (!email) return null;
  const app = rapportAdminApp();
  if (!app) return { uid: `wa_${number}`, email, name: String(link?.name ?? email.split("@")[0]), isAdmin: isOwnerEmail(email) };
  try {
    const u = await getAuth(app).getUserByEmail(email);
    const d = ((await getFirestore(app).collection("users").doc(u.uid).get()).data() ?? {}) as Record<string, unknown>;
    if (d.disabled === true || u.disabled) return null;
    return {
      uid: u.uid,
      email,
      name: String(d.name || u.displayName || email.split("@")[0]),
      isAdmin: isOwnerEmail(email) || d.isAdmin === true,
    };
  } catch {
    return null;
  }
}

/** Conversation WhatsApp d'un numéro (mémoire courte de l'assistant + historique). */
export async function loadHistory(number: string): Promise<{ role: "user" | "assistant"; content: string; at: number }[]> {
  const d = await (await store()).get("whatsappChats", number);
  try {
    const log = JSON.parse(String(d?.log ?? "[]"));
    return Array.isArray(log) ? log : [];
  } catch {
    return [];
  }
}

export async function saveHistory(number: string, log: { role: "user" | "assistant"; content: string; at: number }[], email?: string) {
  await (await store()).set("whatsappChats", number, { log: JSON.stringify(log.slice(-40)), email: email ?? "", at: Date.now() });
}

/** Évite de traiter deux fois le même message (Meta renvoie une notification si la réponse tarde). */
export async function firstTime(messageId: string): Promise<boolean> {
  const s = await store();
  if (await s.get("whatsappSeen", messageId)) return false;
  await s.set("whatsappSeen", messageId, { at: Date.now() });
  return true;
}
