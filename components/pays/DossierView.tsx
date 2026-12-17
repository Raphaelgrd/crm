"use client";

import { askConfirm } from "@/lib/ui/dialogs";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { copyElementText } from "@/lib/copyText";
import { downloadPdf } from "@/lib/downloadPdf";
import { authFetch } from "@/lib/rapport";
import { Ed, type EditMode } from "@/components/pays/Analysis360View";
import { EditAssistant, type AssistantTurn } from "@/components/pays/Analysis360Assistant";
import { FACT_SEP } from "@/lib/proposalTexts";
import Link from "next/link";
import {
  CONTINENT_EN,
  TEXTS,
  buildLocalProposalChrome,
  computeProposal,
  countryIso,
  countryName,
  fmtEuro,
  fmtNumber,
  optionTotal,
  settingsReady,
  type Lang,
  type MarketCountry,
  type ProposalSettings,
} from "@/lib/distributorProposal";

// Dossier distributeur d'un pays (3 pages A4) : couverture, vision et marché, proposition et accompagnement.

const NAVY = "#0B1733";
const NAVY2 = "#1B2A4A";
const BLUE = "#1E7ED9";
const INK = "#16223D";
const MUTED = "#5B6680";
const LINE = "#D9DEEA";

const NO_LABELS: Record<string, string> = {};

