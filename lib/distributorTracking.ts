// Suivi des dossiers distributeurs envoyés (collection distributorProposals, lue et écrite par le serveur seulement).

export type ProposalStatus = "envoye" | "discussion" | "signe" | "perdu";

export const PROPOSAL_STATUSES: { id: ProposalStatus; label: string; tone: string }[] = [
  { id: "envoye", label: "Envoyé", tone: "bg-blue-50 text-blue-700" },
  { id: "discussion", label: "En discussion", tone: "bg-amber-50 text-amber-800" },
  { id: "signe", label: "Signé", tone: "bg-emerald-50 text-emerald-700" },
  { id: "perdu", label: "Perdu", tone: "bg-gray-100 text-gray-600" },
];

export interface DistributorProposal {
  id: string;
  countryId: string;
  /** Nom du pays en français, au moment de l'envoi. */
  countryName: string;
  continent: string;
  lang: "fr" | "en";
  /** Société du distributeur. */
  recipient: string;
  /** Fiche contact du CRM liée (facultative). */
  contactId: string;
  contactName: string;
  /** Montants du dossier tels qu'envoyés (réglages du moment). */
  contractPairs: number;
  contractAmount: number;
  firstOrderPairs: number;
  firstOrderAmount: number;
  distributorPrice: number;
  /** Options incluses dans le dossier (identifiants et noms, au moment de l'envoi). */
  options?: { id: string; name: string }[];
  status: ProposalStatus;
  sentAt: string;
  /** Prochaine relance (YYYY-MM-DD), vide si aucune. */
  followUpAt: string;
  note: string;
  by: string;
  history: { at: string; by: string; text: string }[];
}

/** Date (YYYY-MM-DD, heure locale) dans `days` jours. */
export function dayIn(days: number, from = new Date()): string {
  const d = new Date(from);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const RELANCE_DAYS = 7;

/** « en retard », « aujourd'hui » ou rien. */
export function relanceState(p: Pick<DistributorProposal, "followUpAt" | "status">, today = dayIn(0)): "overdue" | "today" | null {
  if (!p.followUpAt || p.status === "signe" || p.status === "perdu") return null;
  if (p.followUpAt < today) return "overdue";
  if (p.followUpAt === today) return "today";
  return null;
}
