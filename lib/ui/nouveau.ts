"use client";

import { useEffect, useRef } from "react";

// Actions rapides de la recherche ⌘K (« Nouveau contact », « Nouvelle tâche »…) :
// la recherche va sur la page avec ?nouveau=<type>&texte=…, ou prévient la page déjà ouverte.

export type NouveauKind = "contact" | "tache" | "rdv";
const EVENT = "crm:nouveau";

export function requestNouveau(kind: NouveauKind, text = "") {
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { kind, text } }));
}

/** Sur la page concernée : ouvre la création demandée (au chargement ou pendant qu'elle est affichée). */
export function useNouveau(kind: NouveauKind, open: (text: string) => void) {
  const cb = useRef(open);
  cb.current = open;
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get("nouveau") === kind) {
      const text = p.get("texte") ?? "";
      p.delete("nouveau");
      p.delete("texte");
      const q = p.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${q ? `?${q}` : ""}${window.location.hash}`);
      setTimeout(() => cb.current(text), 0);
    }
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ kind: NouveauKind; text: string }>).detail;
      if (d?.kind === kind) cb.current(d.text ?? "");
    };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [kind]);
}
