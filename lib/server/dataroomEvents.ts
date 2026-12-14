// Journal d'activité des invités de la Data Room : ouvertures de l'espace, documents consultés (et temps passé),
// téléchargements. Collection dataroom_events, lue et écrite uniquement par le serveur.
import { NextRequest } from "next/server";
import { store } from "./store";

export type DataRoomEventType = "open" | "view" | "download" | "download_all";

export interface DataRoomEvent {
  id: string;
  shareId: string;
  folderId: string;
  email: string;
  type: DataRoomEventType;
  /** Document concerné (vue, téléchargement). */
  fileId?: string;
  fileName?: string;
  /** Sous-dossier du document dans la Data Room ("" = racine). */
  path?: string;
  /** « Tout télécharger » : nombre de documents. */
  count?: number;
  /** « Tout télécharger » : documents compris (chemin dans la Data Room). */
  files?: string[];
  at: string;
  /** Temps passé sur le document (vue) ou dans la Data Room (ouverture), en secondes. */
  seconds?: number;
  /** Adresse IP et navigateur : utiles pour repérer un lien transféré à quelqu'un d'autre. */
  ip?: string;
  device?: string;
}

const COL = "dataroom_events";
/** Garde-fou : nombre maximal d'événements enregistrés par invité. */
const MAX_PER_SHARE = 5000;
/** Une consultation de plus de 4 h est comptée 4 h (onglet resté ouvert). */
export const MAX_SECONDS = 4 * 3600;

const newId = () => `ev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

/** Navigateur et système, en clair et en court (« Chrome · Mac »). */
export function deviceOf(ua: string): string {
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Navigateur";
  const os = /iPhone|iPad/.test(ua) ? "iPhone/iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} · ${os}` : browser;
}

export function clientInfo(req: NextRequest) {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "";
  return { ip: ip.slice(0, 64), device: deviceOf(req.headers.get("user-agent") ?? "") };
}

export async function recordEvent(e: Omit<DataRoomEvent, "id" | "at">): Promise<DataRoomEvent | null> {
  const s = await store();
  const count = (await s.where(COL, "shareId", e.shareId)).length;
  if (count >= MAX_PER_SHARE) return null;
  const ev: DataRoomEvent = { ...e, id: newId(), at: new Date().toISOString() };
  const clean = Object.fromEntries(Object.entries(ev).filter(([, v]) => v !== undefined && v !== ""));
  await s.set(COL, ev.id, clean);
  return ev;
}

/** Temps passé sur un document ou durée de la visite : seulement pour ce même invité, et seulement à la hausse. */
export async function recordSeconds(shareId: string, eventId: string, seconds: number): Promise<boolean> {
  if (!/^ev_[a-z0-9_]{6,40}$/.test(eventId) || !Number.isFinite(seconds) || seconds < 0) return false;
  const s = await store();
  const ev = (await s.get(COL, eventId)) as unknown as DataRoomEvent | null;
  if (!ev || ev.shareId !== shareId || (ev.type !== "view" && ev.type !== "open")) return false;
  const sec = Math.min(Math.round(seconds), MAX_SECONDS);
  if (sec <= (ev.seconds ?? 0)) return true;
  await s.update(COL, eventId, { seconds: sec });
  return true;
}

/** Tous les événements d'une Data Room, du plus récent au plus ancien. */
export async function listEvents(folderId: string): Promise<DataRoomEvent[]> {
  const rows = (await (await store()).where(COL, "folderId", folderId)) as unknown as DataRoomEvent[];
  return rows.sort((a, b) => b.at.localeCompare(a.at));
}
