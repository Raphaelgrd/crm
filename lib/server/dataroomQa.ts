// Questions des investisseurs dans la Data Room : l'invité pose sa question depuis son espace, l'IA prépare une
// réponse à partir des seuls documents qu'il peut voir (avec les sources), un admin relit, corrige et envoie.
// Rien ne part sans validation humaine : en préparation d'introduction en bourse, tous les investisseurs doivent
// recevoir la même information, d'où l'option « visible par tous les invités » (FAQ de la Data Room).
import { escapeHtml } from "@/lib/escapeHtml";
import { chatCompletion } from "./llm";
import { store } from "./store";
import { documentText, readableFormat } from "./docText";
import { relPath, sharedFiles, shareUrl } from "./shares";
import { mailConfigured, sendContactMail } from "./sendMail";
import { getNotify } from "./notifySettings";
import type { FileMeta, FolderRecord, ShareRecord } from "./dataroom";

export const QA_COL = "dataroom_questions";
const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL ?? "https://crm.netforce-defense.com";

export type QuestionStatus = "pending" | "answered" | "archived";
export interface Source {
  n: number;
  fileId: string;
  name: string;
}
export interface DataRoomQuestion {
  id: string;
  folderId: string;
  shareId: string;
  email: string;
  text: string;
  /** Document consulté au moment de la question (facultatif). */
  fileId?: string;
  fileName?: string;
  askedAt: string;
  status: QuestionStatus;
  /** Brouillon préparé par l'IA, jamais montré à l'invité. */
  draft?: string;
  draftSources?: Source[];
  draftAt?: string;
  draftError?: string;
  answer?: string;
  answeredAt?: string;
  answeredBy?: string;
  /** Réponse visible par tous les invités de la Data Room (sans le nom de celui qui a demandé). */
  shared?: boolean;
  /** L'invité a été prévenu par email de la réponse. */
  mailed?: boolean;
}

