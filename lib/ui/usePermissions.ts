"use client";

import { useEffect, useState } from "react";
import { authFetch, useCrmUser } from "@/lib/rapport";
import { isOwnerEmail } from "@/lib/owners";
import { DEFAULT_MEMBER_SECTIONS, SECTION_KEYS, canOpen, claimOf, closedCollections } from "@/lib/sections";
import { refreshCrmSession, sessionSections, setClosedCollections } from "@/lib/firebase";

// Sections ouvertes pour la personne connectée (rôle + exceptions réglés par un admin). Une seule lecture par session,
// relue quand un admin change les permissions (refreshPermissions).

interface Perms {
  isAdmin: boolean;
  isOwner: boolean;
  sections: string[];
}

let cache: { uid: string; p: Perms } | null = null;
let pending: Promise<Perms> | null = null;
const listeners = new Set<() => void>();

async function fetchPerms(): Promise<Perms> {
  const r = await authFetch("/api/permissions", { cache: "no-store" });
  if (!r.ok) throw new Error(`Erreur ${r.status}`);
  return (await r.json()) as Perms;
}

// Droits relus toutes les 5 minutes : un changement fait par un admin s'applique sans recharger la page.
if (typeof window !== "undefined") setInterval(() => cache && refreshPermissions(), 5 * 60_000);

export function refreshPermissions() {
  cache = null;
  pending = null;
  listeners.forEach((l) => l());
}

export function usePermissions() {
  const { user, loading: userLoading, isAdmin } = useCrmUser();
  const [, force] = useState(0);
  const [failed, setFailed] = useState(false);
  const uid = user?.uid ?? "";

  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);

  useEffect(() => {
    if (!uid || (cache && cache.uid === uid)) return;
    let live = true;
    pending ??= fetchPerms();
    pending
      .then(async (p) => {
        cache = { uid, p };
        setClosedCollections(p.isAdmin ? new Set() : closedCollections(p.sections));
        // La session de la base doit porter les mêmes sections (droits changés depuis l'ouverture de la session).
        if (!p.isAdmin && user) {
          const inToken = await sessionSections().catch(() => null);
          const want = p.sections.map(claimOf).sort().join(",");
          if (inToken === null || [...inToken].sort().join(",") !== want) await refreshCrmSession(await user.getIdToken()).catch(() => false);
        }
        if (live) force((n) => n + 1);
      })
      .catch(() => live && setFailed(true))
      .finally(() => (pending = null));
    return () => {
      live = false;
    };
  }, [uid, cache?.uid, user]); // eslint-disable-line react-hooks/exhaustive-deps

  const owner = isOwnerEmail(user?.email);
  const fromCache = cache && cache.uid === uid ? cache.p : null;
  // Serveur injoignable : on garde l'ancien comportement (admins : tout ; membres : sections par défaut).
  const p: Perms | null = fromCache ?? (failed && !userLoading ? { isAdmin, isOwner: owner, sections: isAdmin ? SECTION_KEYS : DEFAULT_MEMBER_SECTIONS } : null);
  const loading = userLoading || (!!uid && !p);
  return {
    loading,
    can: (path: string) => (p ? canOpen(path, { ...p, isAdmin: p.isAdmin || isAdmin, isOwner: p.isOwner || owner }) : false),
  };
}
