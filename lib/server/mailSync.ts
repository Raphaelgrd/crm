// Entonnoir entrant — mails. Chaque passage (chaque matin et à la demande), le CRM lit la boîte de
// réception des boîtes branchées et, pour chaque mail reçu :
//  - expéditeur reconnu  → note automatique dans la timeline du contact (« 📥 Mail reçu : … »).
//  - expéditeur inconnu  → file « À rapprocher » (créer le contact en un clic), aucune création sauvage.
// AUCUN mail n'est envoyé : on ne fait qu'enrichir les fiches. Les mails déjà traités ne le sont pas deux fois.
import { createHash } from "node:crypto";
import { inboxSince, listAccounts } from "./outlook";
import { store } from "./store";

export const MAIL_IMPORTS_COL = "mail_imports";
export const MAIL_UNMATCHED_COL = "mail_unmatched";
export const SETTINGS_COL = "crmSettings";
export const SETTINGS_ID = "mailSync";

export interface MailSyncSettings {
  enabled: boolean;
  lastRun?: string | null;
}

/** Désactivé par défaut : un admin l'active (il lit les boîtes de l'équipe). */
export async function getMailSettings(): Promise<MailSyncSettings> {
  const raw = (await (
    await store()
  ).get(SETTINGS_COL, SETTINGS_ID)) as Partial<MailSyncSettings> | null;
  return { enabled: raw?.enabled === true, lastRun: raw?.lastRun ?? null };
}

export async function saveMailSettings(
  patch: Partial<MailSyncSettings>,
): Promise<MailSyncSettings> {
  const cur = await getMailSettings();
  const next: MailSyncSettings = { ...cur, ...patch };
  await (
    await store()
  ).set(SETTINGS_COL, SETTINGS_ID, next as unknown as Record<string, unknown>);
  return next;
}

/** Identifiant stable d'un mail traité (boîte + id du message). */
export const importKey = (mailbox: string, messageId: string) =>
  "ma_" +
  createHash("sha1")
    .update(`${mailbox}|${messageId}`)
    .digest("hex")
    .slice(0, 24);

/** Clé de regroupement des inconnus par adresse. */
export const unmatchedKey = (email: string) =>
  "mu_" +
  createHash("sha1").update(email.toLowerCase()).digest("hex").slice(0, 24);

interface ContactLite {
  id: string;
  email?: string;
}

export interface UnmatchedSender {
  id: string;
  email: string;
  name: string;
  lastSubject: string;
  lastDate: string;
  count: number;
  mailbox: string;
  createdAt: string;
  updatedAt: string;
}

export interface MailSyncResult {
  mailboxes: number;
  scanned: number;
  logged: number;
  unmatched: number;
  skipped: number;
  failed: number;
  errors: string[];
}

/**
 * Lit les boîtes de réception branchées et enrichit les fiches contacts.
 * Robuste : une boîte ou un mail en échec n'arrête pas les autres et n'est pas marqué (réessayé plus tard).
 */
export async function runMailSync(
  opts: { days?: number; maxNew?: number } = {},
): Promise<MailSyncResult> {
  const days = Math.min(Math.max(opts.days ?? 3, 1), 30);
  const maxNew = Math.min(Math.max(opts.maxNew ?? 300, 1), 1000);
  const sinceISO = new Date(Date.now() - days * 86400000).toISOString();
  const s = await store();
  const res: MailSyncResult = {
    mailboxes: 0,
    scanned: 0,
    logged: 0,
    unmatched: 0,
    skipped: 0,
    failed: 0,
    errors: [],
  };

  const accounts = await listAccounts();
  res.mailboxes = accounts.length;
  if (!accounts.length) return res;

  const contacts = (await s.list("contacts")) as unknown as ContactLite[];
  const byEmail = new Map<string, ContactLite>();
  for (const c of contacts) if (c.email) byEmail.set(c.email.toLowerCase(), c);
  // Les adresses de l'équipe elle-même : on n'en fait pas des « contacts à rapprocher ».
  const ours = new Set(accounts.map((a) => a.email.toLowerCase()));

  for (const acc of accounts) {
    let messages: Awaited<ReturnType<typeof inboxSince>>;
    try {
      messages = await inboxSince(acc, sinceISO, 150);
    } catch (e) {
      res.errors.push(
        `${acc.email} : ${e instanceof Error ? e.message : String(e)}`,
      );
      continue;
    }
    for (const m of messages) {
      if (res.logged + res.unmatched >= maxNew) return res;
      const key = importKey(acc.email, m.id);
      if (await s.get(MAIL_IMPORTS_COL, key)) {
        res.skipped += 1;
        continue;
      }
      res.scanned += 1;
      const sender = (m.from || "").toLowerCase();
      try {
        if (!sender || ours.has(sender)) {
          // Mail interne / sans expéditeur : marqué vu, mais ni note ni rapprochement.
          await mark(s, key, acc.email, m, "interne", null);
          res.skipped += 1;
          continue;
        }
        const contact = byEmail.get(sender);
        const now = new Date().toISOString();
        if (contact) {
          const activityId = `a_${key.slice(3)}`;
          await s.set("activities", activityId, {
            id: activityId,
            contactId: contact.id,
            type: "email",
            text: `📥 Mail reçu : ${m.subject}`,
            date: m.date || now,
            auto: true,
            source: "inbox",
            mailbox: acc.email,
            link: m.webLink || "",
            createdAt: now,
            updatedAt: now,
          } as Record<string, unknown>);
          await s
            .update("contacts", contact.id, { lastInboundAt: m.date || now })
            .catch(() => null);
          await mark(s, key, acc.email, m, "logged", contact.id);
          res.logged += 1;
        } else {
          await upsertUnmatched(s, {
            email: sender,
            name: m.fromName,
            subject: m.subject,
            date: m.date || now,
            mailbox: acc.email,
          });
          await mark(s, key, acc.email, m, "unmatched", null);
          res.unmatched += 1;
        }
      } catch (e) {
        // Échec : NON marqué → réessayé au prochain passage.
        res.failed += 1;
        res.errors.push(
          `${acc.email} / mail : ${e instanceof Error ? e.message : String(e)}`,
        );
      }
    }
  }
  await saveMailSettings({ lastRun: new Date().toISOString() });
  return res;
}

