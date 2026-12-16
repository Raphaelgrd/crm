// Comptes rendus automatiques des réunions Teams.
// Chaque matin (et à la demande), le CRM lit les transcriptions des réunions organisées par les boîtes
// branchées avec l'autorisation « réunions » (OnlineMeetingTranscript.Read.All), et pour chacune l'IA
// prépare un compte rendu (résumé, décisions, tâches). Il est rangé dans « Comptes rendus », en attente
// de relecture. Les transcriptions déjà traitées ne le sont pas deux fois.
//
// Rappel légal : Teams affiche à tous les participants que la réunion est enregistrée et transcrite.
// Cette fonction se contente de lire ce que Teams a déjà produit, avec le consentement des participants.
import { createHash } from "node:crypto";
import { chatCompletion, LlmError } from "./llm";
import { listTranscripts, meetingInfo, meetingsAccounts, transcriptText, type MailAccountRecord } from "./outlook";
import { store } from "./store";

export const MEETING_IMPORTS_COL = "meeting_imports";
export const MEETINGS_COL = "meetings";
export const SETTINGS_COL = "crmSettings";
export const SETTINGS_ID = "meetingSync";

export interface MeetingSyncSettings {
  enabled: boolean;
  lastRun?: string | null;
}

const DEFAULTS: MeetingSyncSettings = { enabled: true, lastRun: null };

export async function getMeetingSettings(): Promise<MeetingSyncSettings> {
  const raw = (await (await store()).get(SETTINGS_COL, SETTINGS_ID)) as Partial<MeetingSyncSettings> | null;
  return { enabled: raw?.enabled !== false, lastRun: raw?.lastRun ?? null };
}

export async function saveMeetingSettings(patch: Partial<MeetingSyncSettings>): Promise<MeetingSyncSettings> {
  const cur = await getMeetingSettings();
  const next: MeetingSyncSettings = { ...cur, ...patch };
  await (await store()).set(SETTINGS_COL, SETTINGS_ID, next as unknown as Record<string, unknown>);
  return next;
}

/** Nom lisible, sans accents ni ponctuation. */
export const norm = (s: string) =>
  (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * Convertit une transcription Teams (WebVTT) en texte lisible : « Nom : phrase », une ligne par intervention,
 * les répétitions consécutives du même locuteur regroupées, horodatages et balises retirés.
 */
export function parseVtt(vtt: string): string {
  const lines = (vtt || "").replace(/\r/g, "").split("\n");
  const turns: { speaker: string; text: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l || l === "WEBVTT" || /^\d+$/.test(l) || l.includes("-->") || l.startsWith("NOTE")) continue;
    // Une réplique : <v Nom>texte</v>, ou « Nom : texte », ou du texte seul.
    let speaker = "";
    let text = l;
    const v = l.match(/^<v\s+([^>]+)>(.*?)(<\/v>)?$/i);
    if (v) {
      speaker = v[1].trim();
      text = v[2];
    } else {
      const colon = l.match(/^([^:]{1,60}):\s+(.*)$/);
      if (colon && !/^https?$/i.test(colon[1])) {
        speaker = colon[1].trim();
        text = colon[2];
      }
    }
    text = text.replace(/<[^>]+>/g, "").trim();
    if (!text) continue;
    const last = turns[turns.length - 1];
    if (last && last.speaker === speaker) last.text += " " + text;
    else turns.push({ speaker, text });
  }
  return turns
    .map((t) => (t.speaker ? `${t.speaker} : ${t.text}` : t.text))
    .join("\n")
    .slice(0, 24000);
}

/** Identifiant stable d'une transcription (pour ne pas la traiter deux fois). */
export const importKey = (meetingId: string, transcriptId: string) =>
  "mi_" + createHash("sha1").update(`${meetingId}|${transcriptId}`).digest("hex").slice(0, 24);

interface ContactLite {
  id: string;
  firstName?: string;
  lastName?: string;
  email?: string;
}

/** Associe les participants d'une réunion aux contacts du CRM (par email, sinon par nom complet). */
export function matchParticipants(
  participants: { name: string; email: string }[],
  contacts: ContactLite[],
): { participantIds: string[]; participantNames: string[] } {
  const byEmail = new Map<string, ContactLite>();
  const byName = new Map<string, ContactLite>();
  for (const c of contacts) {
    if (c.email) byEmail.set(c.email.toLowerCase(), c);
    const full = norm(`${c.firstName ?? ""} ${c.lastName ?? ""}`);
    if (full) byName.set(full, c);
  }
  const ids = new Set<string>();
  const names: string[] = [];
  const seenName = new Set<string>();
  for (const p of participants) {
    const hit = (p.email && byEmail.get(p.email.toLowerCase())) || (p.name && byName.get(norm(p.name))) || null;
    if (hit) ids.add(hit.id);
    const display = p.name || p.email;
    if (display && !seenName.has(norm(display))) {
      seenName.add(norm(display));
      names.push(display);
    }
  }
  return { participantIds: [...ids], participantNames: names };
}

const SYSTEM = `Tu es un assistant expert en compte rendu de réunion pour Netforce (fabricant français du G.I.E, gant à impulsion électrique non létal pour les forces de l'ordre).
On te donne la transcription d'une réunion. Tu réponds UNIQUEMENT avec un objet JSON valide, sans markdown, sans texte autour.
Format :
{
  "summary": "Résumé clair de la réunion en 3 à 6 phrases, en français",
  "decisions": ["Décision prise", "Autre décision"],
  "tasks": [ { "description": "Tâche à faire", "assigneeName": "Prénom de la personne chargée, ou vide" } ]
}
Règles : n'invente rien ; si aucune décision ou tâche n'apparaît, renvoie des listes vides ; écris en français ; reste factuel.`;

