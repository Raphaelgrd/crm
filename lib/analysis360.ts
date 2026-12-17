// Analyse de marché 360° par pays (modèle Netforce v5) : structure commune, calculs et libellés FR / EN.
// Le contenu (segments, réglementation, décideurs…) vient de la recherche (Claude + web) ou d'une version initiale
// rédigée à la main. Les projections et le score sont toujours recalculés ici, avec les prix des réglages du CRM.

import type { Lang, ProposalSettings } from "./distributorProposal";

export type AccessStatus = "open" | "conditional" | "closed" | "evaluate";
export const SCORE_KEYS = ["market", "regulatory", "commercial", "context", "differentiation", "solvency"] as const;
export type ScoreKey = (typeof SCORE_KEYS)[number];
/** Pondérations du score (modèle v5). */
export const SCORE_WEIGHTS: Record<ScoreKey, number> = { market: 25, regulatory: 25, commercial: 15, context: 15, differentiation: 10, solvency: 10 };

/** Une version linguistique de l'analyse. */
export interface Analysis360 {
  /**
   * Textes fixes du modèle remplacés à la main (titres, en-têtes de colonnes, mentions…),
   * par identifiant (« s1 », « field », « crit_market »…). Absent : texte du modèle.
   */
  labels?: Record<string, string>;
  /** Nom du pays tel qu'il apparaît sur la couverture. */
  country: string;
  /** Territoire précis (ex. « Émirats arabes unis — focus Dubaï »). */
  territory: string;
  /** Sous-titre du bandeau « population sécurité » (ex. « Forces de l'ordre + pénitentiaire »). */
  baseLabel: string;
  segments: {
    name: string;
    headcount: number | null;
    /** « ≈ », « > » ou vide. */
    qualifier: string;
    source: string;
    /** Compté dans le scénario ajusté (segment accessible sans changement de texte). */
    accessible: boolean;
  }[];
  baseNote: string;
  phases: { phase: string; timing: string; targets: string; objective: string }[];
  competitors: { name: string; presence: string; price: string; positioning: string }[];
  advantages: { argument: string; detail: string; impact: string }[];
  complementarity: string;
  regulatory: {
    intro: string;
    classification: string;
    qa: { question: string; answer: string }[];
    operationalUse: string;
    keyPoint: string;
    access: { segment: string; status: AccessStatus; conditions: string }[];
    pathway: { step: string; content: string; timeline: string }[];
    pathwayNote: string;
  };
  customs: { parameter: string; analysis: string }[];
  decisionMakers: { stakeholder: string; role: string; access: string }[];
  procurement: string;
  budgetCycle: string;
  exhibitions: string;
  attention: { point: string; nature: string; action: string }[];
  accelerators: { factor: string; impact: string }[];
  scores: Record<ScoreKey, { score: number; rationale: string }>;
  recommendation: string;
  conclusion: string[];
  sources: { text: string; url?: string }[];
}

