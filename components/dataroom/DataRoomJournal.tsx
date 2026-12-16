"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Activity, Download, Eye, LogIn, RefreshCw } from "lucide-react";
import { authFetch } from "@/lib/rapport";
import { contactFullName, useContacts } from "@/lib/contacts";

// Journal d'activité d'une Data Room (admins) : ce que chaque invité a ouvert, consulté (et combien de temps)
// et téléchargé. Trois vues : par investisseur, par document, chronologie complète.

type EventType = "open" | "view" | "download" | "download_all";
interface Ev {
  id: string;
  shareId: string;
  email: string;
  type: EventType;
  fileId?: string;
  fileName?: string;
  path?: string;
  count?: number;
  /** « Tout télécharger » : documents compris. */
  files?: string[];
  at: string;
  seconds?: number;
  ip?: string;
  device?: string;
  /** Ouverture d'avant le journal (9 décembre 2026) : seule la date est connue. */
  legacy?: boolean;
}
interface ShareInfo {
  id: string;
  email: string;
  createdAt: string;
  expiresAt: string;
  revoked: boolean;
  /** Ouvertures d'avant le journal dont la date n'a pas été gardée. */
  undatedOpens?: number;
}

const dt = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
/** 75 → « 1 min 15 s ». */
export function duration(sec: number): string {
  if (!sec) return "—";
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h) return `${h} h ${String(m).padStart(2, "0")}`;
  if (m) return s ? `${m} min ${s} s` : `${m} min`;
  return `${s} s`;
}
const docLabel = (e: Ev) => (e.path ? `${e.path}/${e.fileName}` : (e.fileName ?? ""));
/**
 * Ouverture probablement automatique : la messagerie du destinataire (antivirus, « liens sûrs » Microsoft…) ouvre le lien
 * pour le vérifier. Signes : visite mesurée de moins de 5 s ; ou, quand la durée n'a pas été mesurée, deux ouvertures à
 * moins d'une minute depuis des adresses IP différentes, sans rien consulté ni téléchargé dans la demi-heure.
 */
export function likelyAutomatic(e: Ev, all: Ev[]): boolean {
  if (e.type !== "open" || e.legacy) return false;
  const t = Date.parse(e.at);
  const mine = all.filter((x) => x.shareId === e.shareId && x.id !== e.id);
  const actedAfter = mine.some((x) => x.type !== "open" && Date.parse(x.at) >= t && Date.parse(x.at) - t < 30 * 60_000);
  if (actedAfter) return false;
  if (e.seconds !== undefined) return e.seconds < 5; // durée mesurée : au-delà de 5 s, c'est une vraie personne
  return mine.some((x) => x.type === "open" && !x.legacy && Math.abs(Date.parse(x.at) - t) < 60_000 && !!x.ip && !!e.ip && x.ip !== e.ip);
}
/**
 * Temps passé par une personne : durée de ses vraies visites (mesurée depuis le 14 déc. 2026, que la personne ouvre
 * un document ou pas) ; pour les visites plus anciennes, seul le temps passé sur les documents ouverts était mesuré.
 * La durée d'une visite inclut déjà la lecture de ses documents : on garde la plus grande des deux mesures.
 */
export function timeSpent(mine: Ev[], all: Ev[]): number {
  const visit = mine.filter((e) => e.type === "open" && !likelyAutomatic(e, all)).reduce((t, e) => t + (e.seconds ?? 0), 0);
  const reading = mine.filter((e) => e.type === "view").reduce((t, e) => t + (e.seconds ?? 0), 0);
  return Math.max(visit, reading);
}

function actionText(e: Ev, all: Ev[] = []): string {
  if (e.type === "open") {
    if (e.legacy) return "A ouvert la Data Room (avant le journal : documents consultés non enregistrés)";
    if (likelyAutomatic(e, all)) return "Lien ouvert automatiquement (sans doute la vérification de sécurité de sa messagerie, pas une vraie visite)";
    return `A ouvert la Data Room${e.seconds ? ` · visite de ${duration(e.seconds)}` : ""}`;
  }
  if (e.type === "download_all") return `A tout téléchargé (${e.count ?? 0} document${(e.count ?? 0) > 1 ? "s" : ""})`;
  if (e.type === "download") return `A téléchargé « ${docLabel(e)} »`;
  return `A consulté « ${docLabel(e)} »${e.seconds ? ` pendant ${duration(e.seconds)}` : ""}`;
}
const TYPE_LABEL: Record<EventType, string> = { open: "Ouvertures", view: "Consultations", download: "Téléchargements", download_all: "Tout télécharger" };

