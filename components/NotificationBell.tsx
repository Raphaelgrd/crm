"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CalendarClock, FolderLock, Hand, ListTodo, PhoneCall, TimerReset } from "lucide-react";
import { authFetch, useCrmUser } from "@/lib/rapport";
import { contactFullName, todayKey, useContacts } from "@/lib/contacts";
import { useTodos } from "@/lib/todos";
import { useAgenda } from "@/lib/agenda";
import { useLoans } from "@/lib/loans";

// La cloche de l'en-tête : ce qui demande une action aujourd'hui (relances, tâches, rendez-vous, gants à récupérer)
// et, pour les admins, ce que les invités ont fait dans les Data Rooms. Les notifications déjà vues ne comptent plus.

type Kind = "relance" | "tache" | "rdv" | "pret" | "dataroom" | "expiring";
interface Notif {
  id: string;
  kind: Kind;
  title: string;
  detail: string;
  href: string;
  /** En retard : affichée en rouge. */
  late?: boolean;
  at?: string;
}

const ICON: Record<Kind, React.ComponentType<React.SVGProps<SVGSVGElement>>> = {
  relance: PhoneCall,
  tache: ListTodo,
  rdv: CalendarClock,
  pret: Hand,
  dataroom: FolderLock,
  expiring: TimerReset,
};

const frDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 60) return `il y a ${Math.max(1, m)} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `il y a ${h} h`;
  const d = Math.round(h / 24);
  return `il y a ${d} jour${d > 1 ? "s" : ""}`;
};

export function NotificationBell() {
  const router = useRouter();
  const { user, isAdmin } = useCrmUser();
  const { contacts } = useContacts();
  const { todos } = useTodos();
  const { events } = useAgenda();
  const { loans } = useLoans();
  const [open, setOpen] = useState(false);
  const [server, setServer] = useState<Notif[]>([]);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const ref = useRef<HTMLDivElement>(null);
  const seenKey = `nf-notifs-vues-${user?.uid ?? ""}`;

  useEffect(() => {
    if (!user) return;
    try {
      setSeen(new Set(JSON.parse(localStorage.getItem(seenKey) ?? "[]") as string[]));
    } catch {
      setSeen(new Set());
    }
  }, [user, seenKey]);

  const loadServer = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const r = await authFetch("/api/notifications", { cache: "no-store" });
      const j = (await r.json()) as { items?: { id: string; kind: "dataroom" | "expiring"; at: string; title: string; detail: string; room: string }[] };
      if (!r.ok || !j.items) return;
      setServer(
        j.items.map((x) => ({
          id: x.id,
          kind: x.kind,
          title: x.title,
          detail: x.kind === "dataroom" ? `${x.detail} · ${ago(x.at)}` : x.detail,
          href: `/data-room?dossier=${encodeURIComponent(x.room)}`,
          at: x.at,
        })),
      );
    } catch {
      // Hors ligne ou serveur indisponible : la cloche garde ce qu'elle a.
    }
  }, [isAdmin]);

  // Au chargement, puis toutes les 5 minutes et à chaque ouverture de la cloche.
  useEffect(() => {
    void loadServer();
    const t = setInterval(() => void loadServer(), 5 * 60_000);
    return () => clearInterval(t);
  }, [loadServer]);

  const local = useMemo<Notif[]>(() => {
    const today = todayKey();
    const out: Notif[] = [];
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
      });
    }
    for (const t of todos) {
      if (t.ownerId !== user?.uid || t.status === "done" || !t.due || t.due > today) continue;
      out.push({ id: `tache|${t.id}|${t.due}`, kind: "tache", title: t.title, detail: t.due < today ? `Tâche en retard (prévue le ${frDate(t.due)})` : "Tâche pour aujourd'hui", href: "/taches", late: t.due < today });
    }
    for (const e of events) {
      if (e.type !== "rdv" || e.date !== today) continue;
      out.push({ id: `rdv|${e.id}|${e.date}|${e.startTime}`, kind: "rdv", title: e.title, detail: `Rendez-vous aujourd'hui${e.startTime ? ` à ${e.startTime}` : ""}${e.contactName ? ` · ${e.contactName}` : ""}`, href: "/agenda" });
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

  const all = useMemo(() => [...server.filter((x) => x.kind === "dataroom"), ...local, ...server.filter((x) => x.kind === "expiring")], [server, local]);
  const unseen = all.filter((n) => !seen.has(n.id)).length;

  const markAll = () => {
    const next = new Set([...seen, ...all.map((n) => n.id)]);
    setSeen(next);
    try {
      // On ne garde que les notifications encore d'actualité.
      localStorage.setItem(seenKey, JSON.stringify(all.map((n) => n.id).filter((id) => next.has(id))));
    } catch {}
  };

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => {
          const o = !open;
          setOpen(o);
          if (o) void loadServer();
        }}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={unseen ? `Notifications (${unseen} nouvelles)` : "Notifications"}
        title="Notifications"
        className="text-muted-foreground hover:bg-muted focus-visible:ring-primary relative cursor-pointer rounded-lg p-2 transition-colors duration-200 focus-visible:ring-2 focus-visible:outline-none"
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {unseen > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white tabular-nums">
            {unseen > 99 ? "99+" : unseen}
          </span>
        )}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="bg-card border-border absolute right-0 z-50 mt-2 flex max-h-[70vh] w-[min(380px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border shadow-xl"
        >
          <div className="border-border flex items-center justify-between gap-2 border-b px-4 py-3">
            <p className="text-foreground text-sm font-bold">Notifications</p>
            {unseen > 0 && (
              <button type="button" onClick={markAll} className="text-primary text-xs font-semibold hover:underline">
                Tout marquer comme lu
              </button>
            )}
          </div>
          <div className="overflow-y-auto">
            {all.length === 0 && <p className="text-muted-foreground px-4 py-8 text-center text-sm">Rien à signaler. Aucune relance, tâche ou rendez-vous pour aujourd&apos;hui.</p>}
            {all.map((n) => {
              const Icon = ICON[n.kind];
              const isNew = !seen.has(n.id);
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => {
                    const next = new Set([...seen, n.id]);
                    setSeen(next);
                    try {
                      localStorage.setItem(seenKey, JSON.stringify([...next].filter((id) => all.some((x) => x.id === id))));
                    } catch {}
                    setOpen(false);
                    router.push(n.href);
                  }}
                  className={`border-border hover:bg-muted/60 flex w-full items-start gap-3 border-b px-4 py-3 text-left last:border-0 ${isNew ? "bg-primary/[0.04]" : ""}`}
                >
                  <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${n.late ? "bg-rose-50 text-rose-600" : "bg-primary/10 text-primary"}`}>
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="text-foreground block truncate text-sm font-semibold">{n.title}</span>
                    <span className={`block text-xs ${n.late ? "text-rose-600" : "text-muted-foreground"}`}>{n.detail}</span>
                  </span>
                  {isNew && <span className="bg-primary mt-2 h-2 w-2 shrink-0 rounded-full" aria-label="Nouvelle" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
