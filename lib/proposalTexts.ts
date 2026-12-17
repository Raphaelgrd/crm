// Textes de la proposition commerciale modifiés à la main ou avec l'assistant Claude, par pays et par langue.
// Chaque texte du modèle a un identifiant (« visionLead », « support », « opt_<id>_name »…) ; seuls les textes
// changés sont enregistrés, les autres restent ceux du modèle. Les chiffres (contrat, marge…) restent calculés.

/** Listes (une ligne par élément). Pour « facts », le titre et le détail sont séparés par « :: ». */
export const LIST_IDS = ["facts", "support", "steps"] as const;
export const FACT_SEP = " :: ";

export interface ProposalTextsDoc {
  countryId: string;
  lang: "fr" | "en" | "local";
  labels: Record<string, string>;
  /** 3ᵉ langue seulement : étiquettes fixes du modèle (chrome) traduites dans la langue du pays. */
  chrome?: Record<string, string>;
  /** 3ᵉ langue : code ISO 639-1 (ex. « es ») et nom dans sa propre écriture (ex. « Español »). */
  localLang?: string;
  localName?: string;
  updatedAt?: string;
  updatedBy?: string;
  history?: { at: string; by: string; summary: string }[];
}

export const proposalDocId = (countryId: string, lang: "fr" | "en" | "local") => `${countryId}__${lang}`;

/** Textes remplacés, nettoyés : identifiants simples, textes non vides et bornés. */
export function cleanLabels(raw: unknown): Record<string, string> {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(
    Object.entries(r)
      .filter(([k, v]) => /^[A-Za-z0-9_]{1,60}$/.test(k) && typeof v === "string" && v.trim())
      .slice(0, 300)
      .map(([k, v]) => [k, String(v).replace(/\r/g, "").trim().slice(0, 3000)]),
  );
}
