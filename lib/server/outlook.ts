// Boîtes mail Outlook / Microsoft 365 branchées au CRM (lecture ; la boîte d'envoi peut aussi envoyer).
// Chaque boîte est connectée une fois par un admin (connexion Microsoft officielle, OAuth) ; le CRM garde un jeton
// de renouvellement chiffré et lit les mails via Microsoft Graph. Claude y accède par le connecteur MCP du CRM.
//
// Variables Vercel : MS_CLIENT_ID, MS_CLIENT_SECRET (application Azure « Netforce CRM »),
// MS_TENANT_ID facultatif (défaut « common » : comptes professionnels et personnels),
// MAIL_ENCRYPTION_KEY facultatif (sinon la clé de chiffrement est dérivée de MS_CLIENT_SECRET).
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
} from "node:crypto";
import { safeEqual } from "./apiKey";
import { store } from "./store";

export const MAIL_COLLECTION = "mailAccounts";
/** Lecture des mails + identité + renouvellement de l'accès sans reconnexion. */
export const SCOPES = ["offline_access", "User.Read", "Mail.Read"];
/** Boîte d'envoi (Laurent) : en plus, envoi des mails du CRM en son nom, depuis sa vraie boîte. */
export const SEND_SCOPES = [...SCOPES, "Mail.Send"];
/** Autorisations en plus de la lecture des mails : envoi (boîte de Laurent), fichiers SharePoint / OneDrive, réunions Teams. */
export interface Caps {
  send?: boolean;
  files?: boolean;
  /** Lecture des réunions Teams et de leurs transcriptions (comptes rendus automatiques). */
  meetings?: boolean;
  /** Créer des réunions Teams (enregistrement auto) et poser l'événement dans l'agenda. */
  organize?: boolean;
}
/** Réunions en ligne + transcriptions des réunions organisées par la personne. */
export const MEETING_SCOPES = [
  "OnlineMeetings.Read",
  "OnlineMeetingTranscript.Read.All",
];
/** Création de réunions Teams (avec enregistrement auto) + pose de l'événement dans l'agenda. */
export const ORGANIZE_SCOPES = [
  "OnlineMeetings.ReadWrite",
  "Calendars.ReadWrite",
];
const scopesOf = (c: Caps | boolean = {}) => {
  const caps = typeof c === "boolean" ? { send: c } : c;
  return [
    ...SCOPES,
    ...(caps.send ? ["Mail.Send"] : []),
    ...(caps.files ? ["Files.Read.All"] : []),
    ...(caps.meetings ? MEETING_SCOPES : []),
    ...(caps.organize ? ORGANIZE_SCOPES : []),
  ];
};

export interface MailAccountRecord {
  id: string;
  email: string;
  name: string;
  /** Jeton de renouvellement Microsoft, chiffré (AES-256-GCM). */
  refreshToken: string;
  connectedBy: string;
  connectedAt: string;
  /** Dernière erreur d'accès (jeton expiré, accès retiré…) : il faut reconnecter la boîte. */
  lastError?: string | null;
  lastUsedAt?: string | null;
  /** Autorisation d'envoyer (Mail.Send) accordée à la connexion. */
  canSend?: boolean;
  /** Autorisation de lire les fichiers SharePoint / OneDrive (Files.Read.All). */
  canFiles?: boolean;
  /** Autorisation de lire les réunions Teams et leurs transcriptions. */
  canMeetings?: boolean;
  /** Autorisation de créer des réunions Teams (enregistrement auto) et des événements d'agenda. */
  canOrganize?: boolean;
}

export interface MailMessage {
  mailbox: string;
  id: string;
  subject: string;
  from: string;
  fromName: string;
  to: string[];
  date: string;
  preview: string;
  webLink: string;
  hasAttachments: boolean;
}

export class OutlookError extends Error {}

export const outlookConfigured = () =>
  !!(process.env.MS_CLIENT_ID?.trim() && process.env.MS_CLIENT_SECRET?.trim());