/** Document enregistré par pays (collection « marketAnalyses », identifiant = celui du pays). */
export interface Analysis360Doc {
  countryId: string;
  iso: string;
  fr: Analysis360 | null;
  en: Analysis360 | null;
  /** 3ᵉ langue : version traduite dans la langue du pays (contenu). */
  local?: Analysis360 | null;
  /** Étiquettes fixes du modèle (titres, en-têtes, phrases calculées à trous) traduites dans la 3ᵉ langue. */
  localChrome?: Record<string, string> | null;
  /** Code ISO 639-1 de la 3ᵉ langue (ex. « es », « vi », « ar »). */
  localLang?: string;
  /** Nom de la 3ᵉ langue dans sa propre écriture (ex. « Español », « Tiếng Việt », « العربية »). */
  localName?: string;
  /** La version anglaise est plus ancienne que la française (traduction à refaire). */
  enStale?: boolean;
  /** La 3ᵉ langue est plus ancienne que la française (traduction à refaire). */
  localStale?: boolean;
  updatedAt: string;
  updatedBy: string;
  /** Ce qui a changé à la dernière mise à jour (français). */
  changeSummary?: string;
  model?: string;
  searches?: number;
  history?: { at: string; by: string; summary: string }[];
  /** Version initiale fournie avec le CRM (pas encore mise à jour par Claude). */
  seed?: boolean;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
const str = (v: unknown, max = 1200) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const arr = <T>(v: unknown, max: number, f: (x: Record<string, unknown>) => T | null): T[] =>
  Array.isArray(v) ? v.slice(0, max).map((x) => (x && typeof x === "object" ? f(x as Record<string, unknown>) : null)).filter((x): x is T => x !== null) : [];
const STATUSES: AccessStatus[] = ["open", "conditional", "closed", "evaluate"];

/** Analyse lue (base, réponse de Claude) : nettoyée et bornée. Lève une erreur si l'essentiel manque. */
export function cleanAnalysis(raw: unknown): Analysis360 {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const reg = (r.regulatory && typeof r.regulatory === "object" ? r.regulatory : {}) as Record<string, unknown>;
  const sc = (r.scores && typeof r.scores === "object" ? r.scores : {}) as Record<string, unknown>;
  const scores = Object.fromEntries(
    SCORE_KEYS.map((k) => {
      const s = (sc[k] && typeof sc[k] === "object" ? sc[k] : {}) as Record<string, unknown>;
      const v = Number(s.score);
      return [k, { score: Number.isFinite(v) ? Math.min(5, Math.max(0, Math.round(v * 10) / 10)) : 0, rationale: str(s.rationale, 400) }];
    }),
  ) as Analysis360["scores"];
  const a: Analysis360 = {
    country: str(r.country, 80),
    territory: str(r.territory, 160),
    baseLabel: str(r.baseLabel, 120),
    segments: arr(r.segments, 14, (s) => {
      const name = str(s.name, 120);
      return name ? { name, headcount: num(s.headcount), qualifier: ["≈", ">", "<", ""].includes(String(s.qualifier ?? "")) ? String(s.qualifier ?? "") : "", source: str(s.source, 240), accessible: s.accessible === true } : null;
    }),
    baseNote: str(r.baseNote, 800),
    phases: arr(r.phases, 5, (p) => ({ phase: str(p.phase, 40), timing: str(p.timing, 40), targets: str(p.targets, 400), objective: str(p.objective, 400) })),
    competitors: arr(r.competitors, 8, (c) => (str(c.name) ? { name: str(c.name, 120), presence: str(c.presence, 300), price: str(c.price, 240), positioning: str(c.positioning, 240) } : null)),
    advantages: arr(r.advantages, 10, (c) => (str(c.argument) ? { argument: str(c.argument, 120), detail: str(c.detail, 300), impact: str(c.impact, 240) } : null)),
    complementarity: str(r.complementarity, 600),
    regulatory: {
      intro: str(reg.intro, 600),
      classification: str(reg.classification, 2000),
      qa: arr(reg.qa, 8, (q) => (str(q.question) ? { question: str(q.question, 200), answer: str(q.answer, 700) } : null)),
      operationalUse: str(reg.operationalUse, 2000),
      keyPoint: str(reg.keyPoint, 800),
      access: arr(reg.access, 14, (x) =>
        str(x.segment) ? { segment: str(x.segment, 120), status: STATUSES.includes(x.status as AccessStatus) ? (x.status as AccessStatus) : "evaluate", conditions: str(x.conditions, 400) } : null,
      ),
      pathway: arr(reg.pathway, 8, (x) => (str(x.step) ? { step: str(x.step, 120), content: str(x.content, 500), timeline: str(x.timeline, 80) } : null)),
      pathwayNote: str(reg.pathwayNote, 600),
    },
    customs: arr(r.customs, 10, (x) => (str(x.parameter) ? { parameter: str(x.parameter, 120), analysis: str(x.analysis, 700) } : null)),
    decisionMakers: arr(r.decisionMakers, 14, (x) => (str(x.stakeholder) ? { stakeholder: str(x.stakeholder, 160), role: str(x.role, 300), access: str(x.access, 300) } : null)),
    procurement: str(r.procurement, 1200),
    budgetCycle: str(r.budgetCycle, 800),
    exhibitions: str(r.exhibitions, 600),
    attention: arr(r.attention, 12, (x) => (str(x.point) ? { point: str(x.point, 200), nature: str(x.nature, 80), action: str(x.action, 400) } : null)),
    accelerators: arr(r.accelerators, 10, (x) => (str(x.factor) ? { factor: str(x.factor, 240), impact: str(x.impact, 400) } : null)),
    scores,
    recommendation: str(r.recommendation, 120),
    conclusion: arr(r.conclusion, 6, (x) => (typeof x === "string" ? x : null)).map((x) => String(x).trim().slice(0, 1500)).filter(Boolean),
    sources: arr(r.sources, 40, (x) => (str(x.text) ? { text: str(x.text, 300), url: str(x.url, 400) || undefined } : null)),
  };
  // Les chaînes du tableau « conclusion » arrivent telles quelles (pas d'objet).
  if (Array.isArray(r.conclusion)) a.conclusion = r.conclusion.filter((x) => typeof x === "string").slice(0, 6).map((x) => String(x).trim().slice(0, 1500)).filter(Boolean);
  const labels = Object.fromEntries(
    Object.entries(r.labels && typeof r.labels === "object" && !Array.isArray(r.labels) ? (r.labels as Record<string, unknown>) : {})
      .filter(([k, v]) => /^[A-Za-z0-9_]{1,40}$/.test(k) && typeof v === "string" && v.trim())
      .slice(0, 200)
      .map(([k, v]) => [k, String(v).trim().slice(0, 1200)]),
  );
  if (Object.keys(labels).length) a.labels = labels;
  if (!a.country || !a.segments.length) throw new Error("Analyse incomplète (pays ou segments manquants).");
  return a;
}

// --- Calculs (toujours refaits ici, jamais pris dans le texte) ---

export interface Projection {
  base: number;
  units: number;
  years: { year: number; share: number; units: number; revenue: number; purchase: number; margin: number }[];
  revenue: number;
  purchase: number;
  margin: number;
}

/** Pénétration (10 % par défaut) répartie sur 3 ans selon les réglages, au prix de revente et au prix Netforce. */
export function project(base: number, s: ProposalSettings): Projection {
  const units = Math.round(base * s.potentialRate);
  const split = s.yearSplit;
  const ys = [0, 1].map((i) => Math.round((units * split[i]) / 100));
  ys.push(units - ys[0] - ys[1]);
  const years = ys.map((u, i) => ({
    year: i + 1,
    share: split[i],
    units: u,
    revenue: u * s.resalePrice,
    purchase: u * s.distributorPrice,
    margin: u * (s.resalePrice - s.distributorPrice),
  }));
  return { base, units, years, revenue: units * s.resalePrice, purchase: units * s.distributorPrice, margin: units * (s.resalePrice - s.distributorPrice) };
}

export const baseTotal = (a: Analysis360, onlyAccessible = false) =>
  a.segments.filter((x) => !onlyAccessible || x.accessible).reduce((t, x) => t + (x.headcount ?? 0), 0);

export function globalScore(a: Analysis360) {
  return Math.round(SCORE_KEYS.reduce((t, k) => t + (SCORE_WEIGHTS[k] / 100) * a.scores[k].score, 0) * 100) / 100;
}

/** Classement d'après le score : ≥ 4 « High volume », ≥ 3 « Priorité sous condition », sinon « Opportuniste ». */
export function scoreClass(score: number, lang: Lang) {
  if (score >= 4) return lang === "fr" ? "HIGH VOLUME — score ≥ 4,0" : "HIGH VOLUME — Score ≥ 4.0";
  if (score >= 3) return lang === "fr" ? "PRIORITÉ SOUS CONDITION — score de 3,0 à 3,9" : "CONDITIONAL PRIORITY — Score 3.0 to 3.9";
  return lang === "fr" ? "OPPORTUNISTE — score < 3,0" : "OPPORTUNISTIC — Score < 3.0";
}

// --- Libellés ---

export const L360 = {
  fr: {
    title: "ANALYSE DE MARCHÉ 360°",
    product: "Gant à Impulsion Électrique (G.I.E)",
    field: "Champ",
    details: "Détails",
    territory: "Territoire",
    date: "Date",
    recipient: "Destinataire",
    recipientValue: "Partenaire distributeur (revue multi-territoires) — document confidentiel",
    distribution: "Diffusion",
    distributionValue: "Confidentiel — Netforce — Diffusion restreinte",
    s1: "1. VUE D'ENSEMBLE DU MARCHÉ ET PROJECTIONS COMMERCIALES",
    kBase: "Population sécurité totale",
    kUnits: "Potentiel de marché",
    kUnitsSub: "Unités sur 3 ans",
    kRevenue: "CA distributeur (3 ans)",
    kMargin: "Marge brute (3 ans)",
    atPair: (p: string) => `À ${p} la paire`,
    s11: (c: string) => `1.1 Base de marché — ${c}`,
    segment: "Segment",
    headcount: "Effectif estimé",
    source: "Source",
    totalBase: "Base de marché totale",
    totalBaseSrc: "Netforce — compilation des sources publiées",
    s12: (r: number) => `1.2 Projection commerciale — pénétration de ${r} % sur 3 ans`,
    s12Lead: (r: number, split: string, sell: string, buy: string) =>
      `Hypothèse : ${r} % de la base totale sur 3 ans, phasés ${split}. Prix de revente de ${sell} la paire, prix d'achat Netforce de ${buy} départ usine (EXW).`,
    year: "Année",
    phasing: "Phasage",
    units: "Unités cibles",
    revenue: (p: string) => `CA distributeur (${p})`,
    purchase: (p: string) => `Achat Netforce (${p})`,
    margin: "Marge brute théorique",
    total3: "TOTAL 3 ANS",
    marginNote: (sell: string, buy: string) =>
      `Marge brute théorique = prix de vente ${sell} − prix d'achat Netforce ${buy} EXW. Paiements à Netforce en euros. Logistique, droits et taxes locales à intégrer par le distributeur.`,
    s13: "1.3 Scénario ajusté — segments accessibles sans changement de texte",
    s13Lead: (n: string) => `Base retenue : segments ouverts ou ouverts sous condition administrative, soit ${n} agents. Même hypothèse de pénétration.`,
    s14: "1.4 Phasage de déploiement recommandé",
    phase: "Phase",
    timing: "Calendrier",
    targets: "Cibles prioritaires",
    objective: "Objectif",
    s2: "2. PAYSAGE CONCURRENTIEL ET DIFFÉRENCIATION DU G.I.E",
    competitor: "Concurrent",
    presence: (c: string) => `Présence (${c})`,
    price: "Prix estimé",
    positioning: "Positionnement",
    advTitle: "Avantages concurrentiels décisifs du G.I.E",
    argument: "Argument",
    detail: "Détail",
    impact: "Impact",
    s3: (c: string) => `3. ANALYSE RÉGLEMENTAIRE — STATUT JURIDIQUE DU G.I.E (${c.toUpperCase()})`,
    s31: "3.1 Classement du produit — importation et vente",
    question: "Question",
    assessment: "Évaluation",
    s32: "3.2 Usage opérationnel par les forces de l'ordre",
    keyPoint: "POINT CLÉ :",
    s33: "3.3 Accès au marché par segment",
    access: "Accès",
    legal: "Base légale / conditions",
    status: { open: "OUVERT", conditional: "SOUS CONDITION", closed: "FERMÉ", evaluate: "À ÉVALUER" } as Record<AccessStatus, string>,
    s34: "3.4 Parcours d'homologation",
    step: "Étape",
    content: "Contenu",
    timeline: "Délai estimé",
    s4: "4. RÉGIME DOUANIER ET D'IMPORTATION",
    parameter: "Paramètre",
    analysis: "Analyse",
    s5: "5. DÉCIDEURS CLÉS",
    stakeholder: "Acteur",
    role: "Rôle",
    approach: "Accès recommandé",
    procurement: "Cadre d'achat :",
    budget: "Cycle budgétaire :",
    shows: "Salons clés :",
    s6: "6. POINTS D'ATTENTION",
    point: "Point",
    nature: "Nature",
    action: "Action recommandée",
    s7: "7. ACCÉLÉRATEURS DE LA DEMANDE",
    factor: "Facteur",
    factorImpact: "Impact sur le marché du G.I.E",
    s8: "8. SCORE STRATÉGIQUE GLOBAL",
    criterion: "Critère",
    weight: "Pondération",
    score5: "Note /5",
    weighted: "Pondéré",
    rationale: "Justification",
    global: "SCORE GLOBAL",
    classification: "Classement :",
    criteria: {
      market: "Potentiel de marché",
      regulatory: "Accessibilité réglementaire",
      commercial: "Faisabilité commerciale",
      context: "Contexte et demande",
      differentiation: "Différenciation concurrentielle",
      solvency: "Solvabilité et paiement",
    } as Record<ScoreKey, string>,
    s9: "8. CONCLUSION",
    recommendation: "RECOMMANDATION :",
    s10: "9. SOURCES ET RÉFÉRENCES",
    ref: "Réf.",
    footer: "Confidentiel — Netforce — Diffusion restreinte — Analyse de marché 360° v5",
    updated: "Mise à jour",
  },
  en: {
    title: "360° MARKET ANALYSIS",
    product: "Impulse Electric Glove (IEG)",
    field: "Field",
    details: "Details",
    territory: "Territory",
    date: "Date",
    recipient: "Recipient",
    recipientValue: "Distribution partner (multi-territory review) — confidential document",
    distribution: "Distribution",
    distributionValue: "Confidential — Netforce — Restricted Circulation",
    s1: "1. MARKET OVERVIEW AND COMMERCIAL PROJECTIONS",
    kBase: "Total security population",
    kUnits: "Market potential",
    kUnitsSub: "Units over 3 years",
    kRevenue: "Distributor revenue (3 yrs)",
    kMargin: "Gross margin (3 yrs)",
    atPair: (p: string) => `At ${p}/pair`,
    s11: (c: string) => `1.1 Market Base — ${c}`,
    segment: "Segment",
    headcount: "Estimated Headcount",
    source: "Source",
    totalBase: "Total Market Base",
    totalBaseSrc: "Netforce — compilation of published sources",
    s12: (r: number) => `1.2 Commercial Projection — ${r}% Market Penetration over 3 Years`,
    s12Lead: (r: number, split: string, sell: string, buy: string) =>
      `Penetration assumption: ${r}% of the total market base over 3 years, phased ${split}. Projections are based on an end-user selling price of ${sell} per pair and a Netforce purchase price of ${buy} EXW.`,
    year: "Year",
    phasing: "Phasing",
    units: "Target Units",
    revenue: (p: string) => `Distributor Revenue (${p})`,
    purchase: (p: string) => `Netforce Purchase (${p})`,
    margin: "Theoretical Gross Margin",
    total3: "3-YEAR TOTAL",
    marginNote: (sell: string, buy: string) =>
      `Theoretical gross margin = selling price ${sell} − Netforce purchase price ${buy} EXW. All Netforce payments are denominated in euros. Logistics costs and local duties are to be incorporated by the distributor.`,
    s13: "1.3 Adjusted Scenario — segments accessible without legal change",
    s13Lead: (n: string) => `Base retained: open segments or segments open subject to administrative approval, i.e. ${n} personnel. Same penetration assumption.`,
    s14: "1.4 Recommended Deployment Phasing",
    phase: "Phase",
    timing: "Timeline",
    targets: "Priority Targets",
    objective: "Objective",
    s2: "2. COMPETITIVE LANDSCAPE AND IEG DIFFERENTIATION",
    competitor: "Competitor",
    presence: (c: string) => `Presence in ${c}`,
    price: "Est. Price",
    positioning: "Positioning",
    advTitle: "IEG Decisive Competitive Advantages",
    argument: "Argument",
    detail: "Detail",
    impact: "Impact",
    s3: (c: string) => `3. REGULATORY ANALYSIS — LEGAL STATUS OF THE IEG IN ${c.toUpperCase()}`,
    s31: "3.1 Product classification — import and sale",
    question: "Question",
    assessment: "Assessment",
    s32: "3.2 Operational use by law enforcement",
    keyPoint: "KEY POINT:",
    s33: "3.3 Market access by segment",
    access: "Access",
    legal: "Legal basis / conditions",
    status: { open: "OPEN", conditional: "CONDITIONAL", closed: "CLOSED", evaluate: "TO ASSESS" } as Record<AccessStatus, string>,
    s34: "3.4 Type-approval pathway",
    step: "Step",
    content: "Content",
    timeline: "Estimated Timeline",
    s4: "4. CUSTOMS AND IMPORT REGIME",
    parameter: "Parameter",
    analysis: "Analysis",
    s5: "5. KEY DECISION-MAKERS",
    stakeholder: "Stakeholder",
    role: "Role",
    approach: "Recommended Access",
    procurement: "Procurement Framework:",
    budget: "Budget Cycle:",
    shows: "Key Exhibitions:",
    s6: "6. POINTS OF ATTENTION",
    point: "Point",
    nature: "Nature",
    action: "Recommended Action",
    s7: "7. DEMAND ACCELERATORS",
    factor: "Factor",
    factorImpact: "Impact on IEG Market",
    s8: "8. GLOBAL STRATEGIC SCORE",
    criterion: "Criterion",
    weight: "Weight",
    score5: "Score /5",
    weighted: "Weighted",
    rationale: "Rationale",
    global: "GLOBAL SCORE",
    classification: "Classification:",
    criteria: {
      market: "Market Potential",
      regulatory: "Regulatory Accessibility",
      commercial: "Commercial Feasibility",
      context: "Context and Demand",
      differentiation: "Competitive Differentiation",
      solvency: "Solvency and Payment",
    } as Record<ScoreKey, string>,
    s9: "8. EXECUTIVE CONCLUSION",
    recommendation: "RECOMMENDATION:",
    s10: "9. SOURCES AND REFERENCES",
    ref: "Ref.",
    footer: "Confidential — Netforce — Restricted Circulation — 360° Market Analysis v5",
    updated: "Updated",
  },
};

// --- 3ᵉ langue (langue du pays) ---
// Pour traduire TOUTES les étiquettes fixes, on part de l'anglais mis à plat. Les phrases calculées
// (prix, taux, effectifs…) sont des gabarits à trous : {p} prix, {c} pays, {r} taux, {split} phasage,
// {sell}/{buy} prix de vente / d'achat, {n} effectif. C'est ce dictionnaire qui est traduit par Claude,
// puis reconstruit côté affichage avec les chiffres vivants (jamais figés) par buildLocalChrome.
export const L360_TPL_EN: Record<string, string> = {
  title: "360° MARKET ANALYSIS",
  product: "Impulse Electric Glove (IEG)",
  field: "Field",
  details: "Details",
  territory: "Territory",
  date: "Date",
  recipient: "Recipient",
  recipientValue: "Distribution partner (multi-territory review) — confidential document",
  distribution: "Distribution",
  distributionValue: "Confidential — Netforce — Restricted Circulation",
  s1: "1. MARKET OVERVIEW AND COMMERCIAL PROJECTIONS",
  kBase: "Total security population",
  kUnits: "Market potential",
  kUnitsSub: "Units over 3 years",
  kRevenue: "Distributor revenue (3 yrs)",
  kMargin: "Gross margin (3 yrs)",
  atPair: "At {p}/pair",
  s11: "1.1 Market Base — {c}",
  segment: "Segment",
  headcount: "Estimated Headcount",
  source: "Source",
  totalBase: "Total Market Base",
  totalBaseSrc: "Netforce — compilation of published sources",
  s12: "1.2 Commercial Projection — {r}% Market Penetration over 3 Years",
  s12Lead:
    "Penetration assumption: {r}% of the total market base over 3 years, phased {split}. Projections are based on an end-user selling price of {sell} per pair and a Netforce purchase price of {buy} EXW.",
  year: "Year",
  phasing: "Phasing",
  units: "Target Units",
  revenue: "Distributor Revenue ({p})",
  purchase: "Netforce Purchase ({p})",
  margin: "Theoretical Gross Margin",
  total3: "3-YEAR TOTAL",
  marginNote:
    "Theoretical gross margin = selling price {sell} − Netforce purchase price {buy} EXW. All Netforce payments are denominated in euros. Logistics costs and local duties are to be incorporated by the distributor.",
  s13: "1.3 Adjusted Scenario — segments accessible without legal change",
  s13Lead: "Base retained: open segments or segments open subject to administrative approval, i.e. {n} personnel. Same penetration assumption.",
  s14: "1.4 Recommended Deployment Phasing",
  phase: "Phase",
  timing: "Timeline",
  targets: "Priority Targets",
  objective: "Objective",
  s2: "2. COMPETITIVE LANDSCAPE AND IEG DIFFERENTIATION",
  competitor: "Competitor",
  presence: "Presence in {c}",
  price: "Est. Price",
  positioning: "Positioning",
  advTitle: "IEG Decisive Competitive Advantages",
  argument: "Argument",
  detail: "Detail",
  impact: "Impact",
  s3: "3. REGULATORY ANALYSIS — LEGAL STATUS OF THE IEG IN {c}",
  s31: "3.1 Product classification — import and sale",
  question: "Question",
  assessment: "Assessment",
  s32: "3.2 Operational use by law enforcement",
  keyPoint: "KEY POINT:",
  s33: "3.3 Market access by segment",
  access: "Access",
  legal: "Legal basis / conditions",
  status_open: "OPEN",
  status_conditional: "CONDITIONAL",
  status_closed: "CLOSED",
  status_evaluate: "TO ASSESS",
  s34: "3.4 Type-approval pathway",
  step: "Step",
  content: "Content",
  timeline: "Estimated Timeline",
  s4: "4. CUSTOMS AND IMPORT REGIME",
  parameter: "Parameter",
  analysis: "Analysis",
  s5: "5. KEY DECISION-MAKERS",
  stakeholder: "Stakeholder",
  role: "Role",
  approach: "Recommended Access",
  procurement: "Procurement Framework:",
  budget: "Budget Cycle:",
  shows: "Key Exhibitions:",
  s6: "6. POINTS OF ATTENTION",
  point: "Point",
  nature: "Nature",
  action: "Recommended Action",
  s7: "7. DEMAND ACCELERATORS",
  factor: "Factor",
  factorImpact: "Impact on IEG Market",
  s8: "8. GLOBAL STRATEGIC SCORE",
  criterion: "Criterion",
  weight: "Weight",
  score5: "Score /5",
  weighted: "Weighted",
  rationale: "Rationale",
  global: "GLOBAL SCORE",
  classification: "Classification:",
  crit_market: "Market Potential",
  crit_regulatory: "Regulatory Accessibility",
  crit_commercial: "Commercial Feasibility",
  crit_context: "Context and Demand",
  crit_differentiation: "Competitive Differentiation",
  crit_solvency: "Solvency and Payment",
  s9: "8. EXECUTIVE CONCLUSION",
  recommendation: "RECOMMENDATION:",
  s10: "9. SOURCES AND REFERENCES",
  ref: "Ref.",
  footer: "Confidential — Netforce — Restricted Circulation — 360° Market Analysis v5",
  updated: "Updated",
  // Étiquettes écrites directement dans la vue (hors L360), traduites aussi pour la 3ᵉ langue :
  warnClosed: "Market closed to Netforce (see section 3): no commercial projection is calculated.",
  warnPrices: "Prices are not set yet (Countries & distributors → Settings): amounts will appear once they are.",
  starNote: "* Segment excluded from the adjusted scenario (1.3).",
  notPublished: "Not published",
};

/** Nettoie un dictionnaire d'étiquettes 3ᵉ langue (clés connues, textes non vides et bornés). */
export function cleanLocalChrome(raw: unknown): Record<string, string> {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out: Record<string, string> = {};
  for (const k of Object.keys(L360_TPL_EN)) {
    const v = r[k];
    if (typeof v === "string" && v.trim()) out[k] = v.replace(/\r/g, "").trim().slice(0, 1200);
  }
  return out;
}

const fillTpl = (tpl: string, vars: Record<string, string>) => tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `{${k}}`);