interface Analysis {
  summary: string;
  decisions: string[];
  tasks: { description: string; assigneeName?: string }[];
}

/** Demande à l'IA le résumé, les décisions et les tâches d'une transcription. */
export async function analyze(transcript: string, info: { subject: string; date: string }): Promise<Analysis> {
  const user = `Titre : ${info.subject}
Date : ${info.date}

Transcription :
${transcript.slice(0, 16000)}`;
  const r = await chatCompletion({
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: user },
    ],
    maxTokens: 900,
    temperature: 0.3,
    meta: { feature: "compte-rendu-reunion" },
  });
  const raw = (r.content || "").trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  const slice = start >= 0 && end > start ? raw.slice(start, end + 1) : "{}";
  let p: Partial<Analysis> = {};
  try {
    p = JSON.parse(slice) as Partial<Analysis>;
  } catch {
    throw new LlmError("Réponse de l'IA illisible.");
  }
  return {
    summary: typeof p.summary === "string" ? p.summary.slice(0, 4000) : "",
    decisions: Array.isArray(p.decisions) ? p.decisions.filter((d): d is string => typeof d === "string").slice(0, 20) : [],
    tasks: Array.isArray(p.tasks)
      ? p.tasks
          .filter((t): t is { description: string; assigneeName?: string } => !!t && typeof t.description === "string")
          .slice(0, 30)
          .map((t) => ({ description: String(t.description).slice(0, 500), assigneeName: t.assigneeName ? String(t.assigneeName).slice(0, 80) : undefined }))
      : [],
  };
}

const dateOf = (iso: string) => (iso || new Date().toISOString()).slice(0, 10);

export interface MeetingSyncResult {
  mailboxes: number;
  transcripts: number;
  created: number;
  skipped: number;
  failed: number;
  errors: string[];
}

/**
 * Récupère les nouvelles transcriptions Teams et crée un compte rendu en attente de relecture pour chacune.
 * Robuste : une boîte ou une transcription en échec n'arrête pas les autres, et n'est pas marquée comme vue
 * (elle sera réessayée au prochain passage).
 */
export async function runMeetingSync(opts: { days?: number; maxNew?: number } = {}): Promise<MeetingSyncResult> {
  const days = Math.min(Math.max(opts.days ?? 2, 1), 30);
  const maxNew = Math.min(Math.max(opts.maxNew ?? 25, 1), 100);
  const sinceISO = new Date(Date.now() - days * 86400000).toISOString();
  const s = await store();
  const res: MeetingSyncResult = { mailboxes: 0, transcripts: 0, created: 0, skipped: 0, failed: 0, errors: [] };

  const accounts = await meetingsAccounts();
  res.mailboxes = accounts.length;
  if (!accounts.length) return res;

  const contacts = (await s.list("contacts")) as unknown as ContactLite[];

  for (const acc of accounts) {
    let transcripts: Awaited<ReturnType<typeof listTranscripts>>;
    try {
      transcripts = await listTranscripts(acc, sinceISO);
    } catch (e) {
      res.errors.push(`${acc.email} : ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    res.transcripts += transcripts.length;
    for (const t of transcripts) {
      if (res.created >= maxNew) return res;
      const key = importKey(t.meetingId, t.transcriptId);
      if (await s.get(MEETING_IMPORTS_COL, key)) {
        res.skipped += 1;
        continue;
      }
      try {
        const [vtt, info] = await Promise.all([
          transcriptText(acc, t.meetingId, t.transcriptId),
          meetingInfo(acc, t.meetingId).catch(() => ({ subject: "Réunion Teams", start: t.createdDateTime, participants: [] as { name: string; email: string }[] })),
        ]);
        const transcript = parseVtt(vtt);
        if (!transcript.trim()) {
          // Transcription vide : on la marque comme vue pour ne pas la reprendre sans fin.
          await markImport(s, key, acc, t, "vide", null);
          res.skipped += 1;
          continue;
        }
        const date = dateOf(info.start || t.createdDateTime);
        const a = await analyze(transcript, { subject: info.subject, date });
        const { participantIds, participantNames } = matchParticipants(info.participants, contacts);
        const id = `m_${key.slice(3)}`;
        const now = new Date().toISOString();
        await s.set(MEETINGS_COL, id, {
          id,
          title: info.subject,
          date,
          participantIds,
          participantNames,
          transcript,
          summary: a.summary,
          decisions: a.decisions,
          tasks: a.tasks.map((t2, i) => ({ id: `t_${key.slice(3)}_${i}`, description: t2.description, assigneeName: t2.assigneeName, done: false })),
          createdAt: now,
          updatedAt: now,
          source: "teams",
          pendingReview: true,
        } as Record<string, unknown>);
        await markImport(s, key, acc, t, "ok", id);
        res.created += 1;
      } catch (e) {
        // En cas d'échec (IA indisponible, lecture refusée…), on ne marque PAS : réessayé plus tard.
        res.failed += 1;
        res.errors.push(`${acc.email} / réunion : ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  await saveMeetingSettings({ lastRun: new Date().toISOString() });
  return res;
}

async function markImport(
  s: Awaited<ReturnType<typeof store>>,
  key: string,
  acc: MailAccountRecord,
  t: { meetingId: string; transcriptId: string; createdDateTime: string },
  status: "ok" | "vide",
  meetingId: string | null,
) {
  await s.set(MEETING_IMPORTS_COL, key, {
    id: key,
    mailbox: acc.email,
    teamsMeetingId: t.meetingId,
    transcriptId: t.transcriptId,
    transcriptDate: t.createdDateTime,
    status,
    meetingId,
    at: new Date().toISOString(),
  } as Record<string, unknown>);
}
