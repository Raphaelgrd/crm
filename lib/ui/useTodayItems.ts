"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { authFetch, useCrmUser } from "@/lib/rapport";
import { contactFullName, todayKey, useContacts } from "@/lib/contacts";
import { useTodos } from "@/lib/todos";
import { useAgenda } from "@/lib/agenda";
import { useLoans } from "@/lib/loans";

// Ce qui demande une action aujourd'hui, partagé par la cloche de l'en-tête et le bloc « Aujourd'hui » du tableau de bord :
// relances dues ou en retard, mes tâches du jour / en retard, rendez-vous du jour, gants prêtés non rendus,
// et pour les admins l'activité des invités dans les Data Rooms (7 jours) et les accès qui expirent.

export type TodayKind = "relance" | "tache" | "rdv" | "pret" | "dataroom" | "expiring" | "question";
export interface TodayItem {
  id: string;
  kind: TodayKind;
  title: string;
  detail: string;
  href: string;
  /** En retard : affiché en rouge. */
  late?: boolean;
  /** Date ISO (activité Data Room) ou heure du rendez-vous (HH:MM). */
  at?: string;
  /** Contact concerné (relance), pour ouvrir sa fiche sur place. */
  contactId?: string;
}

const frDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
export const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 60) return `il y a ${Math.max(1, m)} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  return `il y a ${d} jour${d > 1 ? "s" : ""}`;
};

export function useTodayItems() {
  const { user, isAdmin } = useCrmUser();
  const { contacts } = useContacts();
  const { todos } = useTodos();
  const { events } = useAgenda();
  const { loans } = useLoans();
  const [server, setServer] = useState<TodayItem[]>([]);

  const reload = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const r = await authFetch("/api/notifications", { cache: "no-store" });
      const j = (await r.json()) as { items?: { id: string; kind: "dataroom" | "expiring" | "question"; at: string; title: string; detail: string; room: string }[] };
      if (!r.ok || !j.items) return;
      setServer(
        j.items.map((x) => ({
          id: x.id,
          kind: x.kind,
          title: x.title,
          detail: x.kind === "dataroom" ? `${x.detail} · ${ago(x.at)}` : x.detail,
          href: `/data-room?dossier=${encodeURIComponent(x.room)}${x.kind === "question" ? "#questions-invites" : ""}`,
          at: x.at,
        })),
      );
    } catch {
      // Hors ligne ou serveur indisponible : on garde ce qu'on a.
    }
  }, [isAdmin]);

  // Au chargement, puis toutes les 5 minutes.
  useEffect(() => {
    void reload();
    const t = setInterval(() => void reload(), 5 * 60_000);
    return () => clearInterval(t);
  }, [reload]);

  const local = useMemo<TodayItem[]>(() => {
    const today = todayKey();
    const out: TodayItem[] = [];
    for (const c of contacts) {
      const d = c.nextFollowUpAt;
      if (!d || d > today) continue;
      const name = contactFullName(c) || c.email || "Contact";
      out.push({
        id: `relance|${c.id}|${d}`,
        kind: "relance",
        title: `Relancer ${name}`,
        detail: `${c.company ? `${c.company} · ` : ""}${d < today ? `prévue le ${frDate(d)}` : "aujourd'hui"}`,
        href: `/contacts?q=${encodeURIComponent(contactFullName(c) || c.email)}`,
        late: d < today,
        contactId: c.id,
      });
    }
    for (const t of todos) {
      if (t.ownerId !== user?.uid || t.status === "done" || !t.due || t.due > today) continue;
      out.push({ id: `tache|${t.id}|${t.due}`, kind: "tache", title: t.title, detail: t.due < today ? `Tâche en retard (prévue le ${frDate(t.due)})` : "Tâche pour aujourd'hui", href: "/taches", late: t.due < today });
    }
    for (const e of events) {
      if (e.type !== "rdv" || e.date !== today) continue;
      out.push({
        id: `rdv|${e.id}|${e.date}|${e.startTime}`,
        kind: "rdv",
        title: e.title,
        detail: `Rendez-vous aujourd'hui${e.startTime ? ` à ${e.startTime}` : ""}${e.contactName ? ` · ${e.contactName}` : ""}`,
        href: "/agenda",
        at: e.startTime,
      });
    }
    for (const l of loans) {
      if (l.kind !== "loan" || l.status !== "out" || !l.dueAt || l.dueAt >= today) continue;
      out.push({
        id: `pret|${l.id}|${l.dueAt}`,
        kind: "pret",
        title: `Gants à récupérer : ${l.contactName || l.company}`,
        detail: `${l.qty} paire${l.qty > 1 ? "s" : ""} · retour prévu le ${frDate(l.dueAt)}`,
        href: "/prets",
        late: true,
      });
    }
    // Les retards d'abord.
    return out.sort((a, b) => Number(!!b.late) - Number(!!a.late));
  }, [contacts, todos, events, loans, user?.uid]);

  const items = useMemo(() => [...server.filter((x) => x.kind === "question"), ...server.filter((x) => x.kind === "dataroom"), ...local, ...server.filter((x) => x.kind === "expiring")], [server, local]);
  return { items, reload, isAdmin, uid: user?.uid ?? "" };
}
