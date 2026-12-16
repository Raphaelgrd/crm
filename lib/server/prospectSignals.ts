// Agent « Prospects du matin » : chaque matin de semaine, il parcourt des sources publiques gratuites
//   - BOAMP (appels d'offres publics français),
//   - TED (appels d'offres européens),
//   - Google Actualités (communes qui créent ou arment leur police municipale, recrutements, incidents…),
// fait trier chaque signal par l'IA (pertinence pour le G.I.E, acheteur, action à mener, premier mail),
// signale ceux déjà présents dans le CRM, enregistre le tout et envoie un résumé à l'équipe.
// Rien n'est envoyé aux prospects : l'équipe valide chaque signal dans la page « Prospects du matin ».
import { createHash } from "node:crypto";
import { escapeHtml } from "@/lib/escapeHtml";
import { chatCompletion } from "./llm";
import { store } from "./store";
import { getNotify, SETTINGS_COL } from "./notifySettings";
import { mailConfigured, sendContactMail } from "./sendMail";

export const SIGNALS_COL = "prospect_signals";
const SETTINGS_DOC = "prospectSignals";
const APP_URL =
  process.env.NEXT_PUBLIC_APP_URL ?? "https://crm.netforce-defense.com";
const UA = "Mozilla/5.0 (compatible; NetforceCRM/1.0)";

export type SignalSource = "boamp" | "ted" | "news";
export type SignalStatus = "new" | "added" | "dismissed" | "irrelevant";

export interface RawSignal {
  key: string;
  source: SignalSource;
  title: string;
  url: string;
  buyer?: string;
  date: string;
  deadline?: string;
  country?: string;
  /** Département (BOAMP) ou média (actualités). */
  place?: string;
}

export interface ProspectSignal extends RawSignal {
  id: string;
  status: SignalStatus;
  score: number;
  buyerType: string;
  org: string;
  city: string;
  reason: string;
  action: string;
  emailSubject: string;
  emailBody: string;
  /** Organisation ou contact déjà dans le CRM. */
  known?: { kind: "organization" | "contact"; id: string; name: string };
  foundAt: string;
  handledAt?: string;
  handledBy?: string;
  organizationId?: string;
}

export interface SignalSettings {
  enabled: boolean;
  /** Mots-clés cherchés dans l'objet des avis BOAMP. */
  boampKeywords: string[];
  /** Recherches Google Actualités (syntaxe Google, sans « when: »). */
  newsQueries: string[];
  /** Appels d'offres européens hors France. */
  ted: boolean;
  /** Score minimal pour apparaître dans la page et le résumé. */
  minScore: number;
}

export const DEFAULT_SETTINGS: SignalSettings = {
  enabled: true,
  boampKeywords: [
    "police municipale",
    "impulsion électrique",
    "pistolet à impulsion",
    "armement",
    "pare-balles",
    "bâton de défense",
    "tonfa",
    "maintien de l'ordre",
    "équipement de protection individuelle police",
    "ASVP",
    "administration pénitentiaire",
    "gendarmerie",
    "agents de sécurité",
  ],
  newsQueries: [
    '"police municipale" (armement OR "pistolet à impulsion électrique" OR taser)',
    '"création d\'une police municipale" OR "créer une police municipale"',
    '"policiers municipaux" (recrutement OR renfort OR effectifs)',
    '"conseil municipal" "police municipale" (budget OR équipement)',
    '"policier municipal" (agressé OR agression OR blessé)',
    '"agents de sécurité" (équipement OR armement) entreprise',
  ],
  ted: true,
  minScore: 45,
};

export async function getSignalSettings(): Promise<SignalSettings> {
  try {
    const s = (await (
      await store()
    ).get(SETTINGS_COL, SETTINGS_DOC)) as Partial<SignalSettings> | null;
    if (s) {
      const list = (v: unknown, fb: string[]) =>
        Array.isArray(v)
          ? v
              .map((x) => String(x).trim())
              .filter(Boolean)
              .slice(0, 30)
          : fb;
      return {
        enabled: s.enabled !== false,
        boampKeywords: list(s.boampKeywords, DEFAULT_SETTINGS.boampKeywords),
        newsQueries: list(s.newsQueries, DEFAULT_SETTINGS.newsQueries),
        ted: s.ted !== false,
        minScore: Number.isFinite(Number(s.minScore))
          ? Math.max(0, Math.min(100, Number(s.minScore)))
          : DEFAULT_SETTINGS.minScore,
      };
    }
  } catch {
    /* réglage illisible : valeurs par défaut */
  }
  return DEFAULT_SETTINGS;
}

