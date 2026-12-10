"use client";

import { useSyncExternalStore } from "react";

// Menu de gauche sur téléphone : ouvert par le bouton ☰ de l'en-tête, fermé par un lien, le fond ou Échap.
let open = false;
const listeners = new Set<() => void>();

export function setMobileNav(v: boolean) {
  if (open === v) return;
  open = v;
  listeners.forEach((l) => l());
}

export function useMobileNav(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
    () => false,
  );
}
