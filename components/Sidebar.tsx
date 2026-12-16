"use client";

import { useEffect, useRef, useState } from "react";
import { setMobileNav, useMobileNav } from "@/lib/ui/mobileNav";
import type React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { initials, signOutRapport, useCrmUser } from "@/lib/rapport";
import { isOwnerEmail } from "@/lib/owners";
import {
  LayoutDashboard,
  Users,
  Building2,
  Radar,
  Calendar,
  Zap,
  Clock,
  FileText,
  FileSignature,
  FolderLock,
  Package,
  Handshake,
  ShieldCheck,
  Settings,
  LogOut,
  PanelLeftOpen,
  PanelLeftClose,
  TrendingUp,
  Share2,
  ClipboardList,
  BarChart3,
  Mail,
  Monitor,
  Bot,
  Network,
  ListTodo,
  Images,
  ScanLine,
  Trash2,
  History,
  Globe2,
  ChevronDown,
} from "lucide-react";
import { TodoBadge } from "@/components/todos/TodoBadge";
import { usePermissions } from "@/lib/ui/usePermissions";

export const NAV_GROUPS: {
  label: string | null;
  items: { href: string; label: string; icon: React.ComponentType<React.SVGProps<SVGSVGElement>>; adminOnly?: boolean; ownerOnly?: boolean; also?: string[] }[];
}[] = [
  {
    label: null,
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/taches", label: "Mes tâches", icon: ListTodo },
    ],
  },
  {
    label: "IA",
    items: [
      { href: "/assistant", label: "Assistant IA", icon: Bot, ownerOnly: true },
      { href: "/siege", label: "Siège IA", icon: Network, ownerOnly: true },
    ],
  },
  {
    label: "Commercial",
    items: [
      { href: "/contacts", label: "Contacts", icon: Users },
      { href: "/scan", label: "Scanner une carte", icon: ScanLine, ownerOnly: true },
      // Levée de fonds et commercial (closing) : une seule entrée, onglets en haut des deux pages.
      { href: "/investisseurs", label: "Pipelines", icon: TrendingUp, also: ["/closing"] },
      { href: "/organisations", label: "Organisations", icon: Building2 },
      { href: "/prospects", label: "Prospects du matin", icon: Radar, ownerOnly: true },
    ],
  },
  {
    label: "Contenu",
    items: [
      { href: "/comptes-rendus", label: "Comptes rendus", icon: ClipboardList },
      { href: "/templates", label: "Templates", icon: FileText },
      { href: "/images", label: "Banque d'images", icon: Images },
      { href: "/documents", label: "Documents légaux", icon: FileSignature },
    ],
  },
  {
    label: "Opérations",
    items: [
      { href: "/stock", label: "Stock", icon: Package },
      { href: "/prets", label: "Prêts & Envois", icon: Handshake },
      { href: "/pays", label: "Pays & distributeurs", icon: Globe2, ownerOnly: true },
      { href: "/conformite", label: "Conformité export", icon: ShieldCheck },
      { href: "/data-room", label: "Data Room", icon: FolderLock, adminOnly: true },
    ],
  },
  {
    label: "Outils",
    items: [
      { href: "/agenda", label: "Agenda", icon: Calendar },
      { href: "/emails", label: "Emails", icon: Mail },
      { href: "/equipe", label: "Équipe", icon: Monitor, adminOnly: true },
      { href: "/analytics", label: "Analytics site", icon: BarChart3 },
      { href: "/reseaux", label: "Réseaux sociaux", icon: Share2 },
      { href: "/automatisation", label: "Automatisations", icon: Zap },
      { href: "/rapport", label: "Rapport d'activité", icon: Clock },
      { href: "/historique-ia", label: "Historique IA", icon: History, ownerOnly: true },
    ],
  },
];

