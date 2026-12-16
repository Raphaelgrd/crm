"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { Building2, CalendarPlus, CornerDownLeft, ListPlus, ScanLine, Search, User, UserPlus } from "lucide-react";
import { usePathname } from "next/navigation";
import { requestNouveau, type NouveauKind } from "@/lib/ui/nouveau";
import { contactFullName, useContacts, type Contact } from "@/lib/contacts";
import { useOrganizations } from "@/lib/organizations";
import { useCrmUser } from "@/lib/rapport";
import { isOwnerEmail } from "@/lib/owners";
import ContactDetailModal from "@/components/contacts/ContactDetailModal";
import { NAV_GROUPS } from "@/components/Sidebar";
import { usePermissions } from "@/lib/ui/usePermissions";

// Recherche globale (⌘K / Ctrl+K ou la barre « Rechercher… » de l'en-tête) :
// pages du CRM, contacts (fiche ouverte sur place) et organisations, au clavier ou à la souris.

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

/** Tous les mots tapés se retrouvent dans le texte (dans n'importe quel ordre). */
const matches = (hay: string, q: string) => {
  const h = norm(hay);
  return norm(q)
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => h.includes(w));
};

type Item =
  | { kind: "action"; id: string; label: string; sub?: string; icon: React.ComponentType<React.SVGProps<SVGSVGElement>>; run: () => void }
  | { kind: "page"; id: string; label: string; href: string; icon: React.ComponentType<React.SVGProps<SVGSVGElement>> }
  | { kind: "contact"; id: string; label: string; sub: string; contact: Contact }
  | { kind: "org"; id: string; label: string; sub: string };

let openPalette: () => void = () => undefined;
/** Ouvre la recherche depuis n'importe quel bouton. */
export const showCommandPalette = () => openPalette();

