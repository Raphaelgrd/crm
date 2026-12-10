"use client";

import { useEffect, useState } from "react";
import { authFetch, useCrmUser } from "@/lib/rapport";
import type { Engagement } from "@/lib/dataroomHeat";

// Activité Data Room de tous les invités (admins seulement), partagée entre les cartes d'une page
// et gardée une minute pour ne pas la redemander à chaque affichage.
let cache: { at: number; data: Record<string, Engagement> } | null = null;
let pending: Promise<Record<string, Engagement>> | null = null;

async function fetchAll(): Promise<Record<string, Engagement>> {
  if (cache && Date.now() - cache.at < 60_000) return cache.data;
  pending ??= authFetch("/api/dataroom/engagement", { cache: "no-store" })
    .then(async (r) => ((r.ok ? ((await r.json()) as { people?: Record<string, Engagement> }).people : null) ?? {}))
    .then((data) => {
      cache = { at: Date.now(), data };
      return data;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

export function useEngagement(): Record<string, Engagement> | null {
  const { isAdmin } = useCrmUser();
  const [data, setData] = useState<Record<string, Engagement> | null>(cache?.data ?? null);
  useEffect(() => {
    if (!isAdmin) return;
    let alive = true;
    void fetchAll()
      .then((d) => alive && setData(d))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [isAdmin]);
  return isAdmin ? data : null;
}