export function Sidebar() {
  const pathname = usePathname();
  const { loading, name, isAdmin: admin, user } = useCrmUser();
  const isAdmin = !loading && admin;
  // Pages cachées : visibles seulement des propriétaires du CRM (Gérard et Laurent).
  const isOwner = !loading && isOwnerEmail(user?.email);
  const { can, loading: permsLoading } = usePermissions();
  const userInitial = initials(name) || "?";
  // Menu réduit ou ouvert (ordinateur) : gardé d'une visite à l'autre.
  const [wide, setWide] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem("nf-sidebar") === "reduit") setWide(false);
    } catch {}
  }, []);
  const setExpanded = (v: boolean) => {
    setWide(v);
    try {
      localStorage.setItem("nf-sidebar", v ? "ouvert" : "reduit");
    } catch {}
  };
  // Téléphone : le menu s'ouvre par-dessus la page avec le bouton ☰ de l'en-tête.
  const mobileOpen = useMobileNav();
  const expanded = wide || mobileOpen;
  useEffect(() => setMobileNav(false), [pathname]);
  // Menu plus long que l'écran : on signale qu'il reste des entrées plus bas.
  const navRef = useRef<HTMLElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  useEffect(() => {
    const el = navRef.current;
    if (!el) return;
    const check = () => setMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 8);
    check();
    el.addEventListener("scroll", check, { passive: true });
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", check);
      ro.disconnect();
    };
  }, [expanded, permsLoading]);
  useEffect(() => {
    if (!mobileOpen) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setMobileNav(false);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [mobileOpen]);

  return (
    <>
    {mobileOpen && <div className="fixed inset-0 z-[45] bg-black/40 lg:hidden" onClick={() => setMobileNav(false)} aria-hidden="true" />}
    <div
      id="menu-principal"
      className={`border-sidebar-border bg-sidebar text-sidebar-foreground fixed top-0 left-0 z-50 flex h-[100dvh] flex-col border-r shadow-(--shadow-card) transition-all duration-300 ease-(--ease-standard) lg:relative lg:z-40 lg:h-screen lg:translate-x-0 ${mobileOpen ? "translate-x-0" : "-translate-x-full"} ${expanded ? "w-64" : "w-16"}`}
    >
      {/* Logo */}
      <div className="border-sidebar-border flex h-16 items-center justify-center border-b px-2">
        {expanded ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            alt="Netforce"
            width={200}
            height={36}
            className="h-8 w-auto object-contain"
            src="/netforce-logo.svg"
          />
        ) : (
          <svg viewBox="0 0 306 267" className="h-7 w-7" fill="white" aria-label="Netforce">
            <path d="M0 262.053V48.5568C0 18.4978 16.5694 0 43.5429 0C55.4882 0 64.7363 3.85371 75.1403 13.488L229.66 154.534V4.23909H305.956V218.12C305.956 247.794 289.387 266.677 262.413 266.677C250.468 266.677 241.22 262.438 230.43 252.418L76.6817 112.143V262.053H0Z" />
          </svg>
        )}
      </div>

      {/* Navigation */}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <nav ref={navRef} aria-label="Menu principal" className="min-h-0 flex-1 overflow-y-auto py-3">
        <div className="px-2 space-y-0.5">
          {NAV_GROUPS.map((group, gi) => (
            <div key={gi}>
              {group.label && expanded && (
                <p className="px-3 pt-2.5 pb-0.5 text-[10px] font-semibold uppercase tracking-widest text-sidebar-foreground/40 select-none">
                  {group.label}
                </p>
              )}
              {group.label && !expanded && gi > 0 && (
                <div className="my-2 mx-2 border-t border-sidebar-border/50" />
              )}
              {group.items.filter((item) => (permsLoading ? (!item.adminOnly || isAdmin) && (!item.ownerOnly || isOwner) : can(item.href))).map(({ href, label, icon: Icon, also }) => {
                const active = [href, ...(also ?? [])].some((h) => pathname === h || pathname.startsWith(h + "/"));
                return (
                  <Link
                    key={href}
                    href={href}
                    title={label}
                    className={
                      `relative flex items-center gap-3 rounded-lg py-1.5 text-sm font-medium transition-colors duration-150 active:scale-[0.97] ` +
                      (expanded ? "px-3" : "justify-center px-2") +
                      " " +
                      (active
                        ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-sm"
                        : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground")
                    }
                  >
                    <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                    {expanded && (
                      <span className="whitespace-nowrap overflow-hidden">{label}</span>
                    )}
                    {href === "/taches" && <TodoBadge compact={!expanded} />}
                  </Link>
                );
              })}
            </div>
          ))}
        </div>
        {/* Corbeille et Paramètres en bas de nav */}
        <div className="px-2 mt-2 pt-2 border-t border-sidebar-border/50 space-y-0.5">
          {[
            { href: "/corbeille", label: "Corbeille", icon: Trash2 },
            { href: "/settings", label: "Paramètres", icon: Settings },
          ].map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                title={label}
                className={
                  `flex items-center gap-3 rounded-lg py-1.5 text-sm font-medium transition-colors duration-150 active:scale-[0.97] ` +
                  (expanded ? "px-3" : "justify-center px-2") +
                  " " +
                  (active
                    ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-sm"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground")
                }
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                {expanded && <span className="whitespace-nowrap overflow-hidden">{label}</span>}
              </Link>
            );
          })}
        </div>
      </nav>
      {moreBelow && (
        <button
          type="button"
          onClick={() => navRef.current?.scrollBy({ top: navRef.current.clientHeight * 0.7, behavior: "smooth" })}
          className="border-sidebar-border text-sidebar-foreground/70 hover:text-sidebar-foreground hover:bg-sidebar-accent/40 flex h-8 shrink-0 cursor-pointer items-center justify-center border-t text-[11px] font-medium"
          aria-label="Voir la suite du menu"
        >
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
          {expanded && <span className="ml-1">Plus d&apos;outils</span>}
        </button>
      )}
      </div>

      {/* Toggle */}
      <div className="border-sidebar-border hidden border-t p-2 lg:block">
        <button
          onClick={() => setExpanded(!wide)}
          title={expanded ? "Réduire la navigation" : "Développer la navigation"}
          aria-label={expanded ? "Réduire la navigation" : "Développer la navigation"}
          className="text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex w-full cursor-pointer items-center gap-3 rounded-lg py-2 text-sm font-medium transition-colors duration-150 justify-center px-2"
        >
          {expanded ? (
            <>
              <PanelLeftClose className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">Réduire</span>
            </>
          ) : (
            <PanelLeftOpen className="h-5 w-5 shrink-0" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Utilisateur / déconnexion */}
      <div className="border-sidebar-border border-t p-2">
        <div className={`flex items-center gap-2 ${expanded ? "px-2" : "flex-col justify-center"}`}>
          <div className="bg-sidebar-accent text-sidebar-accent-foreground flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
            {userInitial}
          </div>
          {expanded && (
            <span className="text-sidebar-foreground/80 text-sm truncate flex-1">{name}</span>
          )}
          <button
            title="Déconnexion"
            aria-label="Déconnexion"
            onClick={() => void signOutRapport()}
            className="text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground cursor-pointer rounded-lg p-2 transition-colors duration-150"
          >
            <LogOut className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
    </>
  );
}
