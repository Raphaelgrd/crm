// Sections du CRM qu'un admin peut ouvrir ou fermer à chaque personne (Paramètres → Rôles et permissions).
// La clé est l'adresse de la page ; « also » : autres pages couvertes par la même section.

export interface Section {
  key: string;
  label: string;
  group: string;
  also?: string[];
  /** Dans le rôle « Membre » par défaut (false : réservé aux admins tant qu'un admin ne l'ouvre pas). */
  memberDefault: boolean;
}

/** Toujours ouvertes : accueil et réglages personnels. */
export const ALWAYS_OPEN = ["/dashboard", "/settings"];
/** Toujours réservées : admins (Équipe, Corbeille) ou propriétaires (Pays & distributeurs) — jamais ouvertes par un rôle. */
export const ADMIN_LOCKED = ["/equipe", "/corbeille"];
export const OWNER_LOCKED = ["/pays"];

export const SECTIONS: Section[] = [
  { key: "/taches", label: "Mes tâches", group: "Général", memberDefault: true },
  { key: "/contacts", label: "Contacts", group: "Commercial", memberDefault: true },
  { key: "/scan", label: "Scanner une carte", group: "Commercial", memberDefault: true },
  { key: "/investisseurs", label: "Pipelines (levée et closing)", group: "Commercial", also: ["/closing"], memberDefault: true },
  { key: "/organisations", label: "Organisations", group: "Commercial", memberDefault: true },
  { key: "/prospects", label: "Prospects du matin", group: "Commercial", memberDefault: true },
  { key: "/comptes-rendus", label: "Comptes rendus", group: "Contenu", memberDefault: true },
  { key: "/templates", label: "Templates", group: "Contenu", memberDefault: true },
  { key: "/images", label: "Banque d'images", group: "Contenu", memberDefault: true },
  { key: "/documents", label: "Documents légaux", group: "Contenu", memberDefault: true },
  { key: "/stock", label: "Stock", group: "Opérations", memberDefault: true },
  { key: "/prets", label: "Prêts & Envois", group: "Opérations", memberDefault: true },
  { key: "/conformite", label: "Conformité export", group: "Opérations", memberDefault: true },
  { key: "/data-room", label: "Data Room", group: "Opérations", memberDefault: false },
  { key: "/agenda", label: "Agenda", group: "Outils", memberDefault: true },
  { key: "/emails", label: "Emails", group: "Outils", memberDefault: true },
  { key: "/analytics", label: "Analytics site", group: "Outils", memberDefault: true },
  { key: "/reseaux", label: "Réseaux sociaux", group: "Outils", memberDefault: true },
  { key: "/automatisation", label: "Automatisations", group: "Outils", memberDefault: true },
  { key: "/rapport", label: "Rapport d'activité", group: "Outils", memberDefault: true },
  { key: "/assistant", label: "Assistant IA", group: "Outils", memberDefault: true },
  { key: "/siege", label: "Siège IA", group: "Outils", memberDefault: true },
  { key: "/historique-ia", label: "Historique IA", group: "Outils", memberDefault: true },
];

export const SECTION_KEYS = SECTIONS.map((s) => s.key);
export const DEFAULT_ROLE_ID = "membre";
export const DEFAULT_MEMBER_SECTIONS = SECTIONS.filter((s) => s.memberDefault).map((s) => s.key);

export interface Role {
  id: string;
  name: string;
  sections: string[];
}

export interface Assignment {
  roleId: string;
  /** Sections ouvertes en plus du rôle / fermées malgré le rôle, pour cette personne. */
  allow: string[];
  deny: string[];
}

export const defaultRole = (): Role => ({ id: DEFAULT_ROLE_ID, name: "Membre", sections: DEFAULT_MEMBER_SECTIONS });

