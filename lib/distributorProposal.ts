// Dossier distributeur par pays : données de marché (fiche « 5 continents » importée dans le CRM),
// calcul de la proposition commerciale (contrat sur 3 ans réparti 10 / 30 / 60) et textes FR / EN du dossier.
// Les chiffres de marché et les prix ne sont jamais dans le code : ils sont importés et réglés dans le CRM.

export interface MarketCountry {
  id: string;
  name: string;
  continent: string;
  population: number | null;
  police: number | null;
  military: number | null;
  security: number | null;
  /** Total des forces de sûreté donné directement par la fiche (utilisé quand le détail manque). */
  forcesTotal?: number | null;
  /** Indice de criminalité (0 à 100). */
  crimeIndex: number | null;
  /** Indice de sécurité (0 à 100). */
  safetyIndex: number | null;
  /** Source de chaque chiffre mis à jour (ex. « Banque mondiale, 2024 »). Absent : chiffre de la fiche importée. */
  sources?: Partial<Record<DataField, string>>;
  /** Dernière mise à jour d'un chiffre de ce pays. */
  updatedAt?: string;
}

/** Chiffres de marché suivis d'une version à l'autre. */
export type DataField = "population" | "police" | "military" | "security" | "crimeIndex" | "safetyIndex";
export const DATA_FIELDS: { key: DataField; label: string; index?: boolean }[] = [
  { key: "population", label: "Population" },
  { key: "police", label: "Forces de l'ordre" },
  { key: "military", label: "Militaires" },
  { key: "security", label: "Agents de sécurité" },
  { key: "crimeIndex", label: "Indice de criminalité", index: true },
  { key: "safetyIndex", label: "Indice de sécurité", index: true },
];

/** Une valeur qui a changé entre deux versions des données (« forces » = total des forces de sûreté, recalculé). */
export interface DataChange {
  id: string;
  name: string;
  field: DataField | "forces";
  old: number | null;
  new: number | null;
}

/** Compare deux versions des données : valeurs changées (y compris le total des forces), pays ajoutés et retirés. */
export function diffCountries(prev: MarketCountry[], next: MarketCountry[]): { changes: DataChange[]; added: string[]; removed: string[] } {
  const before = new Map(prev.map((c) => [c.id, c]));
  const after = new Set(next.map((c) => c.id));
  const changes: DataChange[] = [];
  const added: string[] = [];
  for (const c of next) {
    const o = before.get(c.id);
    if (!o) {
      added.push(c.name);
      continue;
    }
    for (const f of DATA_FIELDS) {
      const a = o[f.key] ?? null;
      const b = c[f.key] ?? null;
      if (a !== b) changes.push({ id: c.id, name: c.name, field: f.key, old: a, new: b });
    }
    const fa = totalForces(o);
    const fb = totalForces(c);
    if (fa !== fb) changes.push({ id: c.id, name: c.name, field: "forces", old: fa, new: fb });
  }
  const removed = prev.filter((c) => !after.has(c.id)).map((c) => c.name);
  return { changes, added, removed };
}

/** Option proposée en plus du contrat (formation, garantie étendue, accessoires…), choisie dossier par dossier. */
export type OptionUnit = "pair" | "flat" | "included";
export interface DossierOption {
  id: string;
  nameFr: string;
  nameEn: string;
  descFr: string;
  descEn: string;
  /** Prix en € (par paire, au forfait) ; ignoré si l'option est incluse. */
  price: number;
  unit: OptionUnit;
}

export interface ProposalSettings {
  /** Prix d'achat distributeur, en € par paire. */
  distributorPrice: number;
  /** Prix de revente conseillé à l'utilisateur final, en € par paire. */
  resalePrice: number;
  /** Potentiel marché : part des forces de sûreté (0,10 = 10 %). */
  potentialRate: number;
  /** Contrat sur 3 ans : part des forces de sûreté, en paires (0,01 = 1 %). */
  contractRate: number;
  /** Répartition du contrat sur les années 1, 2 et 3 (en %, total 100). */
  yearSplit: [number, number, number];
  /** Première commande minimale, en paires. */
  minFirstOrder: number;
  /** Acompte à la première commande (0,5 = 50 %). */
  depositRate: number;
  /** Durée de l'exclusivité territoriale, en années. */
  exclusivityYears: number;
  /** Coordonnées en bas du dossier. */
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  /** Options que l'on peut ajouter à un dossier. */
  options: DossierOption[];
}