export async function saveSignalSettings(
  v: Partial<SignalSettings>,
): Promise<SignalSettings> {
  const cur = await getSignalSettings();
  const list = (x: unknown, fb: string[]) =>
    Array.isArray(x)
      ? [
          ...new Set(
            x.map((y) => String(y).trim().slice(0, 200)).filter(Boolean),
          ),
        ].slice(0, 30)
      : fb;
  const next: SignalSettings = {
    enabled: v.enabled === undefined ? cur.enabled : !!v.enabled,
    boampKeywords: list(v.boampKeywords, cur.boampKeywords),
    newsQueries: list(v.newsQueries, cur.newsQueries),
    ted: v.ted === undefined ? cur.ted : !!v.ted,
    minScore:
      v.minScore === undefined
        ? cur.minScore
        : Math.max(0, Math.min(100, Math.round(Number(v.minScore) || 0))),
  };
  await (
    await store()
  ).set(SETTINGS_COL, SETTINGS_DOC, next as unknown as Record<string, unknown>);
  return next;
}

// ——— Sources ———

const unescape = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&")
    .trim();
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const odsq = (s: string) => s.replace(/["\\]/g, " ").trim();

async function getJson(url: string, init?: RequestInit): Promise<unknown> {
  const r = await fetch(url, {
    ...init,
    headers: {
      "User-Agent": UA,
      Accept: "application/json",
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(25_000),
  });
  if (!r.ok) throw new Error(`${new URL(url).host} : HTTP ${r.status}`);
  return r.json();
}

/** Avis BOAMP publiés depuis `since` dont l'objet contient un des mots-clés (hors avis d'attribution). */
export async function fetchBoamp(
  keywords: string[],
  since: Date,
): Promise<RawSignal[]> {
  if (!keywords.length) return [];
  const words = keywords.map((k) => `search(objet, "${odsq(k)}")`).join(" OR ");
  const where = `(${words}) AND dateparution >= "${ymd(since)}" AND nature != "ATTRIBUTION"`;
  const u = new URL(
    "https://boamp-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/boamp/records",
  );
  u.searchParams.set("limit", "100");
  u.searchParams.set("order_by", "dateparution desc");
  u.searchParams.set(
    "select",
    "idweb,objet,nomacheteur,dateparution,datelimitereponse,code_departement,url_avis,nature_libelle",
  );
  u.searchParams.set("where", where);
  const j = (await getJson(u.toString())) as {
    results?: Record<string, unknown>[];
  };
  return (j.results ?? []).map((r) => {
    const dep = Array.isArray(r.code_departement)
      ? (r.code_departement as string[]).join(", ")
      : String(r.code_departement ?? "");
    return {
      key: `boamp:${r.idweb}`,
      source: "boamp" as const,
      title: unescape(String(r.objet ?? "")),
      url: String(
        r.url_avis ?? `https://www.boamp.fr/pages/avis/?q=idweb:${r.idweb}`,
      ),
      buyer: unescape(String(r.nomacheteur ?? "")),
      date: String(r.dateparution ?? ""),
      ...(r.datelimitereponse
        ? { deadline: String(r.datelimitereponse).slice(0, 10) }
        : {}),
      country: "France",
      ...(dep ? { place: `Dép. ${dep}` } : {}),
    };
  });
}

const pickLang = (v: unknown): string => {
  if (!v || typeof v !== "object") return String(v ?? "");
  const o = v as Record<string, unknown>;
  const val = o.fra ?? o.eng ?? Object.values(o)[0];
  return Array.isArray(val) ? String(val[0] ?? "") : String(val ?? "");
};

/** Avis européens (hors France, couverte par le BOAMP) : équipement de police et armes non létales. */
export async function fetchTed(since: Date): Promise<RawSignal[]> {
  const d = ymd(since).replace(/-/g, "");
  const query = `(classification-cpv IN (35200000) OR FT ~ (taser OR "less lethal" OR "non-lethal" OR "stun gun" OR "electroshock" OR "conducted energy")) AND publication-date>=${d} AND NOT buyer-country=FRA`;
  const j = (await getJson("https://api.ted.europa.eu/v3/notices/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query,
      fields: [
        "publication-number",
        "notice-title",
        "buyer-name",
        "buyer-country",
        "publication-date",
        "deadline-receipt-tender-date-lot",
        "links",
      ],
      limit: 60,
    }),
  })) as { notices?: Record<string, unknown>[] };
  return (j.notices ?? []).map((n) => {
    const links = (n.links ?? {}) as { html?: Record<string, string> };
    const deadline = Array.isArray(n["deadline-receipt-tender-date-lot"])
      ? String((n["deadline-receipt-tender-date-lot"] as string[])[0] ?? "")
      : "";
    return {
      key: `ted:${n["publication-number"]}`,
      source: "ted" as const,
      title: pickLang(n["notice-title"]),
      url:
        links.html?.FRA ??
        links.html?.ENG ??
        `https://ted.europa.eu/fr/notice/-/detail/${n["publication-number"]}`,
      buyer: pickLang(n["buyer-name"]),
      date: String(n["publication-date"] ?? "").slice(0, 10),
      ...(deadline ? { deadline: deadline.slice(0, 10) } : {}),
      country: Array.isArray(n["buyer-country"])
        ? String((n["buyer-country"] as string[])[0])
        : "",
    };
  });
}