export const QA_LIMITS = {
  minChars: 5,
  maxChars: 2000,
  perDay: 20,
  pending: 30,
};
const newId = () =>
  `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export async function listQuestions(
  folderId: string,
): Promise<DataRoomQuestion[]> {
  const rows = (await (
    await store()
  ).where(QA_COL, "folderId", folderId)) as unknown as DataRoomQuestion[];
  return rows.sort((a, b) => b.askedAt.localeCompare(a.askedAt));
}
export async function getQuestion(
  id: string,
): Promise<DataRoomQuestion | null> {
  if (!/^q_[a-z0-9_]{6,40}$/.test(id)) return null;
  return (
    ((await (
      await store()
    ).get(QA_COL, id)) as unknown as DataRoomQuestion | null) ?? null
  );
}
export async function updateQuestion(
  id: string,
  patch: Partial<DataRoomQuestion>,
) {
  const clean = Object.fromEntries(
    Object.entries(patch).filter(([, v]) => v !== undefined),
  );
  await (await store()).update(QA_COL, id, clean);
}

export class QaInputError extends Error {}

/** Enregistre une question d'invité (limites anti-abus : longueur, nombre par jour, questions en attente). */
export async function askQuestion(
  share: ShareRecord,
  folder: FolderRecord,
  text: unknown,
  fileId: unknown,
): Promise<DataRoomQuestion> {
  const t = String(text ?? "")
    .replace(/\s+\n/g, "\n")
    .trim();
  if (t.length < QA_LIMITS.minChars)
    throw new QaInputError("Votre question est trop courte.");
  if (t.length > QA_LIMITS.maxChars)
    throw new QaInputError(
      `Votre question est trop longue (${QA_LIMITS.maxChars} caractères au plus).`,
    );
  const mine =
    ((await (
      await store()
    ).where(QA_COL, "shareId", share.id)) as unknown as DataRoomQuestion[]) ??
    [];
  const dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  if (mine.filter((q) => q.askedAt >= dayAgo).length >= QA_LIMITS.perDay)
    throw new QaInputError(
      "Vous avez posé beaucoup de questions aujourd'hui : l'équipe y répond, réessayez demain.",
    );
  if (mine.filter((q) => q.status === "pending").length >= QA_LIMITS.pending)
    throw new QaInputError(
      "Plusieurs questions attendent déjà une réponse : l'équipe Netforce y travaille.",
    );
  let file: FileMeta | undefined;
  if (fileId) {
    file = (await sharedFiles(folder, share)).find((f) => f.id === fileId);
    if (!file) throw new QaInputError("Document introuvable.");
  }
  const q: DataRoomQuestion = {
    id: newId(),
    folderId: folder.id,
    shareId: share.id,
    email: share.email,
    text: t,
    ...(file ? { fileId: file.id, fileName: file.name } : {}),
    askedAt: new Date().toISOString(),
    status: "pending",
  };
  await (
    await store()
  ).set(QA_COL, q.id, q as unknown as Record<string, unknown>);
  return q;
}

/** Ce que voit l'invité : ses questions, et les réponses rendues visibles à tous (documents qu'il peut voir). */
export function guestView(
  all: DataRoomQuestion[],
  share: ShareRecord,
  visibleFileIds: Set<string>,
) {
  const mine = all
    .filter((q) => q.shareId === share.id)
    .map((q) => ({
      id: q.id,
      text: q.text,
      fileName: q.fileName,
      askedAt: q.askedAt,
      status: q.status,
      answer: q.status === "answered" ? q.answer : undefined,
      answeredAt: q.status === "answered" ? q.answeredAt : undefined,
    }));
  const faq = all
    .filter(
      (q) =>
        q.shareId !== share.id &&
        q.status === "answered" &&
        q.shared &&
        (!q.fileId || visibleFileIds.has(q.fileId)),
    )
    .map((q) => ({
      id: q.id,
      text: q.text,
      fileName: q.fileName,
      answer: q.answer,
      answeredAt: q.answeredAt,
    }));
  return { mine, faq };
}

// ——— Préparation de la réponse par l'IA ———

const STOP = new Set(
  "les des une est pas que qui pour dans sur par avec aux ces ses son sont vous nous leur plus mais ont été être avoir quel quelle quels quelles comment combien quoi votre vos notre nos cette cet elle ils elles tout tous toute toutes fait faire peut peuvent the and for are with what how which this that from have has your our you its was were will would can could does did about into".split(
    " ",
  ),
);
const norm = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export const terms = (s: string) =>
  norm(s)
    .match(/[a-z0-9][a-z0-9%€$.-]*[a-z0-9%]|[0-9]/g)
    ?.filter((w) => (w.length >= 3 || /\d/.test(w)) && !STOP.has(w)) ?? [];

export interface Passage {
  fileId: string;
  name: string;
  text: string;
}

/** Découpe un document en passages d'environ 1 200 caractères (par page / feuille / diapositive quand c'est marqué). */
export function passagesOf(
  fileId: string,
  name: string,
  text: string,
  size = 1200,
): Passage[] {
  const out: Passage[] = [];
  const sections = text.split(/\n(?=## )/);
  for (const sec of sections) {
    const head = sec.startsWith("## ")
      ? sec
          .slice(3, sec.indexOf("\n") > 0 ? sec.indexOf("\n") : undefined)
          .trim()
      : "";
    const label = head ? `${name} — ${head}` : name;
    for (let i = 0; i < sec.length; i += size - 150) {
      const t = sec.slice(i, i + size).trim();
      if (t.length > 20) out.push({ fileId, name: label, text: t });
      if (i + size >= sec.length) break;
    }
  }
  return out;
}

/** Les passages les plus proches de la question (pondération type BM25, bonus pour le document consulté). */
export function bestPassages(
  question: string,
  passages: Passage[],
  focusFileId?: string,
  max = 14,
  maxChars = 20_000,
): Passage[] {
  const q = [...new Set(terms(question))];
  if (!passages.length) return [];
  const df = new Map<string, number>();
  const toks = passages.map((p) => terms(p.name + " " + p.text));
  for (const t of toks)
    for (const w of new Set(t)) df.set(w, (df.get(w) ?? 0) + 1);
  const N = passages.length;
  const avg = toks.reduce((a, t) => a + t.length, 0) / N || 1;
  const scored = passages.map((p, i) => {
    const tf = new Map<string, number>();
    for (const w of toks[i]) tf.set(w, (tf.get(w) ?? 0) + 1);
    let score = 0;
    for (const w of q) {
      const f = tf.get(w) ?? 0;
      if (!f) continue;
      const idf = Math.log(
        1 + (N - (df.get(w) ?? 0) + 0.5) / ((df.get(w) ?? 0) + 0.5),
      );
      score +=
        (idf * f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (toks[i].length / avg)));
    }
    if (focusFileId && p.fileId === focusFileId) score = score * 1.5 + 0.5;
    return { p, score, i };
  });
  const picked: Passage[] = [];
  let chars = 0;
  for (const { p, score } of scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)) {
    if (picked.length >= max || chars + p.text.length > maxChars) break;
    picked.push(p);
    chars += p.text.length;
  }
  return picked;
}

const SYSTEM = `Tu prépares, pour l'équipe Netforce, le brouillon de réponse à une question posée par un investisseur dans la Data Room de Netforce (fabricant français du G.I.E, gant à impulsion électrique non létal pour les forces de l'ordre ; société qui prépare son introduction en bourse).
Règles impératives :
- Réponds UNIQUEMENT à partir des extraits de documents fournis. N'invente aucun chiffre, aucune date, aucun nom, aucune promesse.
- Cite chaque information avec le numéro de l'extrait entre crochets, par exemple [2]. Plusieurs sources : [1][3].
- Si les extraits ne permettent pas de répondre (en tout ou en partie), dis-le simplement et écris « [À compléter par l'équipe : …] » en précisant ce qui manque.
- Pas de conseil en investissement, pas de prévision qui ne figure pas mot pour mot dans les documents, pas de comparaison avec la concurrence non sourcée.
- Ton professionnel, clair, vouvoiement, 60 à 220 mots. Pas de formule d'introduction (« Bonjour ») ni de signature : l'équipe les ajoute.
- Réponds dans la langue de la question.`;

/** Prépare un brouillon : lit les documents visibles par l'invité, choisit les passages utiles, demande à l'IA. */
export async function draftAnswer(
  q: DataRoomQuestion,
  folder: FolderRecord,
  share: ShareRecord,
  deadlineMs = 200_000,
): Promise<{ draft: string; sources: Source[] }> {
  const start = Date.now();
  // L'IA ne lit que ce que cet invité a le droit de voir : jamais de fuite d'un document hors de son partage.
  const files = (await sharedFiles(folder, share)).filter(readableFormat);
  const ordered = [
    ...files.filter((f) => f.id === q.fileId),
    ...files.filter((f) => f.id !== q.fileId),
  ].slice(0, 80);
  const passages: Passage[] = [];
  for (const f of ordered) {
    if (Date.now() - start > deadlineMs) break;
    const text = await documentText(f);
    if (text)
      passages.push(
        ...passagesOf(
          f.id,
          (relPath(f, folder.name) ? relPath(f, folder.name) + "/" : "") +
            f.name,
          text,
        ),
      );
  }
  const picked = bestPassages(
    q.text + (q.fileName ? ` ${q.fileName}` : ""),
    passages,
    q.fileId,
  );
  const context = picked.length
    ? picked
        .map((p, i) => `[${i + 1}] ${p.name}\n${p.text}`)
        .join("\n\n---\n\n")
    : "(Aucun passage des documents ne correspond à la question.)";
  const r = await chatCompletion({
    messages: [
      { role: "system", content: SYSTEM },
      {
        role: "user",
        content: `Question de l'investisseur${q.fileName ? ` (posée en consultant « ${q.fileName} »)` : ""} :\n« ${q.text} »\n\nExtraits des documents de la Data Room :\n\n${context}`,
      },
    ],
    maxTokens: 900,
    temperature: 0.2,
    meta: { feature: "dataroom-questions" },
  });
  const draft = r.content.trim();
  const used = new Set(
    [...draft.matchAll(/\[(\d{1,2})\]/g)].map((m) => Number(m[1])),
  );
  const sources: Source[] = [];
  for (const n of [...used].sort((a, b) => a - b)) {
    const p = picked[n - 1];
    if (p) sources.push({ n, fileId: p.fileId, name: p.name });
  }
  return { draft, sources };
}