export function CommandPalette() {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [contactId, setContactId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const { contacts, updateContact } = useContacts();
  const { organizations } = useOrganizations();
  const { loading, isAdmin, user } = useCrmUser();
  const { can, loading: permsLoading } = usePermissions();
  const owner = !loading && isOwnerEmail(user?.email);

  useEffect(() => {
    openPalette = () => {
      setQ("");
      setSel(0);
      setOpen(true);
    };
    const k = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => {
          if (!o) {
            setQ("");
            setSel(0);
          }
          return !o;
        });
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  const pages = useMemo(
    () =>
      [
        ...NAV_GROUPS.flatMap((g) => g.items).flatMap((i) =>
          i.href === "/investisseurs"
            ? [
                { ...i, label: "Pipeline levée de fonds (investisseurs)" },
                { ...i, href: "/closing", label: "Pipeline commercial (closing)" },
              ]
            : [i],
        ),
        { href: "/corbeille", label: "Corbeille" },
        { href: "/settings", label: "Paramètres" },
      ]
        .filter((i) => (permsLoading ? !("adminOnly" in i && i.adminOnly && !isAdmin) && !("ownerOnly" in i && i.ownerOnly && !owner) : can(i.href)))
        .map((i) => ({ kind: "page" as const, id: i.href, label: i.label, href: i.href, icon: "icon" in i ? i.icon : Search })),
    [isAdmin, owner, permsLoading, can],
  );

  // Actions rapides : la page s'ouvre directement sur la création (formulaire ou champ prêt).
  const go = (path: string, kind: NouveauKind, text = "") => {
    if (pathname === path) requestNouveau(kind, text);
    else router.push(`${path}?nouveau=${kind}${text ? `&texte=${encodeURIComponent(text)}` : ""}`);
  };
  const actions: Item[] = useMemo(
    () => [
      { kind: "action", id: "a-contact", label: "Nouveau contact", icon: UserPlus, run: () => go("/contacts", "contact") },
      { kind: "action", id: "a-tache", label: "Nouvelle tâche", icon: ListPlus, run: () => go("/taches", "tache") },
      { kind: "action", id: "a-rdv", label: "Nouveau rendez-vous", icon: CalendarPlus, run: () => go("/agenda", "rdv") },
      ...(owner ? [{ kind: "action" as const, id: "a-scan", label: "Scanner une carte de visite", icon: ScanLine, run: () => router.push("/scan") }] : []),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pathname, owner],
  );

  const items: Item[] = useMemo(() => {
    const t = q.trim();
    if (!t) return [...actions, ...pages.slice(0, 8)];
    const a = actions.filter((x) => matches(x.label, t));
    const p = pages.filter((x) => matches(x.label, t)).slice(0, 5);
    const c: Item[] = contacts
      .filter((x) => matches([contactFullName(x), x.company, x.email, x.phone, x.category].filter(Boolean).join(" "), t))
      .slice(0, 8)
      .map((x) => ({ kind: "contact", id: x.id, label: contactFullName(x) || x.email || "Sans nom", sub: [x.company, x.category, x.email].filter(Boolean).join(" · "), contact: x }));
    // Organisations enregistrées et sociétés des contacts.
    const names = new Map<string, string>();
    for (const o of organizations) names.set(norm(o.name), o.name);
    for (const x of contacts) if (x.company?.trim()) names.set(norm(x.company), names.get(norm(x.company)) ?? x.company.trim());
    const o: Item[] = [...names.values()]
      .filter((n) => matches(n, t))
      .slice(0, 5)
      .map((n) => {
        const count = contacts.filter((x) => norm(x.company ?? "") === norm(n)).length;
        return { kind: "org", id: n, label: n, sub: `${count} contact${count > 1 ? "s" : ""}` };
      });
    // Toujours possible : créer une tâche avec le texte tapé (« appeler Mutares vendredi »).
    const task: Item = { kind: "action", id: "a-tache-texte", label: `Créer la tâche « ${t} »`, sub: "Dans Mes tâches, prête à valider", icon: ListPlus, run: () => go("/taches", "tache", t) };
    return [...a, ...p, ...c, ...o, task];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, pages, contacts, organizations, actions]);

  useEffect(() => setSel(0), [q]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const choose = (it: Item | undefined) => {
    if (!it) return;
    setOpen(false);
    if (it.kind === "action") it.run();
    else if (it.kind === "page") router.push(it.href);
    else if (it.kind === "org") router.push(`/organisations?q=${encodeURIComponent(it.label)}`);
    else setContactId(it.id);
  };

  const opened = contactId ? (contacts.find((c) => c.id === contactId) ?? null) : null;
  const toContacts = (c: Contact) => {
    setContactId(null);
    router.push(`/contacts?q=${encodeURIComponent(contactFullName(c) || c.email)}`);
  };

  const groupTitle: Record<Item["kind"], string> = { action: "Actions", page: "Pages", contact: "Contacts", org: "Organisations" };

  return (
    <>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex items-start justify-center bg-black/40 p-4 pt-[12vh]" onMouseDown={() => setOpen(false)}>
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Recherche"
              className="bg-card border-border w-full max-w-xl overflow-hidden rounded-2xl border shadow-2xl"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="border-border flex items-center gap-3 border-b px-4">
                <Search className="text-muted-foreground h-5 w-5 shrink-0" aria-hidden="true" />
                <input
                  ref={inputRef}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setSel((s) => Math.min(items.length - 1, s + 1));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setSel((s) => Math.max(0, s - 1));
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      choose(items[sel]);
                    } else if (e.key === "Escape") setOpen(false);
                  }}
                  placeholder="Un contact, une société, une page…"
                  aria-label="Rechercher dans le CRM"
                  role="combobox"
                  aria-expanded="true"
                  aria-controls="recherche-resultats"
                  className="text-foreground placeholder:text-muted-foreground h-14 w-full bg-transparent text-base outline-none"
                />
                <kbd className="text-muted-foreground border-border hidden rounded border px-1.5 py-0.5 text-[11px] sm:block">Échap</kbd>
              </div>
              <div ref={listRef} id="recherche-resultats" role="listbox" className="max-h-[60vh] overflow-y-auto p-2">
                {items.length === 0 && <p className="text-muted-foreground px-3 py-8 text-center text-sm">Rien trouvé pour « {q} ».</p>}
                {items.map((it, i) => (
                  <div key={`${it.kind}-${it.id}`}>
                    {(i === 0 || items[i - 1].kind !== it.kind) && (
                      <p className="text-muted-foreground px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wider uppercase">{q.trim() || it.kind === "action" ? groupTitle[it.kind] : "Aller à"}</p>
                    )}
                    <button
                      type="button"
                      role="option"
                      aria-selected={i === sel}
                      data-i={i}
                      onMouseMove={() => setSel(i)}
                      onClick={() => choose(it)}
                      className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm ${i === sel ? "bg-primary/10 text-foreground" : "text-foreground"}`}
                    >
                      {it.kind === "page" || it.kind === "action" ? (
                        <it.icon className={`h-4 w-4 shrink-0 ${it.kind === "action" ? "text-primary" : "text-muted-foreground"}`} aria-hidden="true" />
                      ) : it.kind === "contact" ? (
                        <User className="text-muted-foreground h-4 w-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <Building2 className="text-muted-foreground h-4 w-4 shrink-0" aria-hidden="true" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{it.label}</span>
                        {"sub" in it && it.sub && <span className="text-muted-foreground block truncate text-xs">{it.sub}</span>}
                      </span>
                      {i === sel && <CornerDownLeft className="text-muted-foreground h-4 w-4 shrink-0" aria-hidden="true" />}
                    </button>
                  </div>
                ))}
              </div>
              <div className="border-border text-muted-foreground flex gap-4 border-t px-4 py-2 text-[11px]">
                <span>↑ ↓ pour choisir</span>
                <span>Entrée pour ouvrir</span>
                <span className="ml-auto">⌘K / Ctrl+K partout</span>
              </div>
            </div>
          </div>,
          document.body,
        )}
      {/* Fiche rendue à la racine de la page : l'en-tête (flou d'arrière-plan) enfermerait sinon la fenêtre. */}
      {opened &&
        typeof document !== "undefined" &&
        createPortal(
      <ContactDetailModal
        contact={opened}
        onClose={() => setContactId(null)}
        onEdit={toContacts}
        onSendEmail={toContacts}
        onSetFollowUp={async (c, date) => {
          await updateContact(c.id, { nextFollowUpAt: date ?? "" });
        }}
        onUpdateCategory={async (category) => {
          if (opened) await updateContact(opened.id, { category });
        }}
      />,
          document.body,
        )}
    </>
  );
}
