"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CalendarClock, FolderLock, Hand, ListTodo, MessageCircleQuestion, PhoneCall, TimerReset } from "lucide-react";
import { useTodayItems, type TodayKind } from "@/lib/ui/useTodayItems";

// La cloche de l'en-tête : ce qui demande une action aujourd'hui (calcul partagé avec le bloc « Aujourd'hui »
// du tableau de bord, voir lib/ui/useTodayItems.ts). Les notifications déjà vues ne comptent plus.

export const TODAY_ICON: Record<TodayKind, React.ComponentType<React.SVGProps<SVGSVGElement>>> = {
  relance: PhoneCall,
  tache: ListTodo,
  rdv: CalendarClock,
  pret: Hand,
  dataroom: FolderLock,
  expiring: TimerReset,
  question: MessageCircleQuestion,
};

export function NotificationBell() {
  const router = useRouter();
  const { items: all, reload: loadServer, uid } = useTodayItems();
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState<Set<string>>(new Set());
  const ref = useRef<HTMLDivElement>(null);
  const seenKey = `nf-notifs-vues-${uid}`;

  useEffect(() => {
    if (!uid) return;
    try {
      setSeen(new Set(JSON.parse(localStorage.getItem(seenKey) ?? "[]") as string[]));
    } catch {
      setSeen(new Set());
    }
  }, [uid, seenKey]);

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
              const Icon = TODAY_ICON[n.kind];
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