const tenant = () => process.env.MS_TENANT_ID?.trim() || "common";
const authBase = () =>
  `https://login.microsoftonline.com/${encodeURIComponent(tenant())}/oauth2/v2.0`;
const GRAPH = "https://graph.microsoft.com/v1.0";

// --- Chiffrement du jeton ---

function key() {
  const base =
    process.env.MAIL_ENCRYPTION_KEY?.trim() ||
    process.env.MS_CLIENT_SECRET?.trim() ||
    "";
  if (!base)
    throw new OutlookError(
      "Connexion Outlook non configurée (MS_CLIENT_SECRET manquant sur Vercel).",
    );
  return createHash("sha256").update(`netforce-mail-tokens:${base}`).digest();
}
export function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1.${iv.toString("base64url")}.${c.getAuthTag().toString("base64url")}.${data.toString("base64url")}`;
}
export function unseal(box: string): string {
  const [v, iv, tag, data] = box.split(".");
  if (v !== "v1" || !iv || !tag || !data)
    throw new OutlookError("Jeton illisible : reconnecte la boîte.");
  try {
    const d = createDecipheriv(
      "aes-256-gcm",
      key(),
      Buffer.from(iv, "base64url"),
    );
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([
      d.update(Buffer.from(data, "base64url")),
      d.final(),
    ]).toString("utf8");
  } catch {
    throw new OutlookError(
      "Jeton illisible (clé changée ?) : reconnecte la boîte.",
    );
  }
}

// --- « state » OAuth signé : qui a lancé la connexion, valable 10 minutes ---

export function signState(payload: {
  uid: string;
  email: string;
  back?: string;
  send?: boolean;
  files?: boolean;
  meetings?: boolean;
  organize?: boolean;
}): string {
  const body = Buffer.from(
    JSON.stringify({
      ...payload,
      exp: Date.now() + 10 * 60_000,
      n: randomBytes(8).toString("hex"),
    }),
  ).toString("base64url");
  const sig = createHmac("sha256", key()).update(body).digest("base64url");
  return `${body}.${sig}`;
}
export function readState(state: string): {
  uid: string;
  email: string;
  back?: string;
  send?: boolean;
  files?: boolean;
  meetings?: boolean;
  organize?: boolean;
} {
  const [body, sig] = state.split(".");
  if (
    !body ||
    !sig ||
    !safeEqual(
      sig,
      createHmac("sha256", key()).update(body).digest("base64url"),
    )
  )
    throw new OutlookError("Lien de connexion invalide.");
  const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
    uid: string;
    email: string;
    back?: string;
    send?: boolean;
    files?: boolean;
    meetings?: boolean;
    organize?: boolean;
    exp: number;
  };
  if (!p.exp || p.exp < Date.now())
    throw new OutlookError("Lien de connexion expiré : recommence.");
  return p;
}

export function authorizeUrl(
  redirectUri: string,
  state: string,
  caps: Caps | boolean = {},
): string {
  const u = new URL(`${authBase()}/authorize`);
  u.searchParams.set("client_id", process.env.MS_CLIENT_ID!.trim());
  u.searchParams.set("response_type", "code");
  u.searchParams.set("redirect_uri", redirectUri);
  u.searchParams.set("response_mode", "query");
  u.searchParams.set("scope", scopesOf(caps).join(" "));
  u.searchParams.set("state", state);
  // Toujours proposer le choix du compte : on branche une boîte différente à chaque fois.
  u.searchParams.set("prompt", "select_account");
  return u.toString();
}

async function tokenRequest(
  params: Record<string, string>,
  caps: Caps | boolean = {},
) {
  const r = await fetch(`${authBase()}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.MS_CLIENT_ID!.trim(),
      client_secret: process.env.MS_CLIENT_SECRET!.trim(),
      scope: scopesOf(caps).join(" "),
      ...params,
    }),
  });
  const j = (await r.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
    error_description?: string;
  };
  if (!r.ok || !j.access_token)
    throw new OutlookError(
      `Microsoft a refusé l'accès${j.error ? ` (${j.error})` : ""} : reconnecte la boîte.`,
    );
  return j as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
  };
}