/** Réglages par défaut (pourcentages seulement) ; les prix sont à saisir dans le CRM. */
export const DEFAULT_SETTINGS: ProposalSettings = {
  distributorPrice: 0,
  resalePrice: 0,
  potentialRate: 0.1,
  contractRate: 0.01,
  yearSplit: [10, 30, 60],
  minFirstOrder: 150,
  depositRate: 0.5,
  exclusivityYears: 2,
  contactName: "",
  contactEmail: "",
  contactPhone: "",
  options: [],
};

const OPTION_UNITS: OptionUnit[] = ["pair", "flat", "included"];
/** Options lues en base, nettoyées (12 au plus, textes bornés, prix positifs). */
export function cleanOptions(raw: unknown): DossierOption[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: DossierOption[] = [];
  for (const o of raw.slice(0, 50)) {
    if (out.length >= 12) break;
    const r = (o && typeof o === "object" ? o : {}) as Record<string, unknown>;
    const t = (k: string, max: number) => String(r[k] ?? "").trim().slice(0, max);
    const nameFr = t("nameFr", 80);
    const nameEn = t("nameEn", 80) || nameFr;
    if (!nameFr) continue;
    let id = String(r.id ?? "").replace(/[^a-z0-9-]/gi, "").slice(0, 40) || slug(nameFr).slice(0, 40) || `opt-${out.length + 1}`;
    while (seen.has(id)) id = `${id}-2`;
    seen.add(id);
    const price = Number(r.price);
    const unit = OPTION_UNITS.includes(r.unit as OptionUnit) ? (r.unit as OptionUnit) : "flat";
    out.push({ id, nameFr, nameEn, descFr: t("descFr", 240), descEn: t("descEn", 240), price: Number.isFinite(price) && price >= 0 && price <= 10_000_000 ? price : 0, unit });
  }
  return out;
}

/** Montant d'une option sur la durée du contrat (null si incluse). */
export const optionTotal = (o: DossierOption, contractPairs: number) => (o.unit === "included" ? null : o.unit === "pair" ? o.price * contractPairs : o.price);

/** Réglages lus en base, complétés par les valeurs par défaut et bornés (aucune valeur absurde dans un dossier envoyé). */
export function cleanSettings(raw: unknown): ProposalSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const n = (k: keyof ProposalSettings, min: number, max: number) => {
    const v = Number(r[k]);
    return Number.isFinite(v) && v >= min && v <= max ? v : (DEFAULT_SETTINGS[k] as number);
  };
  const split = Array.isArray(r.yearSplit) ? r.yearSplit.map(Number) : [];
  const yearSplit: [number, number, number] =
    split.length === 3 && split.every((x) => Number.isFinite(x) && x >= 0) && Math.round(split[0] + split[1] + split[2]) === 100
      ? [split[0], split[1], split[2]]
      : DEFAULT_SETTINGS.yearSplit;
  const t = (k: "contactName" | "contactEmail" | "contactPhone") => String(r[k] ?? "").trim().slice(0, 120);
  return {
    distributorPrice: n("distributorPrice", 0, 100_000),
    resalePrice: n("resalePrice", 0, 100_000),
    potentialRate: n("potentialRate", 0.0001, 1),
    contractRate: n("contractRate", 0.0001, 1),
    yearSplit,
    minFirstOrder: Math.round(n("minFirstOrder", 0, 1_000_000)),
    depositRate: n("depositRate", 0, 1),
    exclusivityYears: Math.round(n("exclusivityYears", 0, 20)),
    contactName: t("contactName"),
    contactEmail: t("contactEmail"),
    contactPhone: t("contactPhone"),
    options: cleanOptions(r.options),
  };
}

export const settingsReady = (s: ProposalSettings) => s.distributorPrice > 0 && s.resalePrice > s.distributorPrice;

