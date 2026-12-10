"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Menu, Search, ChevronDown, ListTodo, Clock, Settings, LogOut } from "lucide-react";
import { initials, signOutRapport, useCrmUser } from "@/lib/rapport";
import { setMobileNav, useMobileNav } from "@/lib/ui/mobileNav";
import { CommandPalette, showCommandPalette } from "@/components/CommandPalette";
import { NotificationBell } from "@/components/NotificationBell";

export function Header() {
  const { name, user } = useCrmUser();
  const userName = name || user?.email?.split("@")[0] || "";
  const userInitial = initials(userName) || "?";
  const mobileOpen = useMobileNav();
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)), []);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menu]);

  const item = "text-foreground hover:bg-muted flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm";
  return (
    <header className="border-border bg-background/95 sticky top-0 z-40 border-b px-4 py-3 backdrop-blur-sm sm:px-6 lg:px-8">
      <CommandPalette />
      <div className="flex items-center justify-between gap-2 sm:gap-4">
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => setMobileNav(!mobileOpen)}
            aria-expanded={mobileOpen}
            aria-controls="menu-principal"
            aria-label="Ouvrir ou fermer le menu"
            title="Ouvrir ou fermer le menu"
            className="text-foreground/80 hover:bg-muted focus-visible:ring-primary cursor-pointer rounded-lg p-2 transition-colors duration-200 focus-visible:ring-2 focus-visible:outline-none lg:hidden"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          {userName && <span className="text-muted-foreground hidden text-sm sm:inline">Salut {userName} !</span>}
        </div>
        <div className="hidden flex-1 justify-center px-4 md:flex">
          {/* Ouvre la recherche globale (contacts, sociétés, pages). */}
          <button
            type="button"
            onClick={showCommandPalette}
            className="border-border bg-muted text-muted-foreground hover:border-primary/40 hover:bg-background relative flex w-full max-w-md cursor-text items-center rounded-lg border py-2 pr-3 pl-10 text-left text-sm transition-colors"
          >
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
            <span className="flex-1">Rechercher un contact, une société, une page…</span>
            <kbd className="border-border bg-background rounded border px-1.5 py-0.5 text-[11px]">{mac ? "⌘K" : "Ctrl K"}</kbd>
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={showCommandPalette}
            aria-label="Rechercher"
            title="Rechercher"
            className="text-muted-foreground hover:bg-muted focus-visible:ring-primary cursor-pointer rounded-lg p-2 transition-colors duration-200 focus-visible:ring-2 focus-visible:outline-none md:hidden"
          >
            <Search className="h-5 w-5" aria-hidden="true" />
          </button>
          <NotificationBell />
          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setMenu((m) => !m)}
              aria-expanded={menu}
              aria-haspopup="menu"
              aria-label="Menu utilisateur"
              title="Menu utilisateur"
              className="hover:bg-accent focus-visible:ring-primary flex cursor-pointer items-center gap-1.5 rounded-md transition-colors duration-200 focus-visible:ring-2 focus-visible:outline-none sm:gap-2"
            >
              <div className="bg-primary/15 text-primary flex h-8 w-8 items-center justify-center rounded-full text-xs font-semibold sm:h-9 sm:w-9 sm:text-sm">{userInitial}</div>
              <ChevronDown className="text-muted-foreground hover:text-foreground hidden h-4 w-4 transition-colors sm:block" aria-hidden="true" />
            </button>
            {menu && (
              <div role="menu" className="bg-card border-border absolute right-0 z-50 mt-2 w-64 rounded-xl border p-1.5 shadow-xl">
                <div className="border-border mb-1 border-b px-3 pt-1.5 pb-2.5">
                  <p className="text-foreground truncate text-sm font-semibold">{name || userName}</p>
                  <p className="text-muted-foreground truncate text-xs">{user?.email}</p>
                </div>
                <Link role="menuitem" href="/taches" className={item} onClick={() => setMenu(false)}>
                  <ListTodo className="text-muted-foreground h-4 w-4" aria-hidden="true" /> Mes tâches
                </Link>
                <Link role="menuitem" href="/rapport" className={item} onClick={() => setMenu(false)}>
                  <Clock className="text-muted-foreground h-4 w-4" aria-hidden="true" /> Mon rapport d&apos;activité
                </Link>
                <Link role="menuitem" href="/settings" className={item} onClick={() => setMenu(false)}>
                  <Settings className="text-muted-foreground h-4 w-4" aria-hidden="true" /> Paramètres
                </Link>
                <div className="border-border my-1 border-t" />
                <button role="menuitem" type="button" className={`${item} text-rose-600`} onClick={() => void signOutRapport()}>
                  <LogOut className="h-4 w-4" aria-hidden="true" /> Déconnexion
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