/**
 * Chrome (étiquettes) de la 3ᵉ langue, de la même forme que L360.en : textes fixes traduits et phrases
 * calculées reconstruites à partir des gabarits traduits, avec les chiffres vivants. Toute étiquette
 * manquante retombe sur l'anglais, pour que l'affichage ne casse jamais.
 */
export function buildLocalChrome(flat: Record<string, string> | null | undefined): typeof L360.en {
  const g = (k: string) => (flat && flat[k]) || L360_TPL_EN[k] || "";
  return {
    title: g("title"),
    product: g("product"),
    field: g("field"),
    details: g("details"),
    territory: g("territory"),
    date: g("date"),
    recipient: g("recipient"),
    recipientValue: g("recipientValue"),
    distribution: g("distribution"),
    distributionValue: g("distributionValue"),
    s1: g("s1"),
    kBase: g("kBase"),
    kUnits: g("kUnits"),
    kUnitsSub: g("kUnitsSub"),
    kRevenue: g("kRevenue"),
    kMargin: g("kMargin"),
    atPair: (p: string) => fillTpl(g("atPair"), { p }),
    s11: (c: string) => fillTpl(g("s11"), { c }),
    segment: g("segment"),
    headcount: g("headcount"),
    source: g("source"),
    totalBase: g("totalBase"),
    totalBaseSrc: g("totalBaseSrc"),
    s12: (r: number) => fillTpl(g("s12"), { r: String(r) }),
    s12Lead: (r: number, split: string, sell: string, buy: string) => fillTpl(g("s12Lead"), { r: String(r), split, sell, buy }),
    year: g("year"),
    phasing: g("phasing"),
    units: g("units"),
    revenue: (p: string) => fillTpl(g("revenue"), { p }),
    purchase: (p: string) => fillTpl(g("purchase"), { p }),
    margin: g("margin"),
    total3: g("total3"),
    marginNote: (sell: string, buy: string) => fillTpl(g("marginNote"), { sell, buy }),
    s13: g("s13"),
    s13Lead: (n: string) => fillTpl(g("s13Lead"), { n }),
    s14: g("s14"),
    phase: g("phase"),
    timing: g("timing"),
    targets: g("targets"),
    objective: g("objective"),
    s2: g("s2"),
    competitor: g("competitor"),
    presence: (c: string) => fillTpl(g("presence"), { c }),
    price: g("price"),
    positioning: g("positioning"),
    advTitle: g("advTitle"),
    argument: g("argument"),
    detail: g("detail"),
    impact: g("impact"),
    s3: (c: string) => fillTpl(g("s3"), { c }),
    s31: g("s31"),
    question: g("question"),
    assessment: g("assessment"),
    s32: g("s32"),
    keyPoint: g("keyPoint"),
    s33: g("s33"),
    access: g("access"),
    legal: g("legal"),
    status: { open: g("status_open"), conditional: g("status_conditional"), closed: g("status_closed"), evaluate: g("status_evaluate") } as Record<AccessStatus, string>,
    s34: g("s34"),
    step: g("step"),
    content: g("content"),
    timeline: g("timeline"),
    s4: g("s4"),
    parameter: g("parameter"),
    analysis: g("analysis"),
    s5: g("s5"),
    stakeholder: g("stakeholder"),
    role: g("role"),
    approach: g("approach"),
    procurement: g("procurement"),
    budget: g("budget"),
    shows: g("shows"),
    s6: g("s6"),
    point: g("point"),
    nature: g("nature"),
    action: g("action"),
    s7: g("s7"),
    factor: g("factor"),
    factorImpact: g("factorImpact"),
    s8: g("s8"),
    criterion: g("criterion"),
    weight: g("weight"),
    score5: g("score5"),
    weighted: g("weighted"),
    rationale: g("rationale"),
    global: g("global"),
    classification: g("classification"),
    criteria: {
      market: g("crit_market"),
      regulatory: g("crit_regulatory"),
      commercial: g("crit_commercial"),
      context: g("crit_context"),
      differentiation: g("crit_differentiation"),
      solvency: g("crit_solvency"),
    } as Record<ScoreKey, string>,
    s9: g("s9"),
    recommendation: g("recommendation"),
    s10: g("s10"),
    ref: g("ref"),
    footer: g("footer"),
    updated: g("updated"),
  };
}

/** Pays prioritaires de l'analyse 360° (codes ISO), dans l'ordre de la liste Netforce. */
export const PRIORITY_ISO = ["US", "FR", "ES", "IT", "DE", "SN", "GA", "MA", "ZA", "AE", "VN", "SG", "SA", "ID", "BR"];