async function mark(
  s: Awaited<ReturnType<typeof store>>,
  key: string,
  mailbox: string,
  m: { id: string; date: string; subject: string },
  status: "logged" | "unmatched" | "interne",
  contactId: string | null,
) {
  await s.set(MAIL_IMPORTS_COL, key, {
    id: key,
    mailbox,
    messageId: m.id,
    date: m.date,
    status,
    contactId,
    at: new Date().toISOString(),
  } as Record<string, unknown>);
}

async function upsertUnmatched(
  s: Awaited<ReturnType<typeof store>>,
  x: {
    email: string;
    name: string;
    subject: string;
    date: string;
    mailbox: string;
  },
) {
  const id = unmatchedKey(x.email);
  const prev = (await s.get(
    MAIL_UNMATCHED_COL,
    id,
  )) as Partial<UnmatchedSender> | null;
  const now = new Date().toISOString();
  await s.set(MAIL_UNMATCHED_COL, id, {
    id,
    email: x.email,
    name: x.name || prev?.name || "",
    lastSubject: x.subject,
    lastDate: x.date,
    count: (prev?.count ?? 0) + 1,
    mailbox: x.mailbox,
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
  } as Record<string, unknown>);
}

/** File « À rapprocher » : expéditeurs inconnus, du plus récent au plus ancien. */
export async function listUnmatched(): Promise<UnmatchedSender[]> {
  const rows = (await (
    await store()
  ).list(MAIL_UNMATCHED_COL)) as unknown as UnmatchedSender[];
  return rows.sort((a, b) =>
    (b.lastDate || "").localeCompare(a.lastDate || ""),
  );
}

/** Retire un expéditeur de la file (ignoré, ou contact créé). */
export async function dismissUnmatched(id: string): Promise<void> {
  if (!/^mu_[a-f0-9]{24}$/.test(id)) return;
  await (await store()).remove(MAIL_UNMATCHED_COL, id);
}

/** Sépare « Prénom Nom » d'un nom d'expéditeur. */
function splitName(
  name: string,
  email: string,
): { firstName: string; lastName: string } {
  const clean = (name || "").replace(/["<>]/g, "").trim();
  if (!clean || clean.includes("@"))
    return { firstName: email.split("@")[0], lastName: "" };
  const parts = clean.split(/\s+/);
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}

/** Crée un contact « Nouveau » depuis un expéditeur inconnu, puis le retire de la file. Pas de doublon. */
export async function createContactFromUnmatched(
  id: string,
): Promise<{ id: string } | null> {
  const s = await store();
  const row = (await s.get(MAIL_UNMATCHED_COL, id)) as UnmatchedSender | null;
  if (!row) return null;
  const email = row.email.toLowerCase();
  const existing = await s.where("contacts", "email", email);
  if (existing.length) {
    await dismissUnmatched(id);
    return { id: (existing[0] as { id: string }).id };
  }
  const { firstName, lastName } = splitName(row.name, email);
  const contactId = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  await s.set("contacts", contactId, {
    id: contactId,
    firstName,
    lastName,
    email,
    category: "Prospect",
    stage: "Nouveau",
    notes: `Créé depuis un mail reçu : « ${row.lastSubject} »`,
    tags: ["Mail entrant"],
    extra: { Source: "Mail entrant", Boîte: row.mailbox },
    createdAt: now,
    updatedAt: now,
  } as Record<string, unknown>);
  await dismissUnmatched(id);
  return { id: contactId };
}