export function DataRoomJournal({ folder, totalFiles, refreshKey }: { folder: { id: string; name: string }; totalFiles: number; refreshKey: number }) {
  const [events, setEvents] = useState<Ev[] | null>(null);
  const [shares, setShares] = useState<ShareInfo[]>([]);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"people" | "docs" | "log">("people");
  const [who, setWho] = useState("");
  const [kind, setKind] = useState<"" | EventType>("");
  const [limit, setLimit] = useState(200);
  const { contacts } = useContacts();

  const nameOf = useMemo(() => {
    const map = new Map(contacts.filter((c) => c.email).map((c) => [c.email.toLowerCase(), { name: contactFullName(c), company: c.company }]));
    return (email: string) => map.get(email.toLowerCase());
  }, [contacts]);

  const load = useCallback(async () => {
    setError("");
    try {
      const r = await authFetch(`/api/dataroom/folders/${encodeURIComponent(folder.id)}/activity`, { cache: "no-store" });
      const j = (await r.json()) as { events?: Ev[]; shares?: ShareInfo[]; error?: string };
      if (!r.ok || !j.events) throw new Error(j.error ?? `Erreur ${r.status}`);
      setEvents(j.events);
      setShares(j.shares ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [folder.id]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  // Par investisseur (une ligne par adresse e-mail, tous ses liens confondus).
  const people = useMemo(() => {
    const m = new Map<
      string,
      { email: string; opens: number; viewed: Set<string>; views: number; downloads: number; downloadAll: number; seconds: number; last: string; devices: Set<string>; ips: Set<string> }
    >();
    for (const s of shares) {
      const k = s.email.toLowerCase();
      if (!m.has(k)) m.set(k, { email: s.email, opens: 0, viewed: new Set(), views: 0, downloads: 0, downloadAll: 0, seconds: 0, last: "", devices: new Set(), ips: new Set() });
      m.get(k)!.opens += s.undatedOpens ?? 0;
    }
    for (const e of events ?? []) {
      const k = e.email.toLowerCase();
      const p = m.get(k) ?? { email: e.email, opens: 0, viewed: new Set<string>(), views: 0, downloads: 0, downloadAll: 0, seconds: 0, last: "", devices: new Set<string>(), ips: new Set<string>() };
      if (e.type === "open" && !likelyAutomatic(e, events ?? [])) p.opens++;
      if (e.type === "view") {
        p.views++;
        if (e.fileId) p.viewed.add(e.fileId);
        p.seconds += e.seconds ?? 0;
      }
      if (e.type === "download") p.downloads++;
      if (e.type === "download_all") p.downloadAll++;
      if (e.at > p.last) p.last = e.at;
      if (e.device) p.devices.add(e.device);
      if (e.ip) p.ips.add(e.ip);
      m.set(k, p);
    }
    for (const p of m.values()) {
      const k = p.email.toLowerCase();
      p.seconds = timeSpent((events ?? []).filter((e) => e.email.toLowerCase() === k), events ?? []);
    }
    return [...m.values()].sort((a, b) => (b.last || "").localeCompare(a.last || ""));
  }, [events, shares]);

  // Par document.
  const docs = useMemo(() => {
    const m = new Map<string, { name: string; views: number; readers: Set<string>; downloads: number; seconds: number; last: string }>();
    for (const e of events ?? []) {
      if (!e.fileId || (e.type !== "view" && e.type !== "download")) continue;
      const d = m.get(e.fileId) ?? { name: docLabel(e), views: 0, readers: new Set<string>(), downloads: 0, seconds: 0, last: "" };
      if (e.type === "view") {
        d.views++;
        d.readers.add(e.email.toLowerCase());
        d.seconds += e.seconds ?? 0;
      } else d.downloads++;
      if (e.at > d.last) d.last = e.at;
      m.set(e.fileId, d);
    }
    return [...m.values()].sort((a, b) => b.views - a.views || b.downloads - a.downloads);
  }, [events]);

  const log = useMemo(() => (events ?? []).filter((e) => (!who || e.email.toLowerCase() === who) && (!kind || e.type === kind)), [events, who, kind]);


  const tabBtn = (k: typeof tab, label: string) => (
    <button
      key={k}
      type="button"
      role="tab"
      aria-selected={tab === k}
      onClick={() => setTab(k)}
      className={"rounded-lg px-3 py-1.5 text-xs font-semibold " + (tab === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
    >
      {label}
    </button>
  );
  const th = "px-3 py-2 font-semibold";
  const td = "px-3 py-2";

  return (
    <section className="border-border bg-card mt-6 rounded-2xl border shadow-(--shadow-card)" aria-label="Journal d'activité des invités">
      <div className="border-border flex flex-wrap items-center justify-between gap-3 border-b p-4">
        <div>
          <h2 className="text-foreground flex items-center gap-2 text-base font-bold">
            <Activity className="h-4 w-4 text-gray-400" aria-hidden="true" />
            Journal d&apos;activité des invités
          </h2>
          <p className="text-muted-foreground text-xs">
            Qui a ouvert la Data Room, quels documents ont été consultés (et combien de temps), et ce qui a été téléchargé.
            {(events?.some((e) => e.legacy) || shares.some((x) => x.undatedOpens)) && " Avant le 9 décembre 2026, seules les ouvertures étaient notées."}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => void load()} className="border-border text-foreground hover:bg-muted inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Actualiser
          </button>
        </div>
      </div>

      {error && <p className="px-4 py-3 text-sm text-red-700">{error}</p>}
      {!events && !error && <p className="text-muted-foreground px-4 py-6 text-sm">Chargement du journal…</p>}

      {events && (
        <>
          <div className="border-border flex gap-2 border-b px-4 py-2" role="tablist">
            {tabBtn("people", `Par investisseur (${people.length})`)}
            {tabBtn("docs", `Par document (${docs.length})`)}
            {tabBtn("log", `Chronologie (${events.length})`)}
          </div>

          {tab === "people" &&
            (people.length === 0 ? (
              <p className="text-muted-foreground px-4 py-6 text-center text-sm">Aucun invité pour cette Data Room.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead className="bg-muted text-muted-foreground text-left text-xs">
                    <tr>
                      <th className={th}>Investisseur</th>
                      <th className={th + " text-right"}>Ouvertures</th>
                      <th className={th + " text-right"}>Documents consultés</th>
                      <th className={th + " text-right"}>Téléchargements</th>
                      <th className={th + " text-right"} title="Durée des visites (mesurée depuis le 14 déc. 2026). Avant cette date, seul le temps passé sur les documents ouverts était mesuré.">Temps passé</th>
                      <th className={th}>Dernière activité</th>
                    </tr>
                  </thead>
                  <tbody className="divide-border divide-y">
                    {people.map((p) => {
                      const n = nameOf(p.email);
                      return (
                        <tr
                          key={p.email}
                          className="hover:bg-muted/50 cursor-pointer"
                          onClick={() => {
                            setWho(p.email.toLowerCase());
                            setKind("");
                            setTab("log");
                          }}
                          title="Voir son journal détaillé"
                        >
                          <td className={td}>
                            <p className="text-foreground font-semibold">{n?.name || p.email}</p>
                            <p className="text-muted-foreground text-xs">
                              {n ? p.email : ""}
                              {n?.company ? ` · ${n.company}` : ""}
                              {p.devices.size > 1 || p.ips.size > 2 ? (
                                <span className="ml-1 font-semibold text-amber-700" title={`Appareils : ${[...p.devices].join(", ")} · ${p.ips.size} adresses IP`}>
                                  · {p.devices.size} appareils, {p.ips.size} adresses IP
                                </span>
                              ) : null}
                            </p>
                          </td>
                          <td className={td + " text-right tabular-nums"}>{p.opens}</td>
                          <td className={td + " text-right tabular-nums"}>
                            {p.viewed.size}
                            {totalFiles ? <span className="text-muted-foreground"> / {totalFiles}</span> : null}
                          </td>
                          <td className={td + " text-right tabular-nums"}>
                            {p.downloads}
                            {p.downloadAll ? <span className="text-muted-foreground"> + tout ×{p.downloadAll}</span> : null}
                          </td>
                          <td className={td + " text-right tabular-nums"}>{duration(p.seconds)}</td>
                          <td className={td + " text-muted-foreground text-xs"}>{p.last ? dt(p.last) : "Jamais ouvert"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ))}

          {tab === "docs" &&
            (docs.length === 0 ? (
              <p className="text-muted-foreground px-4 py-6 text-center text-sm">Aucun document consulté pour l&apos;instant.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead className="bg-muted text-muted-foreground text-left text-xs">
                    <tr>
                      <th className={th}>Document</th>
                      <th className={th + " text-right"}>Consultations</th>
                      <th className={th + " text-right"}>Lecteurs</th>
                      <th className={th + " text-right"}>Téléchargements</th>
                      <th className={th + " text-right"}>Temps total</th>
                      <th className={th}>Dernière fois</th>
                    </tr>
                  </thead>
                  <tbody className="divide-border divide-y">
                    {docs.map((d) => (
                      <tr key={d.name}>
                        <td className={td + " text-foreground font-medium"}>{d.name}</td>
                        <td className={td + " text-right tabular-nums"}>{d.views}</td>
                        <td className={td + " text-right tabular-nums"}>{d.readers.size}</td>
                        <td className={td + " text-right tabular-nums"}>{d.downloads}</td>
                        <td className={td + " text-right tabular-nums"}>{duration(d.seconds)}</td>
                        <td className={td + " text-muted-foreground text-xs"}>{dt(d.last)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}

          {tab === "log" && (
            <>
              <div className="border-border flex flex-wrap gap-2 border-b px-4 py-2">
                <select value={who} onChange={(e) => setWho(e.target.value)} className="border-border bg-card rounded-lg border px-2 py-1 text-xs" aria-label="Investisseur">
                  <option value="">Tous les investisseurs</option>
                  {people.map((p) => (
                    <option key={p.email} value={p.email.toLowerCase()}>
                      {nameOf(p.email)?.name ? `${nameOf(p.email)!.name} (${p.email})` : p.email}
                    </option>
                  ))}
                </select>
                <select value={kind} onChange={(e) => setKind(e.target.value as "" | EventType)} className="border-border bg-card rounded-lg border px-2 py-1 text-xs" aria-label="Action">
                  <option value="">Toutes les actions</option>
                  {(Object.keys(TYPE_LABEL) as EventType[]).map((k) => (
                    <option key={k} value={k}>
                      {TYPE_LABEL[k]}
                    </option>
                  ))}
                </select>
              </div>
              {log.length === 0 ? (
                <p className="text-muted-foreground px-4 py-6 text-center text-sm">Aucune activité pour ce filtre.</p>
              ) : (
                <ol className="divide-border divide-y">
                  {log.slice(0, limit).map((e) => {
                    const Icon = e.type === "open" ? LogIn : e.type === "view" ? Eye : Download;
                    return (
                      <li key={e.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                        <Icon className={"mt-0.5 h-4 w-4 shrink-0 " + (e.type === "view" ? "text-blue-600" : e.type === "open" ? "text-gray-400" : "text-emerald-600")} aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <p className={likelyAutomatic(e, events ?? []) ? "text-muted-foreground" : "text-foreground"}>
                            <span className="font-semibold">{nameOf(e.email)?.name || e.email}</span> · {actionText(e, events ?? [])}
                          </p>
                          <ZipList e={e} />
                          <p className="text-muted-foreground text-xs">
                            {dt(e.at)}
                            {e.device ? ` · ${e.device}` : ""}
                            {e.ip ? ` · IP ${e.ip}` : ""}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
              {log.length > limit && (
                <div className="border-border border-t p-3 text-center">
                  <button type="button" onClick={() => setLimit((l) => l + 200)} className="text-primary text-xs font-semibold hover:underline">
                    Voir plus ({log.length - limit} restants)
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}

/** Fenêtre par-dessus la page (Échap ou clic à côté pour fermer). */
/** « Tout télécharger » : la liste des documents compris, dépliable. */
function ZipList({ e }: { e: Ev }) {
  if (e.type !== "download_all" || !e.files?.length) return null;
  return (
    <details className="mt-0.5 text-xs">
      <summary className="text-primary cursor-pointer font-semibold">Voir les {e.files.length} documents</summary>
      <ul className="text-muted-foreground mt-1 max-h-48 list-disc space-y-0.5 overflow-y-auto pl-5">
        {e.files.map((f) => (
          <li key={f}>{f}</li>
        ))}
      </ul>
    </details>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  // Rendue à la racine de la page : au-dessus de l'en-tête du CRM, quel que soit l'endroit d'où elle s'ouvre.
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-start justify-center overflow-y-auto bg-black/40 p-4 sm:p-8" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="bg-card w-full max-w-4xl rounded-2xl shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="border-border flex items-center justify-between gap-3 border-b px-5 py-3">
          <h2 className="text-foreground text-base font-bold">{title}</h2>
          <button type="button" onClick={onClose} className="text-muted-foreground hover:bg-muted rounded-lg px-2 py-1 text-sm font-semibold" title="Fermer (Échap)">
            Fermer
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

/** Le journal complet d'une Data Room, ouvert en grand (bouton « Activité des invités »). */
export function DataRoomJournalModal({ folder, totalFiles, onClose }: { folder: { id: string; name: string }; totalFiles: number; onClose: () => void }) {
  return (
    <Modal title={`Activité des invités · ${folder.name}`} onClose={onClose}>
      <div className="p-3">
        <DataRoomJournal folder={folder} totalFiles={totalFiles} refreshKey={0} />
      </div>
    </Modal>
  );
}

const dayLabel = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const hourLabel = (iso: string) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });

/** Tout ce qu'un invité a fait dans la Data Room : quel jour, à quelle heure, quel document, combien de temps. */
export function GuestActivityModal({
  folder,
  email,
  name,
  totalFiles,
  onClose,
}: {
  folder: { id: string; name: string };
  email: string;
  name?: string;
  totalFiles: number;
  onClose: () => void;
}) {
  const [events, setEvents] = useState<Ev[] | null>(null);
  const [undated, setUndated] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    void (async () => {
      try {
        const r = await authFetch(`/api/dataroom/folders/${encodeURIComponent(folder.id)}/activity`, { cache: "no-store" });
        const j = (await r.json()) as { events?: Ev[]; shares?: ShareInfo[]; error?: string };
        if (!r.ok || !j.events) throw new Error(j.error ?? `Erreur ${r.status}`);
        setEvents(j.events.filter((e) => e.email.toLowerCase() === email.toLowerCase()));
        setUndated((j.shares ?? []).filter((x) => x.email.toLowerCase() === email.toLowerCase()).reduce((t, x) => t + (x.undatedOpens ?? 0), 0));
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [folder.id, email]);

  const s = useMemo(() => {
    const list = events ?? [];
    const views = list.filter((e) => e.type === "view");
    return {
      opens: list.filter((e) => e.type === "open" && !likelyAutomatic(e, list)).length + undated,
      docs: new Set(views.map((e) => e.fileId)).size,
      downloads: list.filter((e) => e.type === "download").length,
      downloadAll: list.filter((e) => e.type === "download_all").length,
      seconds: timeSpent(list, list),
      first: list.length ? list[list.length - 1].at : "",
      last: list.length ? list[0].at : "",
      devices: [...new Set(list.map((e) => e.device).filter(Boolean))] as string[],
      ips: new Set(list.map((e) => e.ip).filter(Boolean)).size,
      // Documents du plus regardé au moins regardé.
      top: [...views.reduce((m, e) => m.set(docLabel(e), (m.get(docLabel(e)) ?? 0) + (e.seconds ?? 0)), new Map<string, number>())].sort((a, b) => b[1] - a[1]),
    };
  }, [events, undated]);

  // Chronologie regroupée par jour, du plus récent au plus ancien.
  const days = useMemo(() => {
    const m = new Map<string, Ev[]>();
    for (const e of events ?? []) {
      const k = e.at.slice(0, 10);
      m.set(k, [...(m.get(k) ?? []), e]);
    }
    return [...m.entries()];
  }, [events]);


  const tile = "border-border rounded-xl border p-3";
  return (
    <Modal title={`Activité de ${name || email}`} onClose={onClose}>
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground text-sm">
            {email} · Data Room « {folder.name} »
          </p>
        </div>
        {error && <p className="text-sm text-red-700">{error}</p>}
        {!events && !error && <p className="text-muted-foreground text-sm">Chargement…</p>}
        {events && events.length === 0 && !undated && (
          <p className="text-muted-foreground rounded-xl border border-dashed p-6 text-center text-sm">
            Aucune activité : il n&apos;a pas encore ouvert la Data Room.
          </p>
        )}
        {(events?.some((e) => e.legacy) || undated > 0) && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            Avant le 9 décembre 2026, la Data Room ne notait que les ouvertures, pas les documents consultés ni les téléchargements.
            {undated > 0 ? ` ${undated} ouverture${undated > 1 ? "s" : ""} de cette période n'${undated > 1 ? "ont" : "a"} pas de date enregistrée.` : ""}
          </p>
        )}
        {events && (events.length > 0 || undated > 0) && (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <div className={tile}>
                <p className="text-muted-foreground text-xs">Ouvertures</p>
                <p className="text-foreground text-xl font-bold tabular-nums">{s.opens}</p>
              </div>
              <div className={tile}>
                <p className="text-muted-foreground text-xs">Documents consultés</p>
                <p className="text-foreground text-xl font-bold tabular-nums">
                  {s.docs}
                  {totalFiles ? <span className="text-muted-foreground text-sm font-normal"> / {totalFiles}</span> : null}
                </p>
              </div>
              <div className={tile}>
                <p className="text-muted-foreground text-xs">Téléchargements</p>
                <p className="text-foreground text-xl font-bold tabular-nums">
                  {s.downloads}
                  {s.downloadAll ? <span className="text-muted-foreground text-sm font-normal"> + tout ×{s.downloadAll}</span> : null}
                </p>
              </div>
              <div className={tile}>
                <p className="text-muted-foreground text-xs">Temps passé</p>
                <p className="text-foreground text-xl font-bold tabular-nums">{duration(s.seconds)}</p>
              </div>
              <div className={tile}>
                <p className="text-muted-foreground text-xs">Première / dernière visite</p>
                <p className="text-foreground text-xs font-semibold">
                  {dt(s.first)}
                  <br />
                  {dt(s.last)}
                </p>
              </div>
            </div>
            {(s.devices.length > 1 || s.ips > 2) && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Plusieurs appareils ({s.devices.join(", ")}) et {s.ips} adresses IP : le lien a peut-être été transmis à quelqu&apos;un d&apos;autre.
              </p>
            )}
            {s.top.length > 0 && (
              <div>
                <h3 className="text-foreground mb-1.5 text-sm font-bold">Documents les plus regardés</h3>
                <ul className="space-y-1 text-sm">
                  {s.top.slice(0, 5).map(([doc, sec]) => (
                    <li key={doc} className="flex justify-between gap-3">
                      <span className="text-foreground truncate">{doc}</span>
                      <span className="text-muted-foreground shrink-0 tabular-nums">{duration(sec)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div>
              <h3 className="text-foreground mb-1.5 text-sm font-bold">Tout ce qu&apos;il a fait, jour par jour</h3>
              <div className="space-y-3">
                {days.map(([day, list]) => (
                  <section key={day} className="border-border overflow-hidden rounded-xl border">
                    <p className="bg-muted text-foreground px-3 py-1.5 text-xs font-semibold first-letter:uppercase">{dayLabel(list[0].at)}</p>
                    <ol className="divide-border divide-y">
                      {list.map((e) => {
                        const Icon = e.type === "open" ? LogIn : e.type === "view" ? Eye : Download;
                        return (
                          <li key={e.id} className="flex items-start gap-3 px-3 py-2 text-sm">
                            <span className="text-muted-foreground w-12 shrink-0 tabular-nums">{hourLabel(e.at)}</span>
                            <Icon className={"mt-0.5 h-4 w-4 shrink-0 " + (e.type === "view" ? "text-blue-600" : e.type === "open" ? "text-gray-400" : "text-emerald-600")} aria-hidden="true" />
                            <div className="min-w-0 flex-1">
                              <p className={likelyAutomatic(e, events ?? []) ? "text-muted-foreground" : "text-foreground"}>{actionText(e, events ?? [])}</p>
                              <ZipList e={e} />
                              {(e.device || e.ip) && (
                                <p className="text-muted-foreground text-xs">
                                  {e.device}
                                  {e.ip ? ` · IP ${e.ip}` : ""}
                                </p>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
