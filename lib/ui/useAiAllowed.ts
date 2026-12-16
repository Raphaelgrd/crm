"use client";

import { useCrmUser } from "@/lib/rapport";
import { isOwnerEmail } from "@/lib/owners";

/** Fonctions d'IA : visibles seulement pour Gérard et Laurent (le serveur refuse aussi les autres). */
export function useAiAllowed(): boolean {
  const { user, loading } = useCrmUser();
  return !loading && isOwnerEmail(user?.email);
}
