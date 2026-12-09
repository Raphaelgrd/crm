"use client";

import type { ReactNode } from "react";
import { L360, SCORE_KEYS, SCORE_WEIGHTS, baseTotal, globalScore, project, scoreClass, type AccessStatus, type Analysis360 } from "@/lib/analysis360";
import { fmtEuro, fmtNumber, settingsReady, type Lang, type ProposalSettings } from "@/lib/distributorProposal";

// Analyse de marché 360° d'un pays, mise en page du modèle Netforce v5 (A4, prête à imprimer ou à enregistrer en PDF).
// Les chiffres de projection et le score global sont recalculés ici à partir des effectifs et des prix des réglages.

const NAVY = "#0B1733";
const BLUE = "#1E7ED9";
const INK = "#16223D";
const MUTED = "#5B6680";
const LINE = "#D9DEEA";
const SOFT = "#F3F6FB";

const STATUS_COLOR: Record<AccessStatus, string> = { open: "#1C7C3A", conditional: "#B36B00", closed: "#B42318", evaluate: "#5B6680" };

/** Texte avec renvois [n] cliquables vers la liste des sources. */
function Cite({ text }: { text: string }) {
  const parts = text.split(/(\[\d+\])/g);
  return (
    <>
      {parts.map((p, i) => {
        const m = /^\[(\d+)\]$/.exec(p);
        return m ? (
          <a key={i} href={`#src-${m[1]}`} className="a360-ref">
            {p}
          </a>
        ) : (
          <span key={i}>{p}</span>
        );
      })}
    </>
  );
}

/** Mode modification : chaque texte devient modifiable sur place (comme dans un traitement de texte). */
export interface EditMode {
  /** Appelé quand on quitte un champ modifié (chemin « competitors.2.price », texte saisi). */
  onEdit: (path: string, text: string) => void;
  /** Chemins changés par l'assistant ou à la main, surlignés en jaune. */
  changed?: string[];
}

function Ed({ path, value, mode, placeholder }: { path: string; value: string; mode: EditMode; placeholder?: string }) {
  const hit = mode.changed?.some((c) => c === "" || path === c || path.startsWith(`${c}.`) || c.startsWith(`${path}.`));
  return (
    <span
      key={value}
      className={`a360-ed${hit ? " a360-changed" : ""}`}
      contentEditable
      suppressContentEditableWarning
      spellCheck
      role="textbox"
      aria-label={path}
      data-path={path}
      data-ph={placeholder ?? "…"}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.currentTarget as HTMLElement).blur();
        }
        if (e.key === "Escape") {
          e.currentTarget.textContent = value;
          (e.currentTarget as HTMLElement).blur();
        }
      }}
      onPaste={(e) => {
        // Collage en texte brut : pas de mise en forme venue d'ailleurs.
        e.preventDefault();
        document.execCommand("insertText", false, e.clipboardData.getData("text/plain").replace(/\s*\n\s*/g, " "));
      }}
      onBlur={(e) => {
        const text = (e.currentTarget.textContent ?? "").replace(/ /g, " ");
        if (text.trim() !== value.trim()) mode.onEdit(path, text);
      }}
    >
      {value}
    </span>
  );
}

function Table({ head, rows, widths, total }: { head: string[]; rows: ReactNode[][]; widths?: string[]; total?: ReactNode[] }) {
  return (
    <table className="a360-table">
      {widths && (
        <colgroup>
          {widths.map((w, i) => (
            <col key={i} style={{ width: w }} />
          ))}
        </colgroup>
      )}
      <thead>
        <tr>
          {head.map((h, i) => (
            <th key={i}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (
              <td key={j}>{typeof c === "string" ? <Cite text={c} /> : c}</td>
            ))}
          </tr>
        ))}
        {total && (
          <tr className="a360-total">
            {total.map((c, j) => (
              <td key={j}>{c}</td>
            ))}
          </tr>
        )}
      </tbody>
    </table>
  );
}

