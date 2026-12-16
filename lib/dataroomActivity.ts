// Calculs partagés (navigateur et serveur) sur le journal des invités de la Data Room :
// ouvertures automatiques à écarter et temps réellement passé.

export interface ActivityEvent {
  id: string;
  shareId: string;
  type: string;
  at: string;
  seconds?: number;
  ip?: string;
  /** Ouverture d'avant le journal (9 décembre 2026) : seule la date est connue. */
  legacy?: boolean;
}

/**
 * Ouverture probablement automatique : la messagerie du destinataire (antivirus, « liens sûrs » Microsoft…) ouvre le lien
 * pour le vérifier. Signes : visite mesurée de moins de 5 s ; ou, quand la durée n'a pas été mesurée, deux ouvertures à
 * moins d'une minute depuis des adresses IP différentes, sans rien consulté ni téléchargé dans la demi-heure.
 */
export function likelyAutomatic(
  e: ActivityEvent,
  all: ActivityEvent[],
): boolean {
  if (e.type !== "open" || e.legacy) return false;
  const t = Date.parse(e.at);
  const mine = all.filter((x) => x.shareId === e.shareId && x.id !== e.id);
  const actedAfter = mine.some(
    (x) =>
      x.type !== "open" &&
      Date.parse(x.at) >= t &&
      Date.parse(x.at) - t < 30 * 60_000,
  );
  if (actedAfter) return false;
  if (e.seconds !== undefined) return e.seconds < 5; // durée mesurée : au-delà de 5 s, c'est une vraie personne
  return mine.some(
    (x) =>
      x.type === "open" &&
      !x.legacy &&
      Math.abs(Date.parse(x.at) - t) < 60_000 &&
      !!x.ip &&
      !!e.ip &&
      x.ip !== e.ip,
  );
}
/**
 * Temps passé par une personne : durée de ses vraies visites (mesurée depuis le 14 déc. 2026, que la personne ouvre
 * un document ou pas) ; pour les visites plus anciennes, seul le temps passé sur les documents ouverts était mesuré.
 * La durée d'une visite inclut déjà la lecture de ses documents : on garde la plus grande des deux mesures.
 */
export function timeSpent(mine: ActivityEvent[], all: ActivityEvent[]): number {
  const visit = mine
    .filter((e) => e.type === "open" && !likelyAutomatic(e, all))
    .reduce((t, e) => t + (e.seconds ?? 0), 0);
  const reading = mine
    .filter((e) => e.type === "view")
    .reduce((t, e) => t + (e.seconds ?? 0), 0);
  return Math.max(visit, reading);
}