/** Articles Google Actualités des derniers jours pour chaque recherche. */
export async function fetchNews(
  queries: string[],
  days: number,
): Promise<RawSignal[]> {
  const out: RawSignal[] = [];
  for (const q of queries) {
    const u = `https://news.google.com/rss/search?q=${encodeURIComponent(`${q} when:${days}d`)}&hl=fr&gl=FR&ceid=FR:fr`;
    try {
      const r = await fetch(u, {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(20_000),
      });
      if (!r.ok) continue;
      const xml = await r.text();
      for (const it of (xml.match(/<item>[\s\S]*?<\/item>/g) ?? []).slice(
        0,
        15,
      )) {
        const tag = (t: string) =>
          unescape(
            it.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`))?.[1] ?? "",
          );
        const title = tag("title");
        const media = tag("source");
        const link = tag("link");
        if (!title || !link) continue;
        const clean =
          media && title.endsWith(` - ${media}`)
            ? title.slice(0, -(media.length + 3))
            : title;
        const pub = Date.parse(tag("pubDate"));
        // Même article repris par plusieurs recherches : une seule clé (titre normalisé).
        out.push({
          key: `news:${norm(clean).slice(0, 140)}`,
          source: "news",
          title: clean,
          url: link,
          date: Number.isFinite(pub) ? ymd(new Date(pub)) : "",
          place: media,
          country: "France",
        });
      }
    } catch {
      /* une recherche en échec n'arrête pas les autres */
    }
  }
  return out;
}

// ——— Tri par l'IA ———

export const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const TRIAGE_SYSTEM = `Tu es le responsable du développement commercial de Netforce, fabricant français du G.I.E (gant à impulsion électrique), un équipement d'intervention non létal porté à la main, destiné aux forces de l'ordre (polices municipales, police nationale, gendarmerie, administration pénitentiaire, douanes), à la sécurité privée et à l'export.
On te donne des signaux (appels d'offres publics, articles de presse). Pour CHACUN, évalue s'il révèle un acheteur potentiel du G.I.E et ce qu'il faut faire.
Barème du score (0 à 100) :
- 80-100 : appel d'offres ouvert portant sur des armes non létales, pistolets à impulsion électrique, armement ou équipement d'intervention de policiers / agents ; ou commune qui vote l'armement de sa police municipale.
- 60-79 : commune ou organisme qui crée, renforce ou équipe sa police municipale / ses agents de sécurité ; budget sécurité voté.
- 40-59 : signal indirect (recrutement de policiers municipaux, tenues, agression d'un agent qui relance le débat sur l'équipement).
- 0-39 : sans rapport (travaux, bâtiments, véhicules, informatique, nettoyage, vidéoprotection seule, fait divers sans acheteur identifiable, article national sans acheteur précis).
Règles :
- N'invente rien : organisme, ville et faits viennent uniquement du signal. Si l'acheteur n'est pas identifiable, org = "".
- Appel d'offres ouvert : action = répondre à l'appel d'offres (vérifier dans le dossier de consultation si un lot couvre les PIE / équipements d'intervention) ; pas de mail de prospection pendant la procédure (emailSubject et emailBody vides).
- Autres signaux pertinents (score >= 45) : rédige le premier mail de Laurent Mollinari (Netforce) au responsable concerné (maire, adjoint à la sécurité, chef de police municipale…) : 80 à 140 mots, vouvoiement, cite le signal précis, présente le G.I.E en une phrase, propose une démonstration ou le prêt d'une paire pour un essai. Pas de prix, pas de chiffres inventés, pas de formule « J'espère que vous allez bien ». Signature : « Laurent Mollinari — Netforce ».
- Réponds en français.
Réponds UNIQUEMENT avec un tableau JSON, un objet par signal, dans l'ordre :
[{"i":0,"score":85,"buyerType":"Police municipale|Police / gendarmerie|Pénitentiaire|Sécurité privée|Collectivité|International|Autre","org":"Ville de …","city":"…","reason":"une phrase : pourquoi c'est (ou non) une opportunité","action":"une phrase : quoi faire maintenant","emailSubject":"","emailBody":""}]`;

export interface Triage {
  score: number;
  buyerType: string;
  org: string;
  city: string;
  reason: string;
  action: string;
  emailSubject: string;
  emailBody: string;
}

export function parseTriage(content: string, n: number): (Triage | null)[] {
  const start = content.indexOf("[");
  const end = content.lastIndexOf("]");
  const out: (Triage | null)[] = Array.from({ length: n }, () => null);
  if (start < 0 || end <= start) return out;
  let arr: unknown;
  try {
    arr = JSON.parse(content.slice(start, end + 1));
  } catch {
    return out;
  }
  if (!Array.isArray(arr)) return out;
  arr.forEach((x, k) => {
    if (!x || typeof x !== "object") return;
    const o = x as Record<string, unknown>;
    const i = Number.isInteger(o.i) ? Number(o.i) : k;
    if (i < 0 || i >= n) return;
    const s = (v: unknown, max: number) =>
      String(v ?? "")
        .trim()
        .slice(0, max);
    out[i] = {
      score: Math.max(0, Math.min(100, Math.round(Number(o.score) || 0))),
      buyerType: s(o.buyerType, 40) || "Autre",
      org: s(o.org, 120),
      city: s(o.city, 80),
      reason: s(o.reason, 400),
      action: s(o.action, 300),
      emailSubject: s(o.emailSubject, 160),
      emailBody: s(o.emailBody, 2000),
    };
  });
  return out;
}

async function triage(batch: RawSignal[]): Promise<(Triage | null)[]> {
  const list = batch
    .map(
      (s, i) =>
        `${i}. [${s.source === "boamp" ? "Appel d'offres France (BOAMP)" : s.source === "ted" ? `Appel d'offres européen (${s.country})` : `Presse (${s.place ?? ""})`}] ${s.title}` +
        (s.buyer ? ` — acheteur : ${s.buyer}` : "") +
        (s.place && s.source === "boamp" ? ` — ${s.place}` : "") +
        (s.deadline ? ` — date limite : ${s.deadline}` : "") +
        ` — publié le ${s.date}`,
    )
    .join("\n");
  const r = await chatCompletion({
    messages: [
      { role: "system", content: TRIAGE_SYSTEM },
      { role: "user", content: `Signaux à évaluer :\n${list}` },
    ],
    maxTokens: 6000,
    temperature: 0.2,
    meta: { feature: "prospects-du-matin" },
  });
  return parseTriage(r.content, batch.length);
}

// ——— Rapprochement avec le CRM ———

/** « Ville de Grenoble », « Mairie de Grenoble », « Commune de Grenoble » → « grenoble ». */
export const orgKey = (s: string) =>
  norm(s)
    .replace(
      /^(ville|mairie|commune|cc|communaute de communes|metropole|departement|conseil departemental)( de| du| des| d)? /,
      "",
    )
    .replace(/\b(police municipale|pm)\b/g, "")
    .trim();

export function findKnown(
  t: Pick<Triage, "org" | "city">,
  raw: Pick<RawSignal, "buyer">,
  orgs: { id: string; name: string }[],
  contacts: {
    id: string;
    company?: string;
    firstName?: string;
    lastName?: string;
  }[],
): ProspectSignal["known"] {
  const keys = [t.org, t.city, raw.buyer ?? ""]
    .map(orgKey)
    .filter((k) => k.length >= 3);
  if (!keys.length) return undefined;
  const o = orgs.find((x) => keys.includes(orgKey(x.name)));
  if (o) return { kind: "organization", id: o.id, name: o.name };
  const c = contacts.find((x) => x.company && keys.includes(orgKey(x.company)));
  if (c)
    return {
      kind: "contact",
      id: c.id,
      name:
        `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() +
        (c.company ? ` (${c.company})` : ""),
    };
  return undefined;
}

// ——— Passage du matin ———

export const signalId = (key: string) =>
  `s_${createHash("sha1").update(key).digest("hex").slice(0, 24)}`;

export interface RunResult {
  fetched: Record<SignalSource, number>;
  errors: string[];
  newSignals: number;
  relevant: number;
  triageFailed: number;
}

/** Un passage : collecte, élimine ce qui a déjà été vu, fait trier le reste, enregistre, prévient l'équipe. */
export async function runSignals(
  opts: { days?: number; maxNew?: number; mail?: boolean } = {},
): Promise<RunResult> {
  const settings = await getSignalSettings();
  const days = opts.days ?? 3;
  const since = new Date(Date.now() - days * 86_400_000);
  const errors: string[] = [];
  const grab = async (name: string, p: Promise<RawSignal[]>) =>
    p.catch((e) => {
      errors.push(`${name} : ${e instanceof Error ? e.message : String(e)}`);
      return [] as RawSignal[];
    });
  const [boamp, ted, news] = await Promise.all([
    grab("BOAMP", fetchBoamp(settings.boampKeywords, since)),
    settings.ted ? grab("TED", fetchTed(since)) : Promise.resolve([]),
    grab("Actualités", fetchNews(settings.newsQueries, days)),
  ]);
  const s = await store();
  const seen = new Set<string>();
  const fresh: RawSignal[] = [];
  for (const r of [...boamp, ...ted, ...news]) {
    if (!r.title || seen.has(r.key)) continue;
    seen.add(r.key);
    if (await s.get(SIGNALS_COL, signalId(r.key))) continue;
    fresh.push(r);
  }
  const todo = fresh.slice(0, opts.maxNew ?? 60);
  const [orgs, contacts] = await Promise.all([
    s.list("organizations"),
    s.list("contacts"),
  ]);
  const now = new Date().toISOString();
  let relevant = 0;
  let triageFailed = 0;
  const saved: ProspectSignal[] = [];
  for (let i = 0; i < todo.length; i += 15) {
    const batch = todo.slice(i, i + 15);
    let res: (Triage | null)[];
    try {
      res = await triage(batch);
    } catch (e) {
      errors.push(`IA : ${e instanceof Error ? e.message : String(e)}`);
      triageFailed += batch.length;
      // Signaux non triés : on ne les marque pas comme vus, ils seront retentés au prochain passage.
      continue;
    }
    for (const [k, raw] of batch.entries()) {
      const t = res[k];
      if (!t) {
        triageFailed++;
        continue;
      }
      const ok = t.score >= settings.minScore;
      if (ok) relevant++;
      const known = ok
        ? findKnown(
            t,
            raw,
            orgs as { id: string; name: string }[],
            contacts as { id: string; company?: string }[],
          )
        : undefined;
      const sig: ProspectSignal = {
        ...raw,
        ...t,
        id: signalId(raw.key),
        status: ok ? "new" : "irrelevant",
        foundAt: now,
        ...(known ? { known } : {}),
      };
      await s.set(
        SIGNALS_COL,
        sig.id,
        Object.fromEntries(
          Object.entries(sig).filter(([, v]) => v !== undefined),
        ) as Record<string, unknown>,
      );
      if (ok) saved.push(sig);
    }
  }
  if (opts.mail !== false && saved.length)
    await mailDigest(saved).catch((e) =>
      errors.push(`Email : ${e instanceof Error ? e.message : String(e)}`),
    );
  return {
    fetched: { boamp: boamp.length, ted: ted.length, news: news.length },
    errors,
    newSignals: todo.length,
    relevant,
    triageFailed,
  };
}

export const SOURCE_LABEL: Record<SignalSource, string> = {
  boamp: "Appel d'offres",
  ted: "Appel d'offres UE",
  news: "Presse",
};

async function mailDigest(list: ProspectSignal[]) {
  if (!(await mailConfigured())) return;
  const top = [...list].sort((a, b) => b.score - a.score).slice(0, 12);
  const rows = top
    .map(
      (
        x,
      ) => `<tr><td style="padding:8px 10px;border-bottom:1px solid #e2e8f0;vertical-align:top"><span style="display:inline-block;min-width:28px;text-align:center;border-radius:6px;padding:2px 6px;font-weight:bold;background:${x.score >= 75 ? "#fee2e2;color:#b91c1c" : "#fef3c7;color:#92400e"}">${x.score}</span></td>
<td style="padding:8px 10px;border-bottom:1px solid #e2e8f0"><strong>${escapeHtml(x.org || x.buyer || x.title)}</strong>${x.known ? ' <span style="color:#2563eb;font-size:12px">· déjà dans le CRM</span>' : ""}<br><span style="color:#475569">${escapeHtml(x.reason)}</span><br><span style="font-size:12px;color:#64748b">${SOURCE_LABEL[x.source]}${x.deadline ? ` · date limite ${escapeHtml(x.deadline)}` : ""} · <a href="${escapeHtml(x.url)}" style="color:#2563eb">source</a></span></td></tr>`,
    )
    .join("");
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a;max-width:640px">
<p><strong>${list.length} nouveau${list.length > 1 ? "x" : ""} ${list.length > 1 ? "signaux" : "signal"} d'achat</strong> repéré${list.length > 1 ? "s" : ""} ce matin.</p>
<table style="border-collapse:collapse;width:100%">${rows}</table>
<p style="margin-top:16px"><a href="${APP_URL}/prospects" style="display:inline-block;background:#2563eb;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:bold">Voir et traiter dans le CRM</a></p>
<p style="color:#64748b;font-size:12px">Mails de prospection préparés par l'IA : rien n'est envoyé sans votre validation.</p></div>`;
  for (const to of (await getNotify()).leadTo) {
    await sendContactMail({
      to,
      subject:
        `Prospects du matin : ${list.length} ${list.length > 1 ? "signaux" : "signal"} — ${top[0].org || top[0].title}`.slice(
          0,
          150,
        ),
      html,
    });
  }
}

/** Note ajoutée à l'organisation : le signal, l'action conseillée et le mail préparé. */
export function signalNote(s: ProspectSignal): string {
  return [
    `Signal du ${new Date(s.foundAt).toLocaleDateString("fr-FR")} (${SOURCE_LABEL[s.source]}, score ${s.score}) : ${s.title}`,
    s.reason && `Pourquoi : ${s.reason}`,
    s.action && `À faire : ${s.action}`,
    s.deadline && `Date limite : ${s.deadline}`,
    `Source : ${s.url}`,
    s.emailBody && `Mail préparé — ${s.emailSubject}\n${s.emailBody}`,
  ]
    .filter(Boolean)
    .join("\n");
}