/** Prépare le brouillon et l'enregistre sur la question (erreur notée, sans bloquer l'équipe). */
export async function draftAndSave(
  q: DataRoomQuestion,
  folder: FolderRecord,
  share: ShareRecord,
) {
  try {
    const { draft, sources } = await draftAnswer(q, folder, share);
    await updateQuestion(q.id, {
      draft,
      draftSources: sources,
      draftAt: new Date().toISOString(),
      draftError: "",
    });
    return { draft, sources };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await updateQuestion(q.id, {
      draftError: msg,
      draftAt: new Date().toISOString(),
    }).catch(() => {});
    throw e;
  }
}

// ——— Emails ———

const box = (html: string) =>
  `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.55;color:#0f172a;max-width:560px">${html}<p style="color:#64748b;font-size:12px;margin-top:24px">Netforce · Data Room</p></div>`;
const para = (s: string) => escapeHtml(s).replace(/\n/g, "<br>");

/** Prévient l'équipe (destinataires des nouveaux contacts) qu'un investisseur a posé une question. */
export async function notifyTeam(q: DataRoomQuestion, folder: FolderRecord) {
  if (!(await mailConfigured())) return;
  const to = (await getNotify()).leadTo;
  const link = `${APP_URL}/data-room?dossier=${encodeURIComponent(folder.name)}#questions-invites`;
  for (const addr of to) {
    await sendContactMail({
      to: addr,
      subject: `Question d'un investisseur — ${folder.name}`,
      html: box(
        `<p><strong>${escapeHtml(q.email)}</strong> a posé une question dans la Data Room « ${escapeHtml(folder.name)} »${q.fileName ? ` en consultant « ${escapeHtml(q.fileName)} »` : ""} :</p>
<blockquote style="border-left:3px solid #2563eb;margin:12px 0;padding:4px 12px;color:#334155">${para(q.text)}</blockquote>
<p>L'IA prépare un brouillon de réponse à partir des documents. Relisez-le et envoyez-le depuis le CRM :</p>
<p><a href="${link}" style="display:inline-block;background:#2563eb;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">Répondre dans le CRM</a></p>`,
      ),
    }).catch((e) =>
      console.warn("[qa] mail équipe :", e instanceof Error ? e.message : e),
    );
  }
}