/** Retour de la connexion Microsoft : enregistre la boîte (ou la met à jour si elle était déjà branchée). */
export async function connectFromCode(
  code: string,
  redirectUri: string,
  by: string,
  capsIn: Caps | boolean = {},
): Promise<MailAccountRecord> {
  const caps: Caps = typeof capsIn === "boolean" ? { send: capsIn } : capsIn;
  const send = !!caps.send;
  const t = await tokenRequest(
    { grant_type: "authorization_code", code, redirect_uri: redirectUri },
    caps,
  );
  const has = (sc: string) =>
    new RegExp(`(^|\\s|/)${sc.replace(".", "\\.")}(\\s|$)`, "i").test(
      t.scope ?? "",
    );
  const canSend = send && has("Mail.Send");
  if (send && !canSend)
    throw new OutlookError(
      "Microsoft n'a pas accordé l'envoi de mails (Mail.Send) : ajoute cette autorisation à l'application Azure, puis recommence.",
    );
  const grantedFiles = !!caps.files && has("Files.Read.All");
  if (caps.files && !grantedFiles)
    throw new OutlookError(
      "Microsoft n'a pas accordé la lecture des fichiers (Files.Read.All) : ajoute cette autorisation à l'application Azure, puis recommence.",
    );
  const grantedMeetings =
    !!caps.meetings && has("OnlineMeetingTranscript.Read.All");
  if (caps.meetings && !grantedMeetings)
    throw new OutlookError(
      "Microsoft n'a pas accordé la lecture des transcriptions (OnlineMeetingTranscript.Read.All) : ajoute cette autorisation à l'application Azure et accorde le consentement administrateur, puis recommence.",
    );
  const grantedOrganize =
    !!caps.organize &&
    has("OnlineMeetings.ReadWrite") &&
    has("Calendars.ReadWrite");
  if (caps.organize && !grantedOrganize)
    throw new OutlookError(
      "Microsoft n'a pas accordé la création de réunions (OnlineMeetings.ReadWrite + Calendars.ReadWrite) : ajoute ces autorisations à l'application Azure, puis recommence.",
    );
  if (!t.refresh_token)
    throw new OutlookError(
      "Microsoft n'a pas donné d'accès durable (offline_access) : vérifie les autorisations de l'application.",
    );
  const me = await graph<{
    mail?: string;
    userPrincipalName?: string;
    displayName?: string;
  }>(t.access_token, "/me?$select=mail,userPrincipalName,displayName");
  const email = String(me.mail || me.userPrincipalName || "").toLowerCase();
  if (!email) throw new OutlookError("Adresse de la boîte introuvable.");
  const id = createHash("sha256").update(email).digest("hex").slice(0, 24);
  // Une reconnexion garde les autorisations déjà accordées (envoi, fichiers) : Microsoft s'en souvient.
  const prev = (await (
    await store()
  ).get(MAIL_COLLECTION, id)) as unknown as MailAccountRecord | null;
  const rec: MailAccountRecord = {
    id,
    email,
    name: me.displayName || email,
    refreshToken: seal(t.refresh_token),
    connectedBy: by,
    connectedAt: new Date().toISOString(),
    lastError: null,
    lastUsedAt: null,
    canSend: canSend || (!send && !!prev?.canSend),
    canFiles: grantedFiles || (!caps.files && !!prev?.canFiles),
    canMeetings: grantedMeetings || (!caps.meetings && !!prev?.canMeetings),
    canOrganize: grantedOrganize || (!caps.organize && !!prev?.canOrganize),
  };
  await (
    await store()
  ).set(MAIL_COLLECTION, id, rec as unknown as Record<string, unknown>);
  tokens.set(id, {
    token: t.access_token,
    until: Date.now() + ((t.expires_in ?? 3600) - 120) * 1000,
  });
  return rec;
}

export async function listAccounts(): Promise<MailAccountRecord[]> {
  const rows = (await (
    await store()
  ).list(MAIL_COLLECTION)) as unknown as MailAccountRecord[];
  return rows.sort((a, b) => a.email.localeCompare(b.email));
}

