// Qui reçoit les emails internes du CRM (Paramètres → Notifications par email). Réglé par les admins.
import { store } from "./store";

export const SETTINGS_COL = "crmSettings";
const DOC = "notifications";
/** Laurent reçoit aussi les nouveaux contacts, en plus des adresses déjà configurées sur Vercel. */
const LAURENT = "laurent.mollinari@nexstun.com";

export interface NotifySettings {
  /** Nouveau contact reçu depuis le site. */
  leadTo: string[];
  /** Rapport d'activité quotidien de l'équipe. */
  dailyTo: string[];
}

const list = (v: string | undefined) => (v ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
const uniq = (a: string[]) => [...new Set(a)];
const isEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

export function defaultNotify(): NotifySettings {
  const daily = list(process.env.DAILY_REPORT_TO);
  const base = daily.length ? daily : ["gerardraphael01@gmail.com"];
  const lead = list(process.env.LEAD_NOTIFY_TO);
  return { leadTo: uniq([...(lead.length ? lead : base), LAURENT]), dailyTo: base };
}

export async function getNotify(): Promise<NotifySettings & { saved: boolean }> {
  const d = defaultNotify();
  try {
    const s = await (await store()).get(SETTINGS_COL, DOC);
    if (s) {
      const pick = (v: unknown, fb: string[]) => (Array.isArray(v) ? uniq(v.filter((e): e is string => typeof e === "string" && isEmail(e)).map((e) => e.toLowerCase())) : fb);
      return { leadTo: pick(s.leadTo, d.leadTo), dailyTo: pick(s.dailyTo, d.dailyTo), saved: true };
    }
  } catch {
    /* réglage illisible : valeurs par défaut */
  }
  return { ...d, saved: false };
}

export async function saveNotify(v: { leadTo?: unknown; dailyTo?: unknown }): Promise<NotifySettings> {
  const clean = (x: unknown) => (Array.isArray(x) ? uniq(x.filter((e): e is string => typeof e === "string").map((e) => e.trim().toLowerCase()).filter(isEmail)).slice(0, 20) : []);
  const rec = { leadTo: clean(v.leadTo), dailyTo: clean(v.dailyTo) };
  await (await store()).set(SETTINGS_COL, DOC, rec);
  return rec;
}
