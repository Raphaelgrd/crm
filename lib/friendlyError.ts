/** Turns a raw server/network error into a sentence that tells the user what to do. */
export function friendlyError(raw: unknown, context = ""): string {
  const msg = (raw instanceof Error ? raw.message : String(raw ?? "")).trim();
  const low = msg.toLowerCase();
  const pre = context ? `${context} : ` : "";
  if (!msg)
    return `${pre}une erreur inconnue est survenue. Réessayez dans un instant.`;
  if (/non autoris|unauthori|\b401\b/.test(low))
    return `${pre}votre session a expiré. Rechargez la page ou reconnectez-vous.`;
  if (/interdit|forbidden|\b403\b|permission/.test(low))
    return `${pre}vous n'avez pas accès à cette section. Demandez à un administrateur (Paramètres › Rôles).`;
  if (/failed to fetch|network|load failed|fetch failed/.test(low))
    return `${pre}connexion impossible. Vérifiez votre réseau puis réessayez.`;
  if (
    low === "local" ||
    /not configured|non configur|missing.*(key|env)|api key/.test(low)
  )
    return `${pre}ce service n'est pas encore configuré sur le serveur (clé manquante dans Vercel). Détail : ${msg}`;
  if (/\b5\d\d\b|internal server/.test(low))
    return `${pre}le serveur a rencontré un problème. Réessayez dans un instant. Détail : ${msg}`;
  return `${pre}${msg}`;
}