export async function removeAccount(id: string) {
  tokens.delete(id);
  await (await store()).remove(MAIL_COLLECTION, id);
}

// Jetons d'accès en mémoire (valables environ une heure).
const tokens = new Map<string, { token: string; until: number }>();

async function accessToken(acc: MailAccountRecord): Promise<string> {
  const c = tokens.get(acc.id);
  if (c && c.until > Date.now()) return c.token;
  const s = await store();
  try {
    const t = await tokenRequest(
      { grant_type: "refresh_token", refresh_token: unseal(acc.refreshToken) },
      {
        send: !!acc.canSend,
        files: !!acc.canFiles,
        meetings: !!acc.canMeetings,
        organize: !!acc.canOrganize,
      },
    );
    tokens.set(acc.id, {
      token: t.access_token,
      until: Date.now() + ((t.expires_in ?? 3600) - 120) * 1000,
    });
    // Microsoft renouvelle le jeton de renouvellement : on garde le dernier.
    await s.update(MAIL_COLLECTION, acc.id, {
      ...(t.refresh_token ? { refreshToken: seal(t.refresh_token) } : {}),
      lastError: null,
      lastUsedAt: new Date().toISOString(),
    });
    return t.access_token;
  } catch (e) {
    await s
      .update(MAIL_COLLECTION, acc.id, {
        lastError: e instanceof Error ? e.message : String(e),
      })
      .catch(() => null);
    throw e;
  }
}