/** Rendu du dossier (3 pages A4) à partir d'un pays et des réglages. */
export function DossierView({
  country: c,
  settings: s,
  lang,
  recipient,
  optionIds = [],
  labels: initialLabels = NO_LABELS,
  localChrome,
  localName,
  onLang,
  onGenerateLocal,
  generatingLocal = false,
  hasLocal = false,
}: {
  country: MarketCountry;
  settings: ProposalSettings;
  lang: Lang;
  recipient: string;
  /** Options choisies pour ce dossier (dans l'ordre des réglages). */
  optionIds?: string[];
  /** Textes déjà modifiés pour ce pays et cette langue (les autres sont ceux du modèle). */
  labels?: Record<string, string>;
  /** 3ᵉ langue : étiquettes fixes traduites (utilisées seulement quand lang === "local"). */
  localChrome?: Record<string, string> | null;
  /** 3ᵉ langue : nom de la langue du pays (ex. « Español »). */
  localName?: string;
  /** Changer de langue (affiche le sélecteur FR / EN / langue du pays). */
  onLang?: (l: Lang) => void;
  /** Générer / retraduire la 3ᵉ langue. */
  onGenerateLocal?: () => void;
  generatingLocal?: boolean;
  /** La 3ᵉ langue existe déjà pour ce pays. */
  hasLocal?: boolean;
}) {
  // 3ᵉ langue : étiquettes traduites + phrases calculées avec chiffres vivants ; sinon FR / EN.
  const t = lang === "local" ? buildLocalProposalChrome(localChrome) : lang === "en" ? TEXTS.en : TEXTS.fr;
  const p = useMemo(() => computeProposal(c, s), [c, s]);
  const name = countryName(c, lang);
  const [copied, setCopied] = useState<"" | "ok" | "ko">("");
  /** « busy » pendant la création du PDF, sinon message d'erreur (vide : rien). */
  const [pdf, setPdf] = useState("");
  // Textes modifiés : enregistrés, et brouillon en mode modification (à la main ou avec l'assistant Claude).
  const [saved, setSaved] = useState<Record<string, string>>(initialLabels);
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const [undo, setUndo] = useState<Record<string, string>[]>([]);
  const [changed, setChanged] = useState<string[]>([]);
  const [asked, setAsked] = useState<string[]>([]);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const dirty = undo.length > 0;
  useEffect(() => setSaved(initialLabels), [initialLabels]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  /** Textes affichés dans cette version (identifiant → texte), envoyés à l'assistant. */
  const shown = useRef<Record<string, string>>({});
  useEffect(() => {
    document.title = `${t.docTitle} — ${name} — NETFORCE`;
  }, [t, name]);
  if (!settingsReady(s)) {
    return (
      <p style={{ padding: 40, fontFamily: "system-ui, sans-serif" }}>
        Les prix ne sont pas encore réglés : un admin doit les saisir dans «
        Pays & distributeurs » → Réglages.
      </p>
    );
  }

  const date = new Date().toLocaleDateString(
    lang === "fr" ? "fr-FR" : "en-GB",
    { day: "numeric", month: "long", year: "numeric" },
  );
  const L = draft ?? saved;
  shown.current = {};
  const change = (next: Record<string, string>, paths: string[]) => {
    setUndo((u) => [...u, L].slice(-30));
    setDraft(next);
    setChanged((x) => [...new Set([...x, ...paths])]);
  };
  const setLabel = (id: string, value: string | null) => {
    const next = { ...L };
    if (value === null || !value.trim()) delete next[id];
    else next[id] = value.trim();
    change(next, [id]);
  };
  /** Texte simple : celui modifié, sinon celui du modèle ; modifiable en mode modification (vide : texte du modèle). */
  const lb = (id: string, def: string): ReactNode => {
    const v = L[id] ?? def;
    shown.current[id] = v;
    return draft ? <Ed path={id} value={v} mode={mode} placeholder={def} /> : v;
  };
  /** Même texte, sans zone modifiable (pied de page, titre de l'onglet). */
  const txt = (id: string, def: string) => L[id] ?? def;
  /** Liste (une ligne par élément). */
  const list = (id: string, def: string[]): string[] => {
    const v = L[id] !== undefined ? L[id].split("\n").filter((x) => x.trim()) : def;
    shown.current[id] = v.join("\n");
    return v;
  };
  const setList = (id: string, items: string[]) => setLabel(id, items.filter((x) => x.trim()).join("\n") || null);
  const mode: EditMode = {
    changed,
    onSet: () => undefined,
    onEdit: (path, text) => {
      const [id, i, part] = path.split(".");
      if (i === undefined) return setLabel(id, text);
      if (id === "facts") {
        const items = facts.map(([a, b], k) => (k === Number(i) ? (part === "0" ? [text.trim(), b] : [a, text.trim()]) : [a, b]));
        return setList("facts", items.filter(([a]) => a).map(([a, b]) => (b ? `${a}${FACT_SEP}${b}` : a)));
      }
      const cur = id === "support" ? support : steps;
      setList(id, cur.map((x, k) => (k === Number(i) ? text : x)));
    },
  };
  const NEW = lang === "fr" ? "À compléter" : "To be completed";
  const facts: [string, string][] = list(
    "facts",
    t.facts.map(([a, b]) => `${a}${FACT_SEP}${b}`),
  ).map((x) => {
    const [a, ...b] = x.split(FACT_SEP);
    return [a.trim(), b.join(FACT_SEP).trim()];
  });
  const support = list("support", t.support);
  const steps = list("steps", t.steps);
  const delBtn = (onClick: () => void, label: string) =>
    draft ? (
      <button type="button" className="ed-del" title={label} aria-label={label} onClick={onClick}>
        ×
      </button>
    ) : null;
  const addBtn = (onClick: () => void, label: string) =>
    draft ? (
      <button type="button" className="ed-add" onClick={onClick}>
        {label}
      </button>
    ) : null;
  const addLine = lang === "fr" ? "+ Ajouter" : "+ Add";
  const continentDef =
    lang === "en" ? (CONTINENT_EN[c.continent] ?? c.continent) : c.continent;
  const N = (n: number) => fmtNumber(n, lang);
  const E = (n: number) => fmtEuro(n, lang);
  const options = s.options.filter((o) => optionIds.includes(o.id));
  const hasOptions = options.length > 0;
  // Avec des options : elles suivent la proposition (04) ; l'accompagnement et les étapes passent sur une 4e page.
  const num = (n: number) => String(hasOptions ? n + 1 : n).padStart(2, "0");
  const optionPrice = (o: (typeof options)[number]): ReactNode =>
    o.unit === "included" ? (
      lb("included", t.included)
    ) : o.unit === "pair" ? (
      <>
        {E(o.price)} {lb("perPair", t.perPair)}
      </>
    ) : (
      <>
        {E(o.price)} ({lb("flat", t.flat)})
      </>
    );
  const startEdit = () => {
    setDraft({ ...saved });
    setUndo([]);
    setChanged([]);
    setAsked([]);
    setTurns([]);
    setEditError("");
  };
  const stopEdit = async () => {
    if (dirty && !(await askConfirm("Les modifications non enregistrées seront perdues.", { title: "Quitter sans enregistrer ?", confirmLabel: "Quitter sans enregistrer", danger: true }))) return;
    setDraft(null);
    setUndo([]);
    setChanged([]);
  };
  const undoLast = () => {
    setDraft(undo[undo.length - 1]);
    setUndo((u) => u.slice(0, -1));
  };
  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setEditError("");
    try {
      const r = await authFetch("/api/pays/proposition-textes", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pays: c.id, lang, labels: draft, summary: asked.length ? `Modifié avec l'assistant : ${asked.join(" · ")}` : "" }),
      });
      const j = (await r.json().catch(() => ({}))) as { labels?: Record<string, string>; error?: string };
      if (!r.ok || !j.labels) throw new Error(j.error ?? `Erreur ${r.status}`);
      setSaved(j.labels);
      setDraft(null);
      setUndo([]);
      setChanged([]);
    } catch (e) {
      setEditError(`Enregistrement impossible : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  };
  /** Chiffres calculés, pour que l'assistant sache de quoi parle le texte (il ne les modifie pas). */
  const figures = () =>
    [
      `Forces de sûreté : ${N(p.forces)} ; potentiel : ${N(p.potential)} paires`,
      `Contrat 3 ans : ${N(p.contractPairs)} paires, ${E(p.contractAmount)} ; ${p.years.map((y) => `année ${y.year} : ${y.share} %, ${N(y.pairs)} paires`).join(" ; ")}`,
      `Première commande : ${E(p.firstOrderAmount)} ; acompte ${E(p.deposit)}`,
      `Prix distributeur ${E(s.distributorPrice)}, prix de revente conseillé ${E(s.resalePrice)} ; marge brute distributeur ${E(p.distributorMargin)} (${Math.round(p.marginRate * 100)} %)`,
    ].join("\n");
  const market: [string, ReactNode, string][] = [
    ["population", lb("population", t.population), c.population ? N(c.population) : "—"],
    ["police", lb("police", t.police), c.police ? N(c.police) : "—"],
    ["military", lb("military", t.military), c.military ? N(c.military) : "—"],
    ["security", lb("security", t.security), c.security ? N(c.security) : "—"],
  ];

  // Accompagnement, étapes, mention et contact : fin de la page 3, ou page 4 quand il y a des options.
  const closing = (
    <>
      <div className="two" style={{ marginTop: hasOptions ? 0 : "8mm" }}>
        <div>
          <div className="eyebrow">{num(4)}</div>
          <h2>{lb("supportTitle", t.supportTitle)}</h2>
          <ul className="ticks">
            {support.map((x, i) => (
              <li key={i}>
                {draft ? <Ed path={`support.${i}`} value={x} mode={mode} /> : x}
                {delBtn(() => setList("support", support.filter((_, k) => k !== i)), "Supprimer")}
              </li>
            ))}
          </ul>
          {addBtn(() => setList("support", [...support, NEW]), addLine)}
        </div>
        <div>
          <div className="eyebrow">{num(5)}</div>
          <h2>{lb("stepsTitle", t.stepsTitle)}</h2>
          <ol className="steps">
            {steps.map((x, i) => (
              <li key={i}>
                {draft ? <Ed path={`steps.${i}`} value={x} mode={mode} /> : x}
                {delBtn(() => setList("steps", steps.filter((_, k) => k !== i)), "Supprimer")}
              </li>
            ))}
          </ol>
          {addBtn(() => setList("steps", [...steps, NEW]), addLine)}
        </div>
      </div>
      <p className="note">{lb("disclaimer", t.disclaimer)}</p>
      {(s.contactName || s.contactEmail || s.contactPhone) && (
        <div style={{ marginTop: "5mm", fontSize: "10pt" }}>
          <span className="eyebrow" style={{ marginRight: "3mm" }}>
            {lb("contact", t.contact)}
          </span>
          {[s.contactName, s.contactEmail, s.contactPhone]
            .filter(Boolean)
            .join(" · ")}
        </div>
      )}
    </>
  );

  return (
    <div className={draft ? "dossier editing" : "dossier"}>
      <style>{`
        @page { size: A4; margin: 0; }
        html, body { background: #E9ECF3; margin: 0; }
        .dossier { font-family: "Helvetica Neue", Arial, system-ui, sans-serif; color: ${INK}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .bar { position: sticky; top: 0; z-index: 5; display: flex; gap: 12px; align-items: center; justify-content: center; padding: 10px; background: ${NAVY}; color: #fff; font-size: 14px; }
        .bar .back { position: absolute; left: 16px; color: #fff; text-decoration: none; font-size: 14px; font-weight: 600; padding: 8px 12px; border: 1px solid rgba(255,255,255,.3); border-radius: 8px; }
        .bar .back:hover { background: rgba(255,255,255,.1); }
        @media (max-width: 760px) { .bar { flex-wrap: wrap; } .bar .back { position: static; } }
        .bar .ghost { background: transparent; color: #fff; border: 1px solid rgba(255,255,255,.3); border-radius: 8px; padding: 7px 12px; font-weight: 600; cursor: pointer; font-size: 14px; text-decoration: none; }
        .bar .ghost:hover { background: rgba(255,255,255,.1); }
        .bar button { background: ${BLUE}; color: #fff; border: 0; border-radius: 8px; padding: 8px 14px; font-weight: 600; cursor: pointer; font-size: 14px; }
        .page { width: 210mm; height: 297mm; margin: 16px auto; background: #fff; box-shadow: 0 6px 30px rgba(11,23,51,.18); position: relative; overflow: hidden; box-sizing: border-box; page-break-after: always; break-after: page; }
        .page:last-child { page-break-after: auto; break-after: auto; }
        .in { padding: 18mm 18mm 16mm; }
        .cover { background: radial-gradient(120% 80% at 80% 30%, #16305f 0%, ${NAVY} 55%, #070f24 100%); color: #fff; }
        .glow { position: absolute; right: -40mm; top: 40mm; width: 150mm; height: 150mm; border-radius: 50%; background: radial-gradient(circle, rgba(30,126,217,.55) 0%, rgba(30,126,217,.12) 45%, transparent 70%); }
        .eyebrow { font-size: 9pt; letter-spacing: .28em; text-transform: uppercase; color: ${BLUE}; font-weight: 700; }
        h1 { font-size: 34pt; line-height: 1.05; margin: 6mm 0 0; font-weight: 800; letter-spacing: -.01em; background: linear-gradient(180deg,#fff,#C3CCEA); -webkit-background-clip: text; background-clip: text; color: transparent; }
        h2 { font-size: 17pt; margin: 0 0 3mm; color: ${NAVY}; font-weight: 800; }
        .lead { font-size: 10.5pt; line-height: 1.55; color: ${INK}; max-width: 160mm; }
        .muted { color: ${MUTED}; }
        .facts { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm; margin: 6mm 0; }
        .fact { border-left: 3px solid ${BLUE}; padding: 1mm 0 1mm 4mm; }
        .fact b { display: block; font-size: 10.5pt; color: ${NAVY}; }
        .fact span { font-size: 9pt; color: ${MUTED}; }
        table { width: 100%; border-collapse: collapse; font-size: 10pt; font-variant-numeric: tabular-nums; }
        th { text-align: left; font-size: 8pt; letter-spacing: .12em; text-transform: uppercase; color: ${MUTED}; font-weight: 700; padding: 2.5mm 3mm; border-bottom: 1.5px solid ${NAVY}; }
        td { padding: 2.6mm 3mm; border-bottom: 1px solid ${LINE}; }
        td.r, th.r { text-align: right; }
        tr.total td { font-weight: 800; color: ${NAVY}; border-bottom: 0; border-top: 1.5px solid ${NAVY}; }
        .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4mm; margin-top: 5mm; }
        .kpi { background: ${NAVY}; color: #fff; border-radius: 3mm; padding: 4mm; }
        .kpi .v { font-size: 17pt; font-weight: 800; margin-top: 1mm; }
        .kpi .l { font-size: 8pt; letter-spacing: .1em; text-transform: uppercase; color: #9FC2FF; }
        .kpi .n { font-size: 8pt; color: #C3CCEA; margin-top: 1mm; }
        .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; }
        ul.ticks { list-style: none; padding: 0; margin: 0; font-size: 10pt; line-height: 1.5; }
        ul.ticks li { padding-left: 6mm; position: relative; margin-bottom: 1.6mm; }
        ul.ticks li::before { content: ""; position: absolute; left: 0; top: 2.1mm; width: 2.4mm; height: 2.4mm; border-radius: 50%; background: ${BLUE}; }
        ol.steps { margin: 0; padding-left: 5mm; font-size: 10pt; line-height: 1.5; }
        .foot { position: absolute; left: 18mm; right: 18mm; bottom: 10mm; display: flex; justify-content: space-between; font-size: 7.5pt; color: ${MUTED}; border-top: 1px solid ${LINE}; padding-top: 2.5mm; }
        .band { background: ${NAVY2}; color: #fff; padding: 7mm 18mm; }
        .band h2 { color: #fff; margin: 0; }
        .note { font-size: 8pt; color: ${MUTED}; line-height: 1.45; margin-top: 4mm; }
        .editing h1 { background: none; color: #E4E9F7; }
        .bar .save { background: #1C7C3A; }
        .bar button:disabled { opacity: .5; cursor: default; }
        .edit-bar { background: #FFFBEB; color: ${INK}; border-bottom: 1px solid #F3D58A; flex-wrap: wrap; justify-content: flex-start; max-width: none; padding: 10px max(16px, calc((100% - 1000px) / 2)); }
        .edit-bar .ghost { color: ${INK}; border-color: ${LINE}; background: #fff; }
        .edit-bar .ghost:hover { background: #F3F6FB; }
        .ed-badge { background: #B36B00; color: #fff; font-size: 12px; font-weight: 700; padding: 3px 9px; border-radius: 999px; text-transform: uppercase; letter-spacing: .4px; }
        .ed-hint { flex-basis: 100%; font-size: 12.5px; color: #7A5A12; }
        .ed-assistant { width: 210mm; max-width: calc(100% - 32px); margin: 12px auto 0; font-family: system-ui, sans-serif; color: ${INK}; }
        .a360-ed { box-shadow: inset 0 -1px 0 #B9C8E6; border-radius: 2px; cursor: text; min-width: 1.5em; display: inline-block; }
        .a360-ed:hover { background: rgba(30,126,217,.08); }
        .a360-ed:focus { outline: 2px solid ${BLUE}; outline-offset: 1px; }
        .a360-ed:empty::before { content: attr(data-ph); color: #9AA3B5; }
        .a360-changed { background: #FFF4C2; color: ${INK}; -webkit-text-fill-color: ${INK}; }
        .cover .a360-ed, .kpi .a360-ed { box-shadow: inset 0 -1px 0 rgba(255,255,255,.35); }
        .cover .a360-ed:hover, .kpi .a360-ed:hover { background: rgba(255,255,255,.08); }
        .ed-del { margin-left: 6px; border: 1px solid #E3B4AE; background: #fff; color: #B42318; border-radius: 4px; font-size: 9pt; line-height: 1; padding: 1px 5px; cursor: pointer; vertical-align: middle; }
        .ed-add { border: 1px dashed #9FB3D9; background: #F3F6FB; color: ${BLUE}; border-radius: 4px; font-size: 9pt; padding: 3px 10px; cursor: pointer; margin: 3mm 0 0; }
        @media print { .ed-del, .ed-add, .ed-assistant, .edit-bar { display: none !important; } .a360-ed { box-shadow: none; } .a360-changed { background: none; } }
        @media print { html, body { background: #fff; } .bar { display: none; } h1 { background: none; color: #E4E9F7; } .page { margin: 0; box-shadow: none; } }
      `}</style>

      {draft ? (
        <div className="bar edit-bar">
          <span className="ed-badge">Modification</span>
          <span style={{ fontWeight: 600 }}>
            {name} · {lang === "fr" ? "version française" : lang === "en" ? "version anglaise" : `version ${localName || "langue du pays"}`}
          </span>
          <span style={{ fontSize: 13, color: dirty ? "#B36B00" : "#5B6680" }}>
            {dirty ? `● ${undo.length} modification${undo.length > 1 ? "s" : ""} non enregistrée${undo.length > 1 ? "s" : ""}` : "Aucune modification"}
          </span>
          <span style={{ flex: 1 }} />
          <button type="button" className="ghost" disabled={!dirty} onClick={undoLast} title="Revenir à l'état d'avant la dernière modification">
            ↶ Annuler
          </button>
          <button type="button" className="ghost" onClick={stopEdit}>
            Quitter
          </button>
          <button type="button" className="save" disabled={saving || !dirty} onClick={() => void save()}>
            {saving ? "Enregistrement…" : "Enregistrer"}
          </button>
          <div className="ed-hint">
            Clique sur n&apos;importe quel texte pour le modifier (vidé, il reprend le texte d&apos;origine), ou demande à Claude ci-dessous. Les chiffres se calculent à partir des prix et des effectifs.
            {editError && <span style={{ color: "#B42318", marginLeft: 8 }}>{editError}</span>}
          </div>
        </div>
      ) : (
        <div className="bar">
          <Link className="back" href="/pays">
            ← Retour
          </Link>
          <span>
            {name} · {lang === "local" ? localName || "Langue du pays" : lang.toUpperCase()}
            {recipient ? ` · ${recipient}` : ""}
          </span>
          {onLang && (
            <div role="group" aria-label="Langue" style={{ display: "flex", border: "1px solid rgba(255,255,255,.3)", borderRadius: 8, overflow: "hidden" }}>
              {([{ l: "fr" as Lang, label: "FR" }, { l: "en" as Lang, label: "EN" }, ...(hasLocal ? [{ l: "local" as Lang, label: localName || "Pays" }] : [])]).map(({ l, label }) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={lang === l}
                  onClick={() => onLang(l)}
                  style={{ padding: "7px 12px", border: "none", borderLeft: l === "fr" ? "none" : "1px solid rgba(255,255,255,.3)", background: lang === l ? "#fff" : "transparent", color: lang === l ? NAVY : "#fff", fontWeight: 600, fontSize: 14, cursor: "pointer", borderRadius: 0 }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {onLang && onGenerateLocal && !hasLocal && (
            <button type="button" className="ghost" disabled={generatingLocal} onClick={onGenerateLocal} title="Claude traduit la proposition dans la langue principale du pays (FR et EN restent disponibles)">
              {generatingLocal ? "Traduction…" : "+ Langue du pays"}
            </button>
          )}
          <button
            type="button"
            disabled={pdf === "busy"}
            onClick={async () => {
              setPdf("busy");
              try {
                await downloadPdf(".dossier", `Proposition-commerciale-${name}-${lang === "local" ? (localName || "LANGUE").replace(/[^A-Za-z0-9]/g, "").toUpperCase() || "LOC" : lang.toUpperCase()}`);
                setPdf("");
              } catch (e) {
                setPdf(e instanceof Error ? e.message : String(e));
              }
            }}
            title="Télécharge directement le fichier PDF"
          >
            {pdf === "busy" ? "Préparation du PDF…" : "Télécharger le PDF"}
          </button>
          {pdf && pdf !== "busy" && (
            <span style={{ color: "#B42318", fontSize: 13 }}>
              {pdf}{" "}
              <button type="button" className="ghost" onClick={() => window.print()}>
                Imprimer à la place
              </button>
            </span>
          )}
          <button
            type="button"
            className="ghost"
            onClick={async () => {
              setCopied((await copyElementText(".dossier-pages")) ? "ok" : "ko");
              setTimeout(() => setCopied(""), 2500);
            }}
            title="Copie tout le texte de la proposition, à coller dans un e-mail ou un document"
          >
            {copied === "ok"
              ? "✓ Texte copié"
              : copied === "ko"
                ? "Copie impossible"
                : "Copier le texte"}
          </button>
          <a
            className="ghost"
            href={`/analyse-360?pays=${encodeURIComponent(countryIso(c) ?? c.id)}&lang=${lang}${recipient ? `&pour=${encodeURIComponent(recipient)}` : ""}`}
          >
            Analyse 360°
          </a>
          <button type="button" onClick={startEdit} title="Modifier le texte, ou demander à Claude de le faire">
            ✎ Modifier
          </button>
        </div>
      )}
      {draft && lang !== "local" && (
        <div className="ed-assistant">
          <EditAssistant
            turns={turns}
            setTurns={setTurns}
            examples={
              lang === "fr"
                ? ["Rends l'introduction plus percutante", "Ajoute une étape : visite de l'usine", "Raccourcis la mention en bas de page", "Ton plus formel sur toute la page 3"]
                : ["Make the introduction punchier", "Add a step: factory visit", "Shorten the disclaimer", "More formal tone on page 3"]
            }
            placeholder={lang === "fr" ? "Ex. : reformule l'introduction, ajoute une étape, raccourcis la mention…" : "E.g. rephrase the introduction, add a step, shorten the disclaimer…"}
            ask={async (instruction, history) => {
              const r = await authFetch("/api/pays/proposition-textes/chat", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ lang, country: txt("name", name), texts: shown.current, figures: figures(), instruction, history }),
              });
              const j = (await r.json().catch(() => ({}))) as { reply?: string; changes?: Record<string, string>; error?: string };
              if (!r.ok || !j.changes) throw new Error(j.error ?? `Erreur ${r.status}`);
              const ids = Object.keys(j.changes);
              if (ids.length) change({ ...L, ...j.changes }, ids);
              setAsked((x) => [...x, instruction.slice(0, 160)]);
              return { reply: j.reply ?? "", changed: ids.length };
            }}
          />
        </div>
      )}

      <div className="dossier-pages">
        {/* 1. Couverture */}
        <section className="page cover">
          <div className="glow" />
          <div
            className="in"
            style={{
              position: "relative",
              height: "100%",
              boxSizing: "border-box",
              display: "flex",
              flexDirection: "column",
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/netforce-logo.svg"
              alt="NETFORCE"
              style={{ width: "62mm", height: "auto" }}
            />
            <div
              style={{
                fontSize: "7.5pt",
                letterSpacing: ".34em",
                marginTop: "2.5mm",
                color: "#C3CCEA",
              }}
            >
              {lb("tagline", "HIGH-TECH TACTICAL GLOVE")}
            </div>
            <div style={{ marginTop: "auto", marginBottom: "22mm" }}>
              <div className="eyebrow">{lb("docTitle", t.docTitle)}</div>
              <h1>{lb("name", name)}</h1>
              <div
                style={{ fontSize: "12pt", color: "#C3CCEA", marginTop: "3mm" }}
              >
                {lb("continent", continentDef)}
              </div>
              <div
                style={{
                  marginTop: "14mm",
                  fontSize: "10.5pt",
                  lineHeight: 1.7,
                }}
              >
                {recipient && (
                  <div>
                    <span style={{ color: "#9FC2FF" }}>{lb("preparedFor", t.preparedFor)} : </span>
                    {recipient}
                  </div>
                )}
                <div>
                  <span style={{ color: "#9FC2FF" }}>{lb("date", t.date)} : </span>
                  {lb("dateValue", date)}
                </div>
              </div>
            </div>
            <div
              style={{
                fontSize: "8pt",
                color: "#9FC2FF",
                letterSpacing: ".12em",
                textTransform: "uppercase",
              }}
            >
              {lb("confidential", t.confidential)}
            </div>
          </div>
        </section>

        {/* 2. Vision et marché */}
        <section className="page">
          <div className="in">
            <div className="eyebrow">01</div>
            <h2>{lb("visionTitle", t.visionTitle)}</h2>
            <p className="lead">{lb("visionLead", t.visionLead)}</p>
            <div className="facts">
              {facts.map(([a, b], i) => (
                <div key={i} className="fact">
                  <b>
                    {draft ? <Ed path={`facts.${i}.0`} value={a} mode={mode} /> : a}
                    {delBtn(() => setList("facts", facts.filter((_, k) => k !== i).map(([x, y]) => (y ? `${x}${FACT_SEP}${y}` : x))), "Supprimer")}
                  </b>
                  <span>{draft ? <Ed path={`facts.${i}.1`} value={b} mode={mode} /> : b}</span>
                </div>
              ))}
            </div>
            {addBtn(() => setList("facts", [...facts.map(([x, y]) => (y ? `${x}${FACT_SEP}${y}` : x)), `${NEW}${FACT_SEP}${NEW}`]), addLine)}
            <p className="lead muted" style={{ marginBottom: "10mm" }}>
              {lb("visionClose", t.visionClose)}
            </p>

            <div className="eyebrow">02</div>
            <h2>{lb("marketTitle", t.marketTitle)}</h2>
            <p className="lead muted">{lb("marketLead", t.marketLead(txt("name", name)))}</p>
            <table style={{ marginTop: "3mm" }}>
              <tbody>
                {market.map(([k, l, v]) => (
                  <tr key={k}>
                    <td>{l}</td>
                    <td className="r">{v}</td>
                  </tr>
                ))}
                <tr className="total">
                  <td>{lb("forces", t.forces)}</td>
                  <td className="r">{N(p.forces)}</td>
                </tr>
              </tbody>
            </table>
            <div className="kpis">
              <div className="kpi">
                <div className="l">{lb("potential", t.potential)}</div>
                <div className="v">{N(p.potential)}</div>
                <div className="n">{lb("potentialNote", t.potentialNote(s.potentialRate))}</div>
              </div>
              <div className="kpi">
                <div className="l">{lb("crime", t.crime)}</div>
                <div className="v">
                  {c.crimeIndex != null
                    ? `${c.crimeIndex.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB")} / 100`
                    : "—"}
                </div>
              </div>
              <div className="kpi">
                <div className="l">{lb("safety", t.safety)}</div>
                <div className="v">
                  {c.safetyIndex != null
                    ? `${c.safetyIndex.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB")} / 100`
                    : "—"}
                </div>
              </div>
            </div>
            {c.sources && Object.keys(c.sources).length > 0 && (
              <p className="muted" style={{ fontSize: 11, marginTop: 14 }}>
                {lb(
                  "sources",
                  `Sources${lang === "fr" ? " :" : ":"} ` +
                    [...new Set(Object.values(c.sources))]
                  .map((x) =>
                    lang === "en"
                      ? String(x)
                          .replace(/Banque mondiale/g, "World Bank")
                          .replace(/édition/g, "edition")
                          .replace(/mi-année/g, "mid-year")
                      : x,
                  )
                  .join(" · "),
                )}
              </p>
            )}
          </div>
          <div className="foot">
            <span>
              NETFORCE · {txt("docTitle", t.docTitle)} · {txt("name", name)}
            </span>
            <span>{txt("confidential", t.confidential)}</span>
          </div>
        </section>

        {/* 3. Proposition, accompagnement, étapes */}
        <section className="page">
          <div className="in">
            <div className="eyebrow">03</div>
            <h2>{lb("offerTitle", t.offerTitle)}</h2>
            <p className="lead muted">{lb("offerLead", t.offerLead(s.exclusivityYears))}</p>
            <table style={{ marginTop: "3mm" }}>
              <thead>
                <tr>
                  <th>{lb("year", t.year)}</th>
                  <th className="r">{lb("share", t.share)}</th>
                  <th className="r">{lb("pairs", t.pairs)}</th>
                  <th className="r">{lb("amount", t.amount)}</th>
                </tr>
              </thead>
              <tbody>
                {p.years.map((y) => (
                  <tr key={y.year}>
                    <td>
                      {txt("year", t.year)} {y.year}
                    </td>
                    <td className="r">{y.share} %</td>
                    <td className="r">{N(y.pairs)}</td>
                    <td className="r">{E(y.amount)}</td>
                  </tr>
                ))}
                <tr className="total">
                  <td>{lb("total", t.total)}</td>
                  <td className="r">100 %</td>
                  <td className="r">{N(p.contractPairs)}</td>
                  <td className="r">{E(p.contractAmount)}</td>
                </tr>
              </tbody>
            </table>
            <div className="kpis">
              <div className="kpi">
                <div className="l">{lb("firstOrder", t.firstOrder)}</div>
                <div className="v">{E(p.firstOrderAmount)}</div>
                <div className="n">
                  {N(p.firstOrderPairs)} {txt("pairs", t.pairs).toLowerCase()} · {lb("deposit", t.deposit(s.depositRate))} : {E(p.deposit)}
                </div>
              </div>
              <div className="kpi">
                <div className="l">{lb("turnover", t.turnover)}</div>
                <div className="v">{E(p.resaleTurnover)}</div>
                <div className="n">
                  {lb("resalePrice", t.resalePrice)} : {E(s.resalePrice)} {lb("perPair", t.perPair)}
                </div>
              </div>
              <div className="kpi">
                <div className="l">{lb("margin", t.margin)}</div>
                <div className="v">{E(p.distributorMargin)}</div>
                <div className="n">
                  {lb("marginRate", t.marginRate)} {Math.round(p.marginRate * 100)} % · {lb("unitPrice", t.unitPrice)} : {E(s.distributorPrice)}
                </div>
              </div>
            </div>
            <p className="note">{lb("basis", t.basis(s.contractRate))}</p>

            {hasOptions ? (
              <div style={{ marginTop: "9mm" }}>
                <div className="eyebrow">04</div>
                <h2>{lb("optionsTitle", t.optionsTitle)}</h2>
                <p className="lead muted">{lb("optionsLead", t.optionsLead)}</p>
                <table style={{ marginTop: "3mm" }}>
                  <thead>
                    <tr>
                      <th>{lb("option", t.option)}</th>
                      <th className="r">{lb("price", t.price)}</th>
                      <th className="r">{lb("over3", t.over3)}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {options.map((o) => {
                      const total = optionTotal(o, p.contractPairs);
                      const desc =
                        lang === "en" ? o.descEn || o.descFr : o.descFr;
                      return (
                        <tr key={o.id}>
                          <td>
                            <b style={{ color: NAVY }}>
                              {lb(`opt_${o.id.replace(/[^A-Za-z0-9_]/g, "_")}_name`, lang === "en" ? o.nameEn : o.nameFr)}
                            </b>
                            {(desc || draft) && (
                              <div
                                style={{
                                  fontSize: "8.5pt",
                                  color: MUTED,
                                  marginTop: "0.6mm",
                                }}
                              >
                                {lb(`opt_${o.id.replace(/[^A-Za-z0-9_]/g, "_")}_desc`, desc)}
                              </div>
                            )}
                          </td>
                          <td className="r" style={{ whiteSpace: "nowrap" }}>
                            {optionPrice(o)}
                          </td>
                          <td className="r" style={{ whiteSpace: "nowrap" }}>
                            {total === null ? "—" : E(total)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <>{closing}</>
            )}
          </div>
          <div className="foot">
            <span>NETFORCE · netforce-defense.com</span>
            <span>{txt("confidential", t.confidential)}</span>
          </div>
        </section>

        {hasOptions && (
          <section className="page">
            <div className="in">{closing}</div>
            <div className="foot">
              <span>NETFORCE · netforce-defense.com</span>
              <span>{txt("confidential", t.confidential)}</span>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