/** Envoie la réponse à l'investisseur, avec le lien vers son espace. */
export async function mailAnswer(
  q: DataRoomQuestion,
  answer: string,
  folder: FolderRecord,
): Promise<boolean> {
  if (!(await mailConfigured())) return false;
  try {
    await sendContactMail({
      to: q.email,
      subject: `Réponse à votre question — Data Room ${folder.name}`,
      html: box(
        `<p>Bonjour,</p><p>Voici la réponse de l'équipe Netforce à votre question :</p>
<blockquote style="border-left:3px solid #cbd5e1;margin:12px 0;padding:4px 12px;color:#475569">${para(q.text)}</blockquote>
<p>${para(answer)}</p>
<p><a href="${shareUrl(q.shareId)}" style="color:#2563eb">Retrouver la réponse et les documents dans la Data Room</a></p>
<p>Bien cordialement,<br>L'équipe Netforce</p>`,
      ),
      text: `Bonjour,\n\nVotre question : ${q.text}\n\nRéponse de l'équipe Netforce :\n${answer}\n\nData Room : ${shareUrl(q.shareId)}\n\nL'équipe Netforce`,
    });
    return true;
  } catch (e) {
    console.warn("[qa] mail invité :", e instanceof Error ? e.message : e);
    return false;
  }
}