async function graph<T>(token: string, path: string): Promise<T> {
  const r = await fetch(`${GRAPH}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Prefer: 'outlook.body-content-type="text"',
    },
  });
  const j = (await r.json().catch(() => ({}))) as T & {
    error?: { code?: string; message?: string };
  };
  if (!r.ok)
    throw new OutlookError(
      `Outlook : ${j.error?.message ?? `erreur ${r.status}`}`,
    );
  return j;
}

type GraphMsg = {
  id: string;
  subject?: string;
  from?: { emailAddress?: { address?: string; name?: string } };
  toRecipients?: { emailAddress?: { address?: string } }[];
  receivedDateTime?: string;
  bodyPreview?: string;
  webLink?: string;
  hasAttachments?: boolean;
  body?: { content?: string };
  ccRecipients?: { emailAddress?: { address?: string } }[];
};
const SELECT =
  "id,subject,from,toRecipients,receivedDateTime,bodyPreview,webLink,hasAttachments";
const toMsg = (mailbox: string, m: GraphMsg): MailMessage => ({
  mailbox,
  id: m.id,
  subject: m.subject || "(sans objet)",
  from: (m.from?.emailAddress?.address ?? "").toLowerCase(),
  fromName: m.from?.emailAddress?.name ?? "",
  to: (m.toRecipients ?? [])
    .map((x) => (x.emailAddress?.address ?? "").toLowerCase())
    .filter(Boolean),
  date: m.receivedDateTime ?? "",
  preview: (m.bodyPreview ?? "").slice(0, 300),
  webLink: m.webLink ?? "",
  hasAttachments: !!m.hasAttachments,
});

/** Guillemets retirés : la recherche Microsoft (KQL) les utilise comme délimiteurs. */
const kql = (s: string) => s.replace(/["\\]/g, " ").trim();

/**
 * Mails d'une ou de toutes les boîtes : recherche libre, échanges avec une adresse, ou les plus récents.
 * Les boîtes en erreur sont signalées sans bloquer les autres.
 */
export async function searchMail(opts: {
  query?: string;
  participant?: string;
  mailbox?: string;
  limit?: number;
}) {
  const accounts = (await listAccounts()).filter(
    (a) =>
      !opts.mailbox ||
      a.email === opts.mailbox.toLowerCase() ||
      a.id === opts.mailbox,
  );
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 50);
  const terms = [
    opts.participant ? `participants:${kql(opts.participant)}` : "",
    opts.query ? kql(opts.query) : "",
  ]
    .filter(Boolean)
    .join(" ");
  const errors: { mailbox: string; error: string }[] = [];
  const results = await Promise.all(
    accounts.map(async (a) => {
      try {
        const token = await accessToken(a);
        const path = terms
          ? `/me/messages?$search=${encodeURIComponent(`"${terms}"`)}&$top=${limit}&$select=${SELECT}`
          : `/me/messages?$top=${limit}&$orderby=receivedDateTime desc&$select=${SELECT}`;
        const j = await graph<{ value?: GraphMsg[] }>(token, path);
        return (j.value ?? []).map((m) => toMsg(a.email, m));
      } catch (e) {
        errors.push({
          mailbox: a.email,
          error: e instanceof Error ? e.message : String(e),
        });
        return [];
      }
    }),
  );
  const messages = results
    .flat()
    .sort((x, y) => y.date.localeCompare(x.date))
    .slice(0, limit);
  return { mailboxes: accounts.map((a) => a.email), messages, errors };
}

/** Un mail complet (texte brut). */
export async function readMail(mailbox: string, id: string) {
  const acc = (await listAccounts()).find(
    (a) => a.email === mailbox.toLowerCase() || a.id === mailbox,
  );
  if (!acc) throw new OutlookError("Boîte mail inconnue.");
  if (!/^[A-Za-z0-9_\-=+/]{10,400}$/.test(id))
    throw new OutlookError("Identifiant de mail invalide.");
  const token = await accessToken(acc);
  const m = await graph<GraphMsg>(
    token,
    `/me/messages/${encodeURIComponent(id)}?$select=${SELECT},body,ccRecipients`,
  );
  return {
    ...toMsg(acc.email, m),
    cc: (m.ccRecipients ?? [])
      .map((x) => (x.emailAddress?.address ?? "").toLowerCase())
      .filter(Boolean),
    body: (m.body?.content ?? "")
      .replace(/\r/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, 20000),
  };
}

/** Messages reçus (boîte de réception) d'un compte depuis une date : pour l'ingestion automatique dans les fiches. */
export async function inboxSince(
  acc: MailAccountRecord,
  sinceISO: string,
  limit = 100,
): Promise<MailMessage[]> {
  const filter = encodeURIComponent(`receivedDateTime ge ${sinceISO}`);
  const top = Math.min(Math.max(limit, 1), 200);
  const path = `/me/mailFolders('inbox')/messages?$filter=${filter}&$orderby=receivedDateTime%20desc&$top=${top}&$select=${SELECT}`;
  const j = await graphAs<{ value?: GraphMsg[] }>(acc, path);
  return (j.value ?? []).map((m) => toMsg(acc.email, m));
}

// --- Envoi depuis la boîte d'envoi ---

/** La boîte qui envoie les mails du CRM : celle de Laurent, si elle est branchée avec l'autorisation d'envoi. */
export async function senderAccount(
  email: string,
): Promise<MailAccountRecord | null> {
  if (!outlookConfigured()) return null;
  const acc = (await listAccounts()).find(
    (a) => a.email === email.toLowerCase(),
  );
  return acc?.canSend ? acc : null;
}

/** Envoie un mail depuis la boîte (il apparaît dans ses « Éléments envoyés »). */
export async function sendFromMailbox(
  acc: MailAccountRecord,
  m: { to: string; subject: string; html: string },
): Promise<void> {
  const token = await accessToken(acc);
  const r = await fetch(`${GRAPH}/me/sendMail`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      message: {
        subject: m.subject,
        body: { contentType: "HTML", content: m.html },
        toRecipients: [{ emailAddress: { address: m.to } }],
      },
      saveToSentItems: true,
    }),
  });
  if (!r.ok) {
    const j = (await r.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    const msg = `Envoi Outlook refusé : ${j.error?.message ?? `erreur ${r.status}`}`;
    if (r.status === 401 || r.status === 403)
      await (await store())
        .update(MAIL_COLLECTION, acc.id, { lastError: msg })
        .catch(() => null);
    throw new OutlookError(msg);
  }
}

// --- Fichiers SharePoint / OneDrive (import dans la banque d'images) ---

/** Boîte connectée avec la lecture des fichiers. */
export async function filesAccount(): Promise<MailAccountRecord | null> {
  if (!outlookConfigured()) return null;
  return (
    (await listAccounts()).find((a) => a.canFiles && !a.lastError) ??
    (await listAccounts()).find((a) => a.canFiles) ??
    null
  );
}

export interface DriveEntry {
  /** Nœud à ouvrir : « site:<id> », « drive:<driveId> », « item:<driveId>:<itemId> ». */
  node: string;
  name: string;
  kind: "site" | "drive" | "folder" | "file";
  size?: number;
  mime?: string;
  childCount?: number;
}

async function graphAs<T>(acc: MailAccountRecord, path: string): Promise<T> {
  return graph<T>(await accessToken(acc), path);
}

type GItem = {
  id: string;
  name: string;
  size?: number;
  folder?: { childCount?: number };
  file?: { mimeType?: string };
};
const toEntry = (driveId: string, i: GItem): DriveEntry =>
  i.folder
    ? {
        node: `item:${driveId}:${i.id}`,
        name: i.name,
        kind: "folder",
        childCount: i.folder.childCount ?? 0,
      }
    : {
        node: `item:${driveId}:${i.id}`,
        name: i.name,
        kind: "file",
        size: i.size ?? 0,
        mime: i.file?.mimeType ?? "",
      };

const safeId = (v: string) => /^[A-Za-z0-9!._,~-]{1,300}$/.test(v);

/** Contenu d'un nœud : « root » (OneDrive + sites), un site (ses bibliothèques), une bibliothèque ou un dossier. */
export async function browseDrive(
  acc: MailAccountRecord,
  node: string,
): Promise<{ entries: DriveEntry[] }> {
  if (node === "root") {
    const [drive, sites] = await Promise.all([
      graphAs<{ id: string }>(acc, "/me/drive?$select=id").catch(() => null),
      graphAs<{
        value?: { id: string; displayName?: string; name?: string }[];
      }>(acc, "/sites?search=*&$top=50&$select=id,displayName,name").catch(
        () => ({ value: [] }),
      ),
    ]);
    const entries: DriveEntry[] = [];
    if (drive?.id)
      entries.push({
        node: `drive:${drive.id}`,
        name: "Mon OneDrive",
        kind: "drive",
      });
    for (const s of sites.value ?? [])
      entries.push({
        node: `site:${s.id}`,
        name: s.displayName || s.name || "Site",
        kind: "site",
      });
    return { entries };
  }
  const [kind, a, b] = node.split(":");
  if (kind === "site" && a && /^[A-Za-z0-9.,-]{1,300}$/.test(node.slice(5))) {
    const id = node.slice(5);
    const d = await graphAs<{ value?: { id: string; name: string }[] }>(
      acc,
      `/sites/${encodeURIComponent(id)}/drives?$select=id,name`,
    );
    return {
      entries: (d.value ?? []).map((x) => ({
        node: `drive:${x.id}`,
        name: x.name,
        kind: "drive" as const,
      })),
    };
  }
  const list = async (path: string, driveId: string) => {
    const out: DriveEntry[] = [];
    let next: string | undefined =
      `${path}?$top=200&$select=id,name,size,folder,file`;
    for (let page = 0; next && page < 20; page++) {
      const j: { value?: GItem[]; "@odata.nextLink"?: string } = await graphAs(
        acc,
        next,
      );
      out.push(...(j.value ?? []).map((i) => toEntry(driveId, i)));
      next = j["@odata.nextLink"]?.replace(
        "https://graph.microsoft.com/v1.0",
        "",
      );
    }
    return out;
  };
  if (kind === "drive" && a && safeId(a))
    return {
      entries: await list(`/drives/${encodeURIComponent(a)}/root/children`, a),
    };
  if (kind === "item" && a && b && safeId(a) && safeId(b))
    return {
      entries: await list(
        `/drives/${encodeURIComponent(a)}/items/${encodeURIComponent(b)}/children`,
        a,
      ),
    };
  throw new OutlookError("Dossier introuvable.");
}

/** Contenu d'un fichier (flux) : le serveur le relaie au navigateur, sans limite de taille. */
export async function driveFile(
  acc: MailAccountRecord,
  node: string,
): Promise<Response> {
  const [kind, a, b] = node.split(":");
  if (kind !== "item" || !a || !b || !safeId(a) || !safeId(b))
    throw new OutlookError("Fichier introuvable.");
  const token = await accessToken(acc);
  const r = await fetch(
    `${GRAPH}/drives/${encodeURIComponent(a)}/items/${encodeURIComponent(b)}/content`,
    { headers: { Authorization: `Bearer ${token}` }, redirect: "follow" },
  );
  if (!r.ok || !r.body)
    throw new OutlookError(`SharePoint : erreur ${r.status}`);
  return r;
}

// --- Réunions Teams et transcriptions (comptes rendus automatiques) ---

/** Boîtes branchées avec la lecture des réunions Teams. */
export async function meetingsAccounts(): Promise<MailAccountRecord[]> {
  if (!outlookConfigured()) return [];
  return (await listAccounts()).filter((a) => a.canMeetings);
}

/** Boîtes branchées avec le droit de créer des réunions Teams (enregistrement auto). */
export async function organizeAccounts(): Promise<MailAccountRecord[]> {
  if (!outlookConfigured()) return [];
  return (await listAccounts()).filter((a) => a.canOrganize);
}

export interface NewTeamsMeeting {
  subject: string;
  /** Début et fin au format ISO 8601 UTC (…Z). */
  startISO: string;
  endISO: string;
  /** Adresses des invités (facultatif) : ils reçoivent une invitation d'agenda. */
  attendees?: string[];
}
export interface TeamsMeetingCreated {
  joinUrl: string;
  meetingId: string;
  eventWebLink?: string;
  organizer: string;
}

/**
 * Crée une réunion Teams avec enregistrement + transcription automatiques (recordAutomatically),
 * puis pose un événement d'agenda contenant le lien (et envoie les invitations aux destinataires).
 * Nécessite une boîte branchée avec l'autorisation « organiser » (OnlineMeetings.ReadWrite + Calendars.ReadWrite)
 * et la politique Teams d'auto-enregistrement activée côté administrateur.
 */
export async function createTeamsMeeting(
  acc: MailAccountRecord,
  input: NewTeamsMeeting,
): Promise<TeamsMeetingCreated> {
  const token = await accessToken(acc);
  // 1. Réunion en ligne avec enregistrement automatique.
  const mr = await fetch(`${GRAPH}/me/onlineMeetings`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      subject: input.subject,
      startDateTime: input.startISO,
      endDateTime: input.endISO,
      recordAutomatically: true,
    }),
  });
  const mj = (await mr.json().catch(() => ({}))) as {
    id?: string;
    joinWebUrl?: string;
    joinUrl?: string;
    error?: { message?: string };
  };
  const joinUrl = mj.joinWebUrl || mj.joinUrl || "";
  if (!mr.ok || !joinUrl) {
    const msg = `Création de la réunion Teams refusée : ${mj.error?.message ?? `erreur ${mr.status}`}`;
    if (mr.status === 401 || mr.status === 403)
      await (await store())
        .update(MAIL_COLLECTION, acc.id, { lastError: msg })
        .catch(() => null);
    throw new OutlookError(msg);
  }
  // 2. Événement d'agenda avec le lien (et invitations). La réunion existe déjà : l'événement est un plus.
  let eventWebLink: string | undefined;
  const dt = (iso: string) => iso.replace(/Z$/, "");
  try {
    const ev = await fetch(`${GRAPH}/me/events`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        subject: input.subject,
        start: { dateTime: dt(input.startISO), timeZone: "UTC" },
        end: { dateTime: dt(input.endISO), timeZone: "UTC" },
        location: { displayName: "Réunion Microsoft Teams" },
        body: {
          contentType: "HTML",
          content: `Réunion Microsoft Teams (enregistrée et transcrite automatiquement).<br><br><a href="${joinUrl}">Rejoindre la réunion Teams</a>`,
        },
        attendees: (input.attendees ?? []).map((a) => ({
          emailAddress: { address: a },
          type: "required",
        })),
      }),
    });
    const ej = (await ev.json().catch(() => ({}))) as { webLink?: string };
    if (ev.ok) eventWebLink = ej.webLink;
  } catch {
    // Pas grave : la réunion est créée, seul l'événement d'agenda a échoué.
  }
  return {
    joinUrl,
    meetingId: mj.id ?? "",
    eventWebLink,
    organizer: acc.email,
  };
}

export interface TeamsTranscript {
  /** Identifiant de la réunion en ligne (onlineMeeting). */
  meetingId: string;
  /** Identifiant de la transcription. */
  transcriptId: string;
  createdDateTime: string;
}

/**
 * Transcriptions des réunions organisées par la personne depuis `sinceISO`.
 * Graph : GET /me/onlineMeetings/getAllTranscripts() (jeton délégué OnlineMeetingTranscript.Read.All).
 */
export async function listTranscripts(
  acc: MailAccountRecord,
  sinceISO: string,
): Promise<TeamsTranscript[]> {
  const out: TeamsTranscript[] = [];
  let next: string | undefined =
    `/me/onlineMeetings/getAllTranscripts()?$top=100`;
  for (let page = 0; next && page < 10; page++) {
    const j: {
      value?: { id?: string; meetingId?: string; createdDateTime?: string }[];
      "@odata.nextLink"?: string;
    } = await graphAs(acc, next);
    for (const t of j.value ?? []) {
      if (!t.id || !t.meetingId || !t.createdDateTime) continue;
      if (t.createdDateTime < sinceISO) continue;
      out.push({
        meetingId: t.meetingId,
        transcriptId: t.id,
        createdDateTime: t.createdDateTime,
      });
    }
    next = j["@odata.nextLink"]?.replace(
      "https://graph.microsoft.com/v1.0",
      "",
    );
  }
  return out;
}

/** Contenu VTT d'une transcription (texte brut). */
export async function transcriptText(
  acc: MailAccountRecord,
  meetingId: string,
  transcriptId: string,
): Promise<string> {
  if (!safeId(meetingId) || !safeId(transcriptId))
    throw new OutlookError("Transcription introuvable.");
  const token = await accessToken(acc);
  const r = await fetch(
    `${GRAPH}/me/onlineMeetings/${encodeURIComponent(meetingId)}/transcripts/${encodeURIComponent(transcriptId)}/content?$format=text/vtt`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!r.ok) throw new OutlookError(`Transcription Teams : erreur ${r.status}`);
  return (await r.text()).slice(0, 200_000);
}

export interface TeamsMeetingInfo {
  subject: string;
  start: string;
  participants: { name: string; email: string }[];
}

/** Sujet, début et participants d'une réunion en ligne. */
export async function meetingInfo(
  acc: MailAccountRecord,
  meetingId: string,
): Promise<TeamsMeetingInfo> {
  if (!safeId(meetingId)) throw new OutlookError("Réunion introuvable.");
  const m = await graphAs<{
    subject?: string;
    startDateTime?: string;
    participants?: {
      attendees?: {
        upn?: string;
        identity?: { user?: { displayName?: string } };
      }[];
      organizer?: {
        upn?: string;
        identity?: { user?: { displayName?: string } };
      };
    };
  }>(
    acc,
    `/me/onlineMeetings/${encodeURIComponent(meetingId)}?$select=subject,startDateTime,participants`,
  );
  const people = [
    m.participants?.organizer,
    ...(m.participants?.attendees ?? []),
  ].filter(Boolean) as {
    upn?: string;
    identity?: { user?: { displayName?: string } };
  }[];
  const seen = new Set<string>();
  const participants: { name: string; email: string }[] = [];
  for (const p of people) {
    const email = (p.upn ?? "").toLowerCase();
    const name = p.identity?.user?.displayName ?? "";
    const key = email || name;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    participants.push({ name, email });
  }
  return {
    subject: m.subject || "Réunion Teams",
    start: m.startDateTime || "",
    participants,
  };
}
