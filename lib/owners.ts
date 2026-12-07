/** Propriétaires du CRM : toujours admins, quel que soit le contenu de la base. */
export const CRM_ADMINS = [
  "gerardraphael01@gmail.com",
  "raphael.gerard@nexstun.com",
  "laurent.mollinari@nexstun.com",
];

/** Comptes des développeurs du CRM : mêmes droits que les propriétaires, seul le titre affiché change. */
const DEVELOPERS = ["gerardraphael01@gmail.com", "raphael.gerard@nexstun.com"];

/** Titre affiché dans « Équipe et accès » pour un compte toujours admin. */
export function ownerTitle(email: string | null | undefined): "Propriétaire" | "Développeur" {
  return DEVELOPERS.includes((email ?? "").toLowerCase()) ? "Développeur" : "Propriétaire";
}

export function isOwnerEmail(email: string | null | undefined): boolean {
  return CRM_ADMINS.map((e) => e.toLowerCase()).includes((email ?? "").toLowerCase());
}

/** Comptes créés avant cette date : membres d'office (l'équipe existante). Les suivants doivent être ajoutés par un admin. */
export const MEMBERS_CUTOFF = "2026-10-28T14:00:00.000Z";
