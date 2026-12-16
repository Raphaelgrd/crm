"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarClock, FolderLock, ListTodo, PhoneCall, type LucideIcon } from "lucide-react";
import { useTodayItems, type TodayItem } from "@/lib/ui/useTodayItems";
import { useContacts } from "@/lib/contacts";
import ContactDetailModal from "@/components/contacts/ContactDetailModal";
import { TODAY_ICON } from "@/components/NotificationBell";

// Tableau de bord → « Aujourd'hui » : ce qu'il faut faire maintenant, en un coup d'œil.
// Relances (et gants à récupérer), rendez-vous du jour, mes tâches, et pour les admins l'activité Data Room.
// Une relance ouvre la fiche du contact sur place ; le reste mène à la bonne page.

const MAX = 5;

interface Col {
  key: string;
  title: string;
  icon: LucideIcon;
  items: TodayItem[];
  empty: string;
  more: string;
}

export function TodayPanel() {
  const router = useRouter();
  const { items, isAdmin } = useTodayItems();
  const { contacts, updateContact } = useContacts();
  const [contactId, setContactId] = useState<string | null>(null);
  const opened = contactId ? (contacts.find((c) => c.id === contactId) ?? null) : null;

  const cols: Col[] = [
    { key: "relances", title: "À relancer", icon: PhoneCall, items: items.filter((i) => i.kind === "relance" || i.kind === "pret"), empty: "Aucune relance due.", more: "/contacts" },
    {
      key: "rdv",
      title: "Rendez-vous",
      icon: CalendarClock,
      items: items.filter((i) => i.kind === "rdv").sort((a, b) => (a.at ?? "").localeCompare(b.at ?? "")),
      empty: "Aucun rendez-vous aujourd'hui.",
      more: "/agenda",
    },
    { key: "taches", title: "Mes tâches", icon: ListTodo, items: items.filter((i) => i.kind === "tache"), empty: "Aucune tâche pour aujourd'hui.", more: "/taches" },
    ...(isAdmin
      ? [{ key: "dr", title: "Data Room", icon: FolderLock, items: items.filter((i) => i.kind === "question" || i.kind === "dataroom" || i.kind === "expiring"), empty: "Aucune activité des invités cette semaine.", more: "/data-room" }]
      : []),
  ];
  const day = new Date().toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  const total = cols.reduce((n, c) => n + c.items.length, 0);

  const open = (i: TodayItem) => (i.contactId ? setContactId(i.contactId) : router.push(i.href));

  return (
    <section aria-labelledby="aujourdhui" className="border-border bg-card mb-4 rounded-2xl border p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="aujourdhui" className="text-foreground text-base font-bold">
          Aujourd&apos;hui <span className="text-muted-foreground font-normal first-letter:uppercase">· {day}</span>
        </h2>
        <p className="text-muted-foreground text-xs">{total ? `${total} élément${total > 1 ? "s" : ""} à traiter` : "Tout est à jour."}</p>
      </div>
      <div className={`grid gap-3 sm:grid-cols-2 ${cols.length === 4 ? "xl:grid-cols-4" : "xl:grid-cols-3"}`}>
        {cols.map((c) => (
          <div key={c.key} className="border-border bg-muted/20 flex min-w-0 flex-col rounded-xl border">
            <div className="border-border flex items-center gap-2 border-b px-3 py-2">
              <c.icon className="text-primary h-4 w-4" aria-hidden="true" />
              <p className="text-foreground text-sm font-semibold">{c.title}</p>
              {c.items.length > 0 && (
                <span className={`ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums ${c.items.some((i) => i.late) ? "bg-rose-500" : "bg-primary"}`}>
                  {c.items.length}
                </span>
              )}
            </div>
            {c.items.length === 0 ? (
              <p className="text-muted-foreground px-3 py-4 text-xs">{c.empty}</p>
            ) : (
              <ul className="flex-1">
                {c.items.slice(0, MAX).map((i) => {
                  const Icon = TODAY_ICON[i.kind];
                  return (
                    <li key={i.id}>
                      <button type="button" onClick={() => open(i)} className="hover:bg-muted/60 flex w-full items-start gap-2 px-3 py-2 text-left">
                        <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${i.late ? "text-rose-600" : "text-muted-foreground"}`} aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="text-foreground block truncate text-sm font-medium">{i.kind === "rdv" && i.at ? `${i.at} · ${i.title}` : i.title}</span>
                          <span className={`block truncate text-xs ${i.late ? "text-rose-600" : "text-muted-foreground"}`}>{i.detail}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {c.items.length > MAX && (
              <Link href={c.more} className="text-primary border-border border-t px-3 py-2 text-xs font-semibold hover:underline">
                + {c.items.length - MAX} autre{c.items.length - MAX > 1 ? "s" : ""}
              </Link>
            )}
          </div>
        ))}
      </div>
      <ContactDetailModal
        contact={opened}
        onClose={() => setContactId(null)}
        onEdit={(c) => router.push(`/contacts?q=${encodeURIComponent(`${c.firstName} ${c.lastName}`.trim() || c.email)}`)}
        onSendEmail={(c) => router.push(`/contacts?q=${encodeURIComponent(`${c.firstName} ${c.lastName}`.trim() || c.email)}`)}
        onSetFollowUp={async (c, date) => {
          await updateContact(c.id, { nextFollowUpAt: date ?? "" });
        }}
        onUpdateCategory={async (category) => {
          if (opened) await updateContact(opened.id, { category });
        }}
      />
    </section>
  );
}