export const slug = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && /^\s*-?[\d\s.,]+\s*$/.test(v)) {
    const n = Number(v.replace(/\s/g, "").replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  return null;
};
/** Les indices sont saisis tantôt en fraction (0,25), tantôt en pourcentage (75,41) : ramenés sur 100. */
const index100 = (v: unknown): number | null => {
  const n = num(v);
  if (n === null || n < 0) return null;
  const x = n <= 1 ? n * 100 : n;
  return x > 100 ? null : Math.round(x * 10) / 10;
};

const norm = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/**
 * Lit la feuille « 5 continents » (ou toute feuille avec les mêmes colonnes) : une ligne par pays.
 * Les colonnes sont retrouvées par leur intitulé, quel que soit leur ordre.
 */
export function parseMarketSheet(rows: unknown[][]): { countries: MarketCountry[]; skipped: number } {
  const hi = rows.findIndex((r) => r.some((c) => /^(country|pays)$/.test(norm(c))));
  if (hi < 0) throw new Error("Colonne « COUNTRY » ou « PAYS » introuvable : importe la fiche « 5 continents » ou un fichier de mise à jour (feuille « Mise à jour »). Si tu viens d’importer un fichier de mise à jour, recharge la page (Cmd+Maj+R) puis réessaie.");
  const head = rows[hi].map(norm);
  const col = (...keys: RegExp[]) => head.findIndex((h) => keys.some((k) => k.test(h)));
  const c = {
    name: col(/^(country|pays)$/),
    continent: col(/^continent/),
    population: col(/^population$/),
    police: col(/force de l.?ordre/),
    military: col(/militaire/),
    security: col(/agent de securite/),
    total: col(/law enforcement( population)?$|total force/),
    crime: col(/indice de criminalite/),
    safety: col(/indice de securite/),
  };
  if (c.police < 0 || c.military < 0) throw new Error("Colonnes des forces de l'ordre et des militaires introuvables.");
  const out = new Map<string, MarketCountry>();
  let skipped = 0;
  for (const r of rows.slice(hi + 1)) {
    const name = String(r[c.name] ?? "").replace(/\s+/g, " ").trim();
    if (!name || /^total$/i.test(name)) continue;
    const country: MarketCountry = {
      id: slug(name),
      name,
      continent: String(r[c.continent] ?? "").trim(),
      population: c.population >= 0 ? num(r[c.population]) : null,
      police: num(r[c.police]),
      military: num(r[c.military]),
      security: c.security >= 0 ? num(r[c.security]) : null,
      forcesTotal: c.total >= 0 ? num(r[c.total]) : null,
      crimeIndex: c.crime >= 0 ? index100(r[c.crime]) : null,
      safetyIndex: c.safety >= 0 ? index100(r[c.safety]) : null,
    };
    if (!country.id || !(totalForces(country) > 0)) {
      skipped++;
      continue;
    }
    out.set(country.id, country);
  }
  return { countries: [...out.values()].sort((a, b) => a.name.localeCompare(b.name, "fr")), skipped };
}

/** Forces de sûreté = forces de l'ordre + militaires + agents de sécurité (comme dans la fiche). */
export const totalForces = (c: MarketCountry) => {
  const sum = (c.police ?? 0) + (c.military ?? 0) + (c.security ?? 0);
  return sum > 0 ? sum : (c.forcesTotal ?? 0);
};

export interface Proposal {
  forces: number;
  potential: number;
  contractPairs: number;
  years: { year: number; share: number; pairs: number; amount: number }[];
  contractAmount: number;
  firstOrderPairs: number;
  firstOrderAmount: number;
  deposit: number;
  resaleTurnover: number;
  distributorMargin: number;
  marginRate: number;
}

/** Proposition commerciale d'un pays. Paires arrondies à l'unité supérieure ; première commande = année 1 (avec le minimum). */
export function computeProposal(c: MarketCountry, s: ProposalSettings): Proposal {
  const forces = totalForces(c);
  const potential = Math.round(forces * s.potentialRate);
  const rawContract = forces * s.contractRate;
  const shares = s.yearSplit;
  const years = shares.map((share, i) => {
    let pairs = Math.ceil((rawContract * share) / 100);
    if (i === 0) pairs = Math.max(pairs, s.minFirstOrder);
    return { year: i + 1, share, pairs, amount: pairs * s.distributorPrice };
  });
  const contractPairs = years.reduce((t, y) => t + y.pairs, 0);
  const contractAmount = contractPairs * s.distributorPrice;
  const firstOrderPairs = years[0].pairs;
  const firstOrderAmount = years[0].amount;
  const resaleTurnover = contractPairs * s.resalePrice;
  const distributorMargin = contractPairs * (s.resalePrice - s.distributorPrice);
  return {
    forces,
    potential,
    contractPairs,
    years,
    contractAmount,
    firstOrderPairs,
    firstOrderAmount,
    deposit: Math.round(firstOrderAmount * s.depositRate),
    resaleTurnover,
    distributorMargin,
    marginRate: s.resalePrice > 0 ? (s.resalePrice - s.distributorPrice) / s.resalePrice : 0,
  };
}

// « local » = la langue du pays (3ᵉ langue). Pour tout ce qui est purement technique (format des
// nombres, repli d'un libellé manquant), « local » se comporte comme l'anglais ; le contenu et les
// étiquettes traduits sont, eux, fournis à part (version « local » de l'analyse / du dossier).
export type Lang = "fr" | "en" | "local";

export const fmtNumber = (n: number, lang: Lang) => Math.round(n).toLocaleString(lang === "fr" ? "fr-FR" : "en-GB");
export const fmtEuro = (n: number, lang: Lang) =>
  n.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });

/** Noms de continents (tels qu'écrits dans la fiche) en anglais. */
export const CONTINENT_EN: Record<string, string> = {
  Afrique: "Africa",
  Asie: "Asia",
  Europe: "Europe",
  "Amérique du Nord": "North America",
  "Amérique du Sud": "South America",
  Océanie: "Oceania",
};

/** Textes du dossier. Faits produit issus des documents validés de Netforce (one-pager G.I.E, plateforme de marque). */
export const TEXTS = {
  fr: {
    docTitle: "Proposition de partenariat",
    preparedFor: "Préparée pour",
    date: "Date",
    confidential: "Document confidentiel — ne pas diffuser",
    visionTitle: "Netforce et le G.I.E",
    visionLead:
      "Entre l'inaction qui met l'agent en danger et la force qui blesse de façon irréversible, il n'existait rien. Netforce a conçu le G.I.E — Gant à Impulsion Électrique — pour combler ce vide : maîtriser une menace au contact, sans projectile, sans recours au létal.",
    facts: [
      ["Premier gant à impulsion électrique au monde", "Deux brevets PCT, protection dans plus de 100 pays"],
      ["Zone AC-3 · 27 mA · impulsion de 2 s max", "Neutralisation temporaire, sans dommage permanent"],
      ["Deux modes : dissuasion et contact", "Arc visible et audible avant le contact, impulsion localisée au contact"],
      ["Conçu, breveté et fabriqué en France", "Contrôle individuel de chaque unité, certification CE"],
    ],
    visionClose:
      "Notre ambition : faire du G.I.E le standard des forces intermédiaires au contact, avec un distributeur de référence dans chaque pays.",
    marketTitle: "Le marché",
    marketLead: (country: string) => `Les forces de sûreté de ${country} et le potentiel du G.I.E.`,
    population: "Population",
    police: "Forces de l'ordre",
    military: "Militaires",
    security: "Agents de sécurité",
    forces: "Total des forces de sûreté",
    potential: "Potentiel marché (paires)",
    potentialNote: (rate: number) => `${Math.round(rate * 100)} % des forces de sûreté équipées`,
    crime: "Indice de criminalité",
    safety: "Indice de sécurité",
    offerTitle: "Proposition commerciale",
    offerLead: (years: number) =>
      `Un contrat de distribution sur 3 ans, avec l'exclusivité territoriale pendant ${years} an${years > 1 ? "s" : ""}, et une montée en volume progressive.`,
    year: "Année",
    share: "Part du contrat",
    pairs: "Paires",
    amount: "Montant d'achat",
    total: "Total sur 3 ans",
    firstOrder: "Première commande (année 1)",
    deposit: (rate: number) => `Acompte à la commande (${Math.round(rate * 100)} %)`,
    unitPrice: "Prix d'achat distributeur",
    resalePrice: "Prix de revente conseillé",
    perPair: "par paire",
    turnover: "Chiffre d'affaires distributeur sur 3 ans",
    margin: "Marge brute distributeur sur 3 ans",
    marginRate: "soit une marge de",
    basis: (rate: number) => `Contrat calculé sur ${Math.round(rate * 100 * 10) / 10} % des forces de sûreté du pays, en paires de gants.`,
    supportTitle: "Ce que Netforce vous apporte",
    support: [
      "Exclusivité territoriale et transfert des demandes reçues de votre zone",
      "Formation technique et commerciale de vos équipes",
      "Kit marketing complet (brochures, vidéos, certifications)",
      "Invitation sur nos salons internationaux",
      "Référencement officiel Netforce et accompagnement trimestriel",
    ],
    stepsTitle: "Prochaines étapes",
    steps: [
      "Échange de présentation et accord de confidentialité (NDA)",
      "Validation des conditions et signature du contrat de distribution",
      "Première commande et versement de l'acompte",
      "Livraison, contrôle final et formation sur place",
    ],
    disclaimer:
      "Proposition indicative établie à partir de données publiques sur les effectifs du pays. Les conditions définitives (volumes, prix, exclusivité, autorisations d'export et d'import) sont fixées par le contrat de distribution.",
    contact: "Contact",
    optionsTitle: "Options",
    optionsLead: "En complément du contrat, les options suivantes vous sont proposées.",
    option: "Option",
    price: "Prix",
    over3: "Sur 3 ans",
    flat: "forfait",
    included: "Inclus",
  },
  en: {
    docTitle: "Partnership proposal",
    preparedFor: "Prepared for",
    date: "Date",
    confidential: "Confidential — not for distribution",
    visionTitle: "Netforce and the E-StunGlove",
    visionLead:
      "Between inaction that puts officers at risk and force that causes irreversible harm, there was nothing. Netforce designed the E-StunGlove (G.I.E, electric impulse glove) to fill that gap: control a threat at contact range, with no projectile and no lethal force.",
    facts: [
      ["The world's first electric impulse glove", "Two PCT patents, protection in more than 100 countries"],
      ["AC-3 zone · 27 mA · 2-second max impulse", "Temporary neutralisation, no permanent damage"],
      ["Two modes: deterrence and contact", "Visible and audible arc before contact, localised impulse on contact"],
      ["Designed, patented and made in France", "Every unit individually tested, CE certified"],
    ],
    visionClose: "Our ambition: make the E-StunGlove the standard for intermediate force at contact range, with a reference distributor in every country.",
    marketTitle: "The market",
    marketLead: (country: string) => `${country}: security forces and E-StunGlove potential.`,
    population: "Population",
    police: "Law enforcement",
    military: "Military",
    security: "Private security staff",
    forces: "Total security forces",
    potential: "Market potential (pairs)",
    potentialNote: (rate: number) => `${Math.round(rate * 100)}% of security forces equipped`,
    crime: "Crime index",
    safety: "Safety index",
    offerTitle: "Commercial proposal",
    offerLead: (years: number) =>
      `A 3-year distribution agreement with territorial exclusivity for ${years} year${years > 1 ? "s" : ""}, and a progressive volume ramp-up.`,
    year: "Year",
    share: "Share of contract",
    pairs: "Pairs",
    amount: "Purchase amount",
    total: "3-year total",
    firstOrder: "First order (year 1)",
    deposit: (rate: number) => `Deposit with order (${Math.round(rate * 100)}%)`,
    unitPrice: "Distributor purchase price",
    resalePrice: "Recommended resale price",
    perPair: "per pair",
    turnover: "Distributor 3-year revenue",
    margin: "Distributor 3-year gross margin",
    marginRate: "a margin of",
    basis: (rate: number) => `Contract based on ${Math.round(rate * 100 * 10) / 10}% of the country's security forces, in pairs of gloves.`,
    supportTitle: "What Netforce provides",
    support: [
      "Territorial exclusivity and transfer of all enquiries from your territory",
      "Technical and sales training for your teams",
      "Full marketing kit (brochures, videos, certifications)",
      "Invitations to our international trade shows",
      "Official Netforce listing and quarterly support",
    ],
    stepsTitle: "Next steps",
    steps: [
      "Introductory call and non-disclosure agreement (NDA)",
      "Agreement on terms and signature of the distribution contract",
      "First order and deposit payment",
      "Delivery, final inspection and on-site training",
    ],
    disclaimer:
      "Indicative proposal based on public data on the country's security workforce. Final terms (volumes, prices, exclusivity, export and import authorisations) are set by the distribution agreement.",
    contact: "Contact",
    optionsTitle: "Options",
    optionsLead: "In addition to the agreement, the following options are available to you.",
    option: "Option",
    price: "Price",
    over3: "Over 3 years",
    flat: "one-off",
    included: "Included",
  },
};