/** Sections ouvertes pour un membre (non admin). */
export function sectionsFor(roles: Role[], a: Assignment | null | undefined): string[] {
  const role = roles.find((r) => r.id === (a?.roleId || DEFAULT_ROLE_ID)) ?? roles.find((r) => r.id === DEFAULT_ROLE_ID) ?? defaultRole();
  const set = new Set(role.sections.filter((k) => SECTION_KEYS.includes(k)));
  for (const k of a?.allow ?? []) if (SECTION_KEYS.includes(k)) set.add(k);
  for (const k of a?.deny ?? []) set.delete(k);
  return SECTION_KEYS.filter((k) => set.has(k));
}

/** Section d'une adresse de page (null : page hors sections, ex. fiche publique). */
export function sectionOf(pathname: string): string | null {
  const p = pathname.replace(/\/+$/, "") || "/";
  const hit = (k: string) => p === k || p.startsWith(k + "/");
  if ([...ALWAYS_OPEN, ...ADMIN_LOCKED, ...OWNER_LOCKED].some(hit)) return [...ALWAYS_OPEN, ...ADMIN_LOCKED, ...OWNER_LOCKED].find(hit)!;
  for (const s of SECTIONS) if (hit(s.key) || (s.also ?? []).some(hit)) return s.key;
  return null;
}

/** Peut ouvrir la page ? admins : tout sauf les pages des propriétaires ; propriétaires : tout. */
export function canOpen(pathname: string, me: { isAdmin: boolean; isOwner: boolean; sections: string[] }): boolean {
  const k = sectionOf(pathname);
  if (!k || ALWAYS_OPEN.includes(k)) return true;
  if (OWNER_LOCKED.includes(k)) return me.isOwner;
  if (me.isAdmin) return true;
  if (ADMIN_LOCKED.includes(k)) return false;
  return me.sections.includes(k);
}

// --- Cloisonnement des données ---
// Chaque collection de la base n'est lisible et modifiable que par les personnes qui ont au moins une des sections
// qui s'en servent (ex. les contacts servent aussi aux pipelines et à l'agenda). Les admins ont tout.
// Ces listes sont reprises telles quelles dans les règles Firestore (firebase/crm.firestore.rules) : à garder alignées.
export const COLLECTION_SECTIONS: Record<string, string[]> = {
  contacts: ["/contacts", "/investisseurs", "/scan", "/organisations", "/emails", "/agenda", "/comptes-rendus", "/prets", "/documents", "/automatisation"],
  activities: ["/contacts", "/investisseurs", "/scan", "/organisations", "/emails", "/agenda", "/comptes-rendus", "/prets", "/documents", "/automatisation"],
  organizations: ["/organisations", "/contacts", "/investisseurs", "/scan"],
  segments: ["/emails", "/contacts"],
  agenda: ["/agenda"],
  meetings: ["/comptes-rendus"],
  loans: ["/prets"],
  stock: ["/stock", "/prets"],
  stockMovements: ["/stock", "/prets"],
  countryCompliance: ["/conformite"],
  templates: ["/templates", "/emails", "/automatisation"],
  emailQueue: ["/emails", "/automatisation"],
  documentTemplates: ["/documents"],
  signatures: ["/documents"],
  automations: ["/automatisation"],
  automationLog: ["/automatisation"],
  image_bank: ["/images", "/templates"],
  image_folders: ["/images", "/templates"],
  image_blobs: ["/images", "/templates"],
  socialSnapshots: ["/reseaux"],
  todos: ["/taches"],
  siege: ["/siege"],
  siegeChats: ["/siege"],
  siegeTasks: ["/siege"],
};

/** Nom court d'une section dans le jeton de session (« /contacts » → « contacts »). */
export const claimOf = (key: string) => key.replace(/^\//, "");

/** Collections fermées pour une personne (non admin) d'après ses sections. */
export function closedCollections(sections: string[]): Set<string> {
  const open = new Set(sections);
  return new Set(Object.entries(COLLECTION_SECTIONS).filter(([, need]) => !need.some((k) => open.has(k))).map(([c]) => c));
}
