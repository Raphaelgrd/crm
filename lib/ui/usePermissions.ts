"use client";

import { useEffect, useState } from "react";
import { authFetch, useCrmUser } from "@/lib/rapport";
import { isOwnerEmail } from "@/lib/owners";
import { DEFAULT_MEMBER_SECTIONS, SECTION_KEYS, canOpen } from "@/lib/sections";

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
      .then((p) => {
        cache = { uid, p };
        if (live) force((n) => n + 1);
      })
      .catch(() => live && setFailed(true))
      .finally(() => (pending = null));
    return () => {
      live = false;
    };
  }, [uid, cache?.uid]); // eslint-disable-line react-hooks/exhaustive-deps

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