// --- 3ᵉ langue (langue du pays) pour la proposition commerciale ---
// Même principe que pour l'analyse 360° : on part de l'anglais mis à plat (TEXTS.en), on fait traduire
// ce dictionnaire dans la langue du pays, puis buildLocalProposalChrome reconstruit la forme de TEXTS.en
// (fonctions calculées avec les chiffres vivants, listes redécoupées). Repli sur l'anglais si une
// étiquette manque. Les chiffres restent toujours calculés par le CRM.
const CHROME_LINE = "\n";
const CHROME_FACT = " :: ";

/** Dictionnaire anglais à plat de TEXTS : chaînes, gabarits à trous ({country} {rate} {years}) et listes (lignes séparées par des retours). */
export const TEXTS_TPL_EN: Record<string, string> = {
  docTitle: "Partnership proposal",
  preparedFor: "Prepared for",
  date: "Date",
  confidential: "Confidential — not for distribution",
  tagline: "HIGH-TECH TACTICAL GLOVE",
  visionTitle: "Netforce and the E-StunGlove",
  visionLead:
    "Between inaction that puts officers at risk and force that causes irreversible harm, there was nothing. Netforce designed the E-StunGlove (G.I.E, electric impulse glove) to fill that gap: control a threat at contact range, with no projectile and no lethal force.",
  facts: TEXTS.en.facts.map(([a, b]) => `${a}${CHROME_FACT}${b}`).join(CHROME_LINE),
  visionClose: "Our ambition: make the E-StunGlove the standard for intermediate force at contact range, with a reference distributor in every country.",
  marketTitle: "The market",
  marketLead: "{country}: security forces and E-StunGlove potential.",
  population: "Population",
  police: "Law enforcement",
  military: "Military",
  security: "Private security staff",
  forces: "Total security forces",
  potential: "Market potential (pairs)",
  potentialNote: "{rate}% of security forces equipped",
  crime: "Crime index",
  safety: "Safety index",
  offerTitle: "Commercial proposal",
  offerLead: "A 3-year distribution agreement with territorial exclusivity for {years} years, and a progressive volume ramp-up.",
  year: "Year",
  share: "Share of contract",
  pairs: "Pairs",
  amount: "Purchase amount",
  total: "3-year total",
  firstOrder: "First order (year 1)",
  deposit: "Deposit with order ({rate}%)",
  unitPrice: "Distributor purchase price",
  resalePrice: "Recommended resale price",
  perPair: "per pair",
  turnover: "Distributor 3-year revenue",
  margin: "Distributor 3-year gross margin",
  marginRate: "a margin of",
  basis: "Contract based on {rate}% of the country's security forces, in pairs of gloves.",
  supportTitle: "What Netforce provides",
  support: TEXTS.en.support.join(CHROME_LINE),
  stepsTitle: "Next steps",
  steps: TEXTS.en.steps.join(CHROME_LINE),
  disclaimer: TEXTS.en.disclaimer,
  contact: "Contact",
  optionsTitle: "Options",
  optionsLead: "In addition to the agreement, the following options are available to you.",
  option: "Option",
  price: "Price",
  over3: "Over 3 years",
  flat: "one-off",
  included: "Included",
};

