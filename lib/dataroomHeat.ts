// Intérêt d'un invité pour la Data Room, d'après le journal : chaud / tiède / froid.
// Sert sur les cartes du pipeline et dans la fiche contact (calcul identique partout).

export interface RoomEngagement {
  folderId: string;
  folderName: string;
  /** Accès encore valable (lien non retiré, non expiré). */
  active: boolean;
  expiresAt: string;
  opens: number;
  docs: number;
  views: number;
  downloads: number;
  seconds: number;
  first: string;
  last: string;
}
export interface Engagement {
  email: string;
  opens: number;
  docs: number;
  downloads: number;
  seconds: number;
  last: string;
  rooms: RoomEngagement[];
}

export type Heat = "chaud" | "tiede" | "froid" | "jamais";
const DAY = 86_400_000;

/**
 * chaud : activité dans les 3 derniers jours avec un vrai intérêt (au moins 2 min de lecture, un téléchargement ou 2 visites) ;
 * tiède : une visite dans les 14 derniers jours ; froid : plus rien depuis 14 jours ; jamais : invité mais jamais venu.
 */
export function heatOf(e: Engagement, now = Date.now()): Heat {
  if (!e.last) return "jamais";
  const age = now - Date.parse(e.last);
  if (age <= 3 * DAY && (e.seconds >= 120 || e.downloads > 0 || e.opens >= 2)) return "chaud";
  if (age <= 14 * DAY) return "tiede";
  return "froid";
}

export const HEAT_LABEL: Record<Heat, { label: string; cls: string; dot: string; hint: string }> = {
  chaud: { label: "Chaud", cls: "bg-red-50 text-red-700 border-red-200", dot: "bg-red-500", hint: "Lecture ou téléchargement récent : bon moment pour relancer" },
  tiede: { label: "Tiède", cls: "bg-amber-50 text-amber-800 border-amber-200", dot: "bg-amber-500", hint: "Venu dans les 14 derniers jours" },
  froid: { label: "Froid", cls: "bg-sky-50 text-sky-800 border-sky-200", dot: "bg-sky-500", hint: "Plus de visite depuis 14 jours" },
  jamais: { label: "Jamais venu", cls: "bg-slate-50 text-slate-600 border-slate-200", dot: "bg-slate-400", hint: "Invité à la Data Room mais ne l'a jamais ouverte" },
};

export function durationText(sec: number): string {
  if (!sec) return "0 s";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h} h ${String(m).padStart(2, "0")}`;
  if (m) return s ? `${m} min ${s} s` : `${m} min`;
  return `${s} s`;
}