export function Analysis360View({
  a,
  settings: s,
  lang,
  updatedAt,
  recipient = "",
  edit,
}: {
  a: Analysis360;
  settings: ProposalSettings;
  lang: Lang;
  updatedAt: string;
  /** Distributeur à qui le document est adressé (facultatif). */
  recipient?: string;
  /** Mode modification (absent : lecture seule). */
  edit?: EditMode;
}) {
  const t = L360[lang];
  /** Texte d'un tableau : modifiable en mode modification, sinon tel quel (renvois [n] cliquables). */
  const f = (path: string, value: string): ReactNode => (edit ? <Ed path={path} value={value} mode={edit} /> : value);
  /** Texte d'un paragraphe. */
  const fc = (path: string, value: string): ReactNode => (edit ? <Ed path={path} value={value} mode={edit} /> : <Cite text={value} />);
  const N = (n: number) => fmtNumber(n, lang);
  const pct = (n: number) => (lang === "fr" ? `${n} %` : `${n}%`);
  const E = (n: number) => fmtEuro(n, lang);
  const ready = settingsReady(s);
  const rate = Math.round(s.potentialRate * 1000) / 10;
  const split = s.yearSplit.map((x) => (lang === "fr" ? `${x} %` : `${x}%`)).join(" / ");
  const base = baseTotal(a);
  const accessible = baseTotal(a, true);
  const p = project(base, s);
  const pa = project(accessible, s);
  const score = globalScore(a);
  /** Tous les segments fermés (embargo, interdiction) : pas de projection commerciale. */
  const closed = a.regulatory.access.length > 0 && a.regulatory.access.every((x) => x.status === "closed");
  const showMoney = ready && base > 0 && !closed;
  const date = new Date(updatedAt).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric" });
  const head = (n: number | null, q: string) => (n === null ? (lang === "fr" ? "Non publié" : "Not published") : `${q ? `${q} ` : ""}${N(n)}`);

  const projRows = (pr: typeof p) =>
    pr.years.map((y) => [
      `${t.year} ${y.year}`,
      pct(y.share),
      N(y.units),
      ready ? E(y.revenue) : "—",
      ready ? E(y.purchase) : "—",
      ready ? E(y.margin) : "—",
    ]);
  const projHead = [t.year, t.phasing, t.units, t.revenue(ready ? E(s.resalePrice) : "—"), t.purchase(ready ? E(s.distributorPrice) : "—"), t.margin];
  const projTotal = (pr: typeof p) => [t.total3, pct(100), N(pr.units), ready ? E(pr.revenue) : "—", ready ? E(pr.purchase) : "—", ready ? E(pr.margin) : "—"];

  return (
    <article className="a360">
      <style>{CSS}</style>

      <header className="a360-cover">
        <div className="a360-band">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/netforce-logo.svg" alt="Netforce" className="a360-logo" />
        </div>
        <div className="a360-title">{t.title}</div>
        <div className="a360-product">{t.product}</div>
        <div className="a360-country">{edit ? <Ed path="country" value={a.country} mode={edit} /> : a.country.toUpperCase()}</div>
      </header>

      <Table
        head={[t.field, t.details]}
        widths={["28%", "72%"]}
        rows={[
          [t.territory, f("territory", a.territory)],
          [t.date, date],
          [t.recipient, recipient ? `${recipient} — ${lang === "fr" ? "document confidentiel" : "confidential document"}` : t.recipientValue],
          [t.distribution, t.distributionValue],
        ]}
      />

      <h2>{t.s1}</h2>
      <div className="a360-kpis">
        <div className="a360-kpi">
          <b>{base ? N(base) : "—"}</b>
          <span>{t.kBase}</span>
          <i>{f("baseLabel", a.baseLabel)}</i>
        </div>
        <div className="a360-kpi">
          <b>{base && !closed ? N(p.units) : "—"}</b>
          <span>
            {t.kUnits} ({pct(rate)})
          </span>
          <i>{t.kUnitsSub}</i>
        </div>
        <div className="a360-kpi">
          <b>{showMoney ? E(p.revenue) : "—"}</b>
          <span>{t.kRevenue}</span>
          <i>{ready ? t.atPair(E(s.resalePrice)) : ""}</i>
        </div>
        <div className="a360-kpi">
          <b>{showMoney ? E(p.margin) : "—"}</b>
          <span>{t.kMargin}</span>
          <i>{ready ? t.atPair(E(s.resalePrice - s.distributorPrice)) : ""}</i>
        </div>
      </div>
      {closed && (
        <p className="a360-warn">
          {lang === "fr"
            ? "Marché fermé à Netforce (voir section 3) : aucune projection commerciale n'est calculée."
            : "Market closed to Netforce (see section 3): no commercial projection is calculated."}
        </p>
      )}
      {!ready && !closed && (
        <p className="a360-warn">
          {lang === "fr"
            ? "Les prix ne sont pas encore réglés (Pays & distributeurs → Réglages) : les montants s'afficheront ensuite."
            : "Prices are not set yet (Countries & distributors → Settings): amounts will appear once they are."}
        </p>
      )}

      <h3>{t.s11(a.country)}</h3>
      <Table
        head={[t.segment, t.headcount, t.source]}
        widths={["34%", "18%", "48%"]}
        rows={a.segments.map((x, i) =>
          edit
            ? [
                <>
                  {f(`segments.${i}.name`, x.name)}
                  {x.accessible ? "" : " *"}
                </>,
                <>
                  {x.qualifier ? `${x.qualifier} ` : ""}
                  <Ed path={`segments.${i}.headcount`} value={x.headcount === null ? "" : String(x.headcount)} mode={edit} placeholder={lang === "fr" ? "Non publié" : "Not published"} />
                </>,
                f(`segments.${i}.source`, x.source),
              ]
            : [x.name + (x.accessible ? "" : " *"), head(x.headcount, x.qualifier), x.source],
        )}
        total={[t.totalBase, base ? N(base) : "—", t.totalBaseSrc]}
      />
      <p className="a360-note">
        {fc("baseNote", a.baseNote)}
        {a.segments.some((x) => !x.accessible) && (
          <>
            {" "}
            {lang === "fr" ? "* Segment non retenu dans le scénario ajusté (1.3)." : "* Segment excluded from the adjusted scenario (1.3)."}
          </>
        )}
      </p>

      {base > 0 && !closed && (
        <>
          <h3>{t.s12(rate)}</h3>
          <p>{t.s12Lead(rate, split, ready ? E(s.resalePrice) : "—", ready ? E(s.distributorPrice) : "—")}</p>
          <Table head={projHead} rows={projRows(p)} total={projTotal(p)} />
          {ready && <p className="a360-note">{t.marginNote(E(s.resalePrice), E(s.distributorPrice))}</p>}
        </>
      )}

      {accessible > 0 && accessible !== base && (
        <>
          <h3>{t.s13}</h3>
          <p>{t.s13Lead(N(accessible))}</p>
          <Table head={projHead} rows={projRows(pa)} total={projTotal(pa)} />
        </>
      )}

      <h3>{t.s14}</h3>
      <Table head={[t.phase, t.timing, t.targets, t.objective]} widths={["12%", "14%", "40%", "34%"]} rows={a.phases.map((x, i) => [f(`phases.${i}.phase`, x.phase), f(`phases.${i}.timing`, x.timing), f(`phases.${i}.targets`, x.targets), f(`phases.${i}.objective`, x.objective)])} />

      <h2>{t.s2}</h2>
      <Table
        head={[t.competitor, t.presence(a.country), t.price, t.positioning]}
        widths={["22%", "36%", "18%", "24%"]}
        rows={a.competitors.map((x, i) => [f(`competitors.${i}.name`, x.name), f(`competitors.${i}.presence`, x.presence), f(`competitors.${i}.price`, x.price), f(`competitors.${i}.positioning`, x.positioning)])}
      />
      <h3>{t.advTitle}</h3>
      <Table head={[t.argument, t.detail, t.impact]} widths={["26%", "48%", "26%"]} rows={a.advantages.map((x, i) => [f(`advantages.${i}.argument`, x.argument), f(`advantages.${i}.detail`, x.detail), f(`advantages.${i}.impact`, x.impact)])} />
      {(edit || a.complementarity) && (
        <p className="a360-note">
          {fc("complementarity", a.complementarity)}
        </p>
      )}

      <h2>{t.s3(a.country)}</h2>
      <p>
        {fc("regulatory.intro", a.regulatory.intro)}
      </p>
      <h3>{t.s31}</h3>
      <p>
        {fc("regulatory.classification", a.regulatory.classification)}
      </p>
      <Table head={[t.question, t.assessment]} widths={["34%", "66%"]} rows={a.regulatory.qa.map((x, i) => [f(`regulatory.qa.${i}.question`, x.question), f(`regulatory.qa.${i}.answer`, x.answer)])} />
      <h3>{t.s32}</h3>
      <p>
        {fc("regulatory.operationalUse", a.regulatory.operationalUse)}
      </p>
      {(edit || a.regulatory.keyPoint) && (
        <div className="a360-key">
          <b>{t.keyPoint}</b> {fc("regulatory.keyPoint", a.regulatory.keyPoint)}
        </div>
      )}
      <h3>{t.s33}</h3>
      <Table
        head={[t.segment, t.access, t.legal]}
        widths={["30%", "18%", "52%"]}
        rows={a.regulatory.access.map((x, i) => [
          f(`regulatory.access.${i}.segment`, x.segment),
          edit ? (
            <select
              key="s"
              aria-label={t.access}
              value={x.status}
              onChange={(e) => edit.onEdit(`regulatory.access.${i}.status`, e.target.value)}
              style={{ color: STATUS_COLOR[x.status], fontWeight: 700, font: "inherit", border: "1px dashed #9FB3D9", borderRadius: 4, background: "#fff" }}
            >
              {(Object.keys(STATUS_COLOR) as AccessStatus[]).map((k) => (
                <option key={k} value={k}>
                  {t.status[k]}
                </option>
              ))}
            </select>
          ) : (
            <b key="s" style={{ color: STATUS_COLOR[x.status] }}>
              {t.status[x.status]}
            </b>
          ),
          f(`regulatory.access.${i}.conditions`, x.conditions),
        ])}
      />
      <h3>{t.s34}</h3>
      <Table head={[t.step, t.content, t.timeline]} widths={["32%", "48%", "20%"]} rows={a.regulatory.pathway.map((x, i) => [f(`regulatory.pathway.${i}.step`, x.step), f(`regulatory.pathway.${i}.content`, x.content), f(`regulatory.pathway.${i}.timeline`, x.timeline)])} />
      {(edit || a.regulatory.pathwayNote) && (
        <p className="a360-note">
          {fc("regulatory.pathwayNote", a.regulatory.pathwayNote)}
        </p>
      )}

      <h2>{t.s4}</h2>
      <Table head={[t.parameter, t.analysis]} widths={["30%", "70%"]} rows={a.customs.map((x, i) => [f(`customs.${i}.parameter`, x.parameter), f(`customs.${i}.analysis`, x.analysis)])} />

      <h2>{t.s5}</h2>
      <Table head={[t.stakeholder, t.role, t.approach]} widths={["32%", "40%", "28%"]} rows={a.decisionMakers.map((x, i) => [f(`decisionMakers.${i}.stakeholder`, x.stakeholder), f(`decisionMakers.${i}.role`, x.role), f(`decisionMakers.${i}.access`, x.access)])} />
      <p>
        <b>{t.procurement}</b> {fc("procurement", a.procurement)}
      </p>
      <p>
        <b>{t.budget}</b> {fc("budgetCycle", a.budgetCycle)}
      </p>
      <p>
        <b>{t.shows}</b> {fc("exhibitions", a.exhibitions)}
      </p>

      <h2>{t.s6}</h2>
      <Table head={[t.point, t.nature, t.action]} widths={["36%", "18%", "46%"]} rows={a.attention.map((x, i) => [f(`attention.${i}.point`, x.point), f(`attention.${i}.nature`, x.nature), f(`attention.${i}.action`, x.action)])} />

      <h2>{t.s7}</h2>
      <Table head={[t.factor, t.factorImpact]} widths={["50%", "50%"]} rows={a.accelerators.map((x, i) => [f(`accelerators.${i}.factor`, x.factor), f(`accelerators.${i}.impact`, x.impact)])} />

      <h2>{t.s8}</h2>
      <Table
        head={[t.criterion, t.weight, t.score5, t.weighted, t.rationale]}
        widths={["24%", "11%", "10%", "11%", "44%"]}
        rows={SCORE_KEYS.map((k) => [
          t.criteria[k],
          pct(SCORE_WEIGHTS[k]),
          edit ? (
            <Ed key="n" path={`scores.${k}.score`} value={a.scores[k].score.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { minimumFractionDigits: 1 })} mode={edit} />
          ) : (
            a.scores[k].score.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { minimumFractionDigits: 1 })
          ),
          ((SCORE_WEIGHTS[k] / 100) * a.scores[k].score).toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { minimumFractionDigits: 3, maximumFractionDigits: 3 }),
          f(`scores.${k}.rationale`, a.scores[k].rationale),
        ])}
        total={[t.global, pct(100), "", <b key="g">{score.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB", { minimumFractionDigits: 2 })} / 5</b>, ""]}
      />
      <div className="a360-key">
        <b>{t.classification}</b> {scoreClass(score, lang)}
      </div>

      <h2>{t.s9}</h2>
      {a.conclusion.map((c, i) => (
        <p key={i}>{fc(`conclusion.${i}`, c)}</p>
      ))}
      {(edit || a.recommendation) && (
        <div className="a360-reco">
          <b>{t.recommendation}</b> {f("recommendation", a.recommendation)}
        </div>
      )}

      <h2>{t.s10}</h2>
      <table className="a360-table a360-sources">
        <colgroup>
          <col style={{ width: "8%" }} />
          <col style={{ width: "92%" }} />
        </colgroup>
        <thead>
          <tr>
            <th>{t.ref}</th>
            <th>{t.source}</th>
          </tr>
        </thead>
        <tbody>
          {a.sources.map((x, i) => (
            <tr key={i} id={`src-${i + 1}`}>
              <td>[{i + 1}]</td>
              <td>
                {f(`sources.${i}.text`, x.text)}
                {edit && (
                  <>
                    {" — "}
                    <Ed path={`sources.${i}.url`} value={x.url ?? ""} mode={edit} placeholder="https://…" />
                  </>
                )}
                {!edit && x.url && (
                  <>
                    {" — "}
                    <a href={x.url} target="_blank" rel="noopener noreferrer">
                      {x.url}
                    </a>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <footer className="a360-footer">
        {t.footer} — {t.updated} : {date}
      </footer>
    </article>
  );
}

const CSS = `
.a360, .a360 * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.a360 { max-width: 190mm; margin: 0 auto; padding: 12mm 0 16mm; color: ${INK}; font-family: Arial, Helvetica, sans-serif; font-size: 10pt; line-height: 1.45; }
.a360 p { margin: 6px 0; }
.a360 h2 { background: ${NAVY}; color: #fff; font-size: 11.5pt; font-weight: 700; padding: 7px 10px; margin: 22px 0 10px; letter-spacing: .2px; break-after: avoid; }
.a360 h3 { color: ${NAVY}; font-size: 10.5pt; font-weight: 700; margin: 16px 0 6px; border-bottom: 2px solid ${BLUE}; padding-bottom: 3px; break-after: avoid; }
.a360-cover { text-align: center; padding: 6px 0 14px; }
.a360-band { background: ${NAVY}; padding: 14px 0; margin-bottom: 16px; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.a360-logo { height: 30px; margin: 0 auto; display: block; }
.a360-title { font-size: 20pt; font-weight: 800; color: ${NAVY}; letter-spacing: .5px; }
.a360-product { font-style: italic; color: ${MUTED}; margin-top: 2px; }
.a360-country { font-size: 16pt; font-weight: 800; color: ${BLUE}; margin-top: 8px; letter-spacing: 1px; }
.a360-table { width: 100%; border-collapse: collapse; margin: 6px 0 8px; table-layout: fixed; font-size: 9pt; }
.a360-table th { background: ${NAVY}; color: #fff; text-align: left; padding: 5px 7px; font-weight: 700; }
.a360-table td { border: 1px solid ${LINE}; padding: 5px 7px; vertical-align: top; overflow-wrap: anywhere; }
.a360-table tbody tr:nth-child(even) td { background: ${SOFT}; }
.a360-table tr { break-inside: avoid; }
.a360-total td { background: #E4ECF8 !important; font-weight: 700; }
.a360-kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 8px 0; }
.a360-kpi { border: 1px solid ${LINE}; border-top: 4px solid ${BLUE}; padding: 8px; text-align: center; display: flex; flex-direction: column; gap: 2px; }
.a360-kpi b { font-size: 14pt; color: ${NAVY}; }
.a360-kpi span { font-weight: 700; font-size: 8.5pt; }
.a360-kpi i { color: ${MUTED}; font-size: 8pt; }
.a360-note { color: ${MUTED}; font-size: 8.5pt; font-style: italic; }
.a360-warn { background: #FFF4E5; border: 1px solid #F2C27B; padding: 6px 8px; font-size: 9pt; }
.a360-key { background: ${SOFT}; border-left: 4px solid ${BLUE}; padding: 8px 10px; margin: 8px 0; }
.a360-reco { background: ${NAVY}; color: #fff; padding: 9px 12px; margin: 10px 0; font-size: 10.5pt; }
.a360-ed { box-shadow: inset 0 -1px 0 #B9C8E6; border-radius: 2px; cursor: text; min-width: 1.5em; display: inline-block; }
.a360-ed:hover { background: #EEF4FF; }
.a360-ed:focus { outline: 2px solid ${BLUE}; background: #fff; }
.a360-ed:empty::before { content: attr(data-ph); color: #9AA3B5; }
.a360-changed { background: #FFF4C2; }
@media print { .a360-ed { box-shadow: none; } .a360-changed { background: none; } }
.a360-ref { color: ${BLUE}; text-decoration: none; font-size: 8pt; vertical-align: super; }
.a360-sources td a { color: ${BLUE}; word-break: break-all; }
.a360-footer { margin-top: 18px; border-top: 1px solid ${LINE}; padding-top: 6px; color: ${MUTED}; font-size: 8pt; text-align: center; }
@media (max-width: 720px) { .a360 { padding: 16px; } .a360-kpis { grid-template-columns: repeat(2, 1fr); } .a360-table { font-size: 8.5pt; } }
@page { size: A4; margin: 12mm; }
@media print { .a360 { padding: 0; max-width: none; } .a360-ref { color: ${INK}; } }
`;