/** Nettoie un dictionnaire d'étiquettes 3ᵉ langue de la proposition (clés connues, textes bornés). */
export function cleanProposalChrome(raw: unknown): Record<string, string> {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const k of Object.keys(TEXTS_TPL_EN)) {
    const v = r[k];
    if (typeof v === "string" && v.trim()) out[k] = v.replace(/\r/g, "").trim().slice(0, 3000);
  }
  return out;
}

const fillProp = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`);
const splitLines = (s: string) => s.split(CHROME_LINE).map((x) => x.trim()).filter(Boolean);

/** Chrome (étiquettes) de la proposition dans la 3ᵉ langue, de la même forme que TEXTS.en. Repli EN si manquant. */
export function buildLocalProposalChrome(flat: Record<string, string> | null | undefined): typeof TEXTS.en {
  const g = (k: string) => (flat && flat[k]) || TEXTS_TPL_EN[k] || "";
  const factsRaw = (flat && flat.facts) || TEXTS_TPL_EN.facts;
  const facts = splitLines(factsRaw).map((l) => {
    const parts = l.split(CHROME_FACT);
    return parts.length >= 2 ? [parts[0].trim(), parts.slice(1).join(CHROME_FACT).trim()] : [l, ""];
  });
  const support = splitLines((flat && flat.support) || TEXTS_TPL_EN.support);
  const steps = splitLines((flat && flat.steps) || TEXTS_TPL_EN.steps);
  return {
    docTitle: g("docTitle"),
    preparedFor: g("preparedFor"),
    date: g("date"),
    confidential: g("confidential"),
    visionTitle: g("visionTitle"),
    visionLead: g("visionLead"),
    facts: facts.length ? facts : TEXTS.en.facts,
    visionClose: g("visionClose"),
    marketTitle: g("marketTitle"),
    marketLead: (country: string) => fillProp(g("marketLead"), { country }),
    population: g("population"),
    police: g("police"),
    military: g("military"),
    security: g("security"),
    forces: g("forces"),
    potential: g("potential"),
    potentialNote: (rate: number) => fillProp(g("potentialNote"), { rate: String(Math.round(rate * 100)) }),
    crime: g("crime"),
    safety: g("safety"),
    offerTitle: g("offerTitle"),
    offerLead: (years: number) => fillProp(g("offerLead"), { years: String(years) }),
    year: g("year"),
    share: g("share"),
    pairs: g("pairs"),
    amount: g("amount"),
    total: g("total"),
    firstOrder: g("firstOrder"),
    deposit: (rate: number) => fillProp(g("deposit"), { rate: String(Math.round(rate * 100)) }),
    unitPrice: g("unitPrice"),
    resalePrice: g("resalePrice"),
    perPair: g("perPair"),
    turnover: g("turnover"),
    margin: g("margin"),
    marginRate: g("marginRate"),
    basis: (rate: number) => fillProp(g("basis"), { rate: String(Math.round(rate * 100 * 10) / 10) }),
    supportTitle: g("supportTitle"),
    support: support.length ? support : TEXTS.en.support,
    stepsTitle: g("stepsTitle"),
    steps: steps.length ? steps : TEXTS.en.steps,
    disclaimer: g("disclaimer"),
    contact: g("contact"),
    optionsTitle: g("optionsTitle"),
    optionsLead: g("optionsLead"),
    option: g("option"),
    price: g("price"),
    over3: g("over3"),
    flat: g("flat"),
    included: g("included"),
  };
}

// --- Nom du pays dans la langue du dossier ---
// La fiche est en français (avec quelques noms anglais) : on retrouve le code ISO du pays pour l'écrire
// correctement en anglais (« China ») comme en français (« Inde » pour « India »).

/** Pays que la reconnaissance automatique ne trouve pas (orthographe de la fiche). */
const ISO_BY_ID: Record<string, string> = {
  "brunei-darussalam": "BN",
  "cabo-verde": "CV",
  centrafrique: "CF",
  congo: "CG",
  "congo-rdc": "CD",
  "el-salvador": "SV",
  india: "IN",
  iraq: "IQ",
  kirghizistan: "KG",
  "republique-arabe-syrienne": "SY",
  "republique-tcheque": "CZ",
  "saint-siege-vatican": "VA",
  "south-korea": "KR",
  tawain: "TW",
  usa: "US",
};

/** Noms retenus quand celui d'Intl ne convient pas à un document commercial. */
const NAME_OVERRIDE: Record<"fr" | "en", Record<string, string>> = {
  en: { CD: "DR Congo", CG: "Republic of the Congo", MM: "Myanmar", US: "United States", CZ: "Czech Republic" },
  fr: { CD: "République démocratique du Congo", CG: "République du Congo", US: "États-Unis", CZ: "République tchèque", VA: "Vatican" },
};

const normName = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");

let frIndex: Map<string, string> | null = null;
function isoFromFrenchName(name: string): string | null {
  if (!frIndex) {
    frIndex = new Map();
    try {
      const fr = new Intl.DisplayNames("fr", { type: "region" });
      const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
      for (const a of A)
        for (const b of A) {
          const code = a + b;
          // Codes périmés (UK, SU, HV…) : Intl les remplace par le code actuel, on les ignore.
          try {
            if (Intl.getCanonicalLocales(`und-${code}`)[0] !== `und-${code}`) continue;
          } catch {
            continue;
          }
          let n: string | undefined;
          try {
            n = fr.of(code);
          } catch {
            continue;
          }
          if (n && n !== code && !frIndex.has(normName(n))) frIndex.set(normName(n), code);
        }
    } catch {
      /* Intl sans noms de pays : on garde le nom de la fiche */
    }
  }
  return frIndex.get(normName(name)) ?? null;
}

/** Code ISO 3166 du pays de la fiche, ou null s'il n'est pas reconnu (ex. « USA Weapon Store market »). */
export function countryIso(c: Pick<MarketCountry, "id" | "name">): string | null {
  return ISO_BY_ID[c.id] ?? isoFromFrenchName(c.name);
}

/** Nom du pays dans la langue du dossier (celui de la fiche si le pays n'est pas reconnu). */
export function countryName(c: Pick<MarketCountry, "id" | "name">, lang: Lang): string {
  // La 3ᵉ langue n'a pas de table de noms dédiée : on retombe sur l'anglais (nom neutre).
  const L = lang === "local" ? "en" : lang;
  const iso = countryIso(c);
  if (!iso) return c.name;
  const o = NAME_OVERRIDE[L][iso];
  if (o) return o;
  // En français, la fiche fait foi sauf pour les noms écrits en anglais (India, Iraq, South Korea…).
  if (L === "fr" && !ISO_BY_ID[c.id]) return c.name;
  try {
    const n = new Intl.DisplayNames(L, { type: "region" }).of(iso);
    return n && n !== iso ? n.replace(/ & /g, " and ") : c.name;
  } catch {
    return c.name;
  }
}

// --- Fichier de mise à jour (feuille « Mise à jour ») ---
// Une ligne par chiffre : Pays | Donnée | Ancienne valeur | Nouvelle valeur | Écart | Source | Appliquer (Oui / Non).

export interface UpdateRow {
  id: string;
  field: DataField;
  value: number;
  source: string;
}

/** Lit la feuille « Mise à jour » ; seules les lignes « Appliquer = Oui » sont gardées. */
export function parseUpdateSheet(rows: unknown[][]): { updates: UpdateRow[]; skipped: number } {
  const hi = rows.findIndex((r) => r.some((c) => /^pays$/.test(norm(c))) && r.some((c) => /^donnee$/.test(norm(c))));
  if (hi < 0) throw new Error("Feuille « Mise à jour » : colonnes « Pays » et « Donnée » introuvables.");
  const head = rows[hi].map(norm);
  const col = (re: RegExp) => head.findIndex((h) => re.test(h));
  const c = { name: col(/^pays$/), field: col(/^donnee$/), value: col(/^nouvelle valeur/), source: col(/^source/), apply: col(/^appliquer/) };
  if (c.value < 0) throw new Error("Feuille « Mise à jour » : colonne « Nouvelle valeur » introuvable.");
  const byLabel = new Map(DATA_FIELDS.map((f) => [norm(f.label), f]));
  const updates: UpdateRow[] = [];
  let skipped = 0;
  for (const r of rows.slice(hi + 1)) {
    const name = String(r[c.name] ?? "").replace(/\s+/g, " ").trim();
    if (!name) continue;
    const f = byLabel.get(norm(r[c.field]));
    const value = f?.index ? index100(r[c.value]) : num(r[c.value]);
    const apply = c.apply < 0 || /^(oui|yes|o|y|x|1)$/.test(norm(r[c.apply]));
    if (!f || value === null || value < 0 || !apply) {
      skipped++;
      continue;
    }
    updates.push({ id: slug(name), field: f.key, value, source: String(r[c.source] ?? "").trim().slice(0, 160) });
  }
  return { updates, skipped };
}

/** Regroupe les lignes par pays, au format attendu par PATCH /api/pays. */
export function groupUpdates(rows: UpdateRow[]) {
  const m = new Map<string, { id: string; values: Partial<Record<DataField, number>>; sources: Partial<Record<DataField, string>> }>();
  for (const r of rows) {
    const g = m.get(r.id) ?? { id: r.id, values: {}, sources: {} };
    g.values[r.field] = r.value;
    if (r.source) g.sources[r.field] = r.source;
    m.set(r.id, g);
  }
  return [...m.values()];
}
