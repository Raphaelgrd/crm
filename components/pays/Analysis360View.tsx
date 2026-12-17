"use client";

import type { ReactNode } from "react";
import { L360, baseTotal, buildLocalChrome, project, type AccessStatus, type Analysis360 } from "@/lib/analysis360";
import { fmtEuro, fmtNumber, settingsReady, type Lang, type ProposalSettings } from "@/lib/distributorProposal";

// Analyse de marché 360° d'un pays, mise en page du modèle Netforce v5 (A4, prête à imprimer ou à enregistrer en PDF).
// Les chiffres de projection sont recalculés ici à partir des effectifs et des prix des réglages.
// Le score stratégique et la recommandation sont internes : ils restent sur la fiche du pays et ne figurent pas dans ce document,
// qui est envoyé aux distributeurs.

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
  /** Remplace une valeur entière (ajout ou suppression de lignes). */
  onSet: (path: string, value: unknown) => void;
  /** Chemins changés par l'assistant ou à la main, surlignés en jaune. */
  changed?: string[];
}

export function Ed({ path, value, mode, placeholder }: { path: string; value: string; mode: EditMode; placeholder?: string }) {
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

interface RowEdit {
  onAdd: () => void;
  onRemove: (i: number) => void;
  addLabel: string;
}

function Table({ head, rows, widths, total, rowEdit }: { head: ReactNode[]; rows: ReactNode[][]; widths?: string[]; total?: ReactNode[]; rowEdit?: RowEdit }) {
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
              <td key={j}>
                {typeof c === "string" ? <Cite text={c} /> : c}
                {rowEdit && j === r.length - 1 && (
                  <button type="button" className="a360-del a360-rowdel" title="Supprimer cette ligne" aria-label="Supprimer cette ligne" onClick={() => rowEdit.onRemove(i)}>
                    ×
                  </button>
                )}
              </td>
            ))}
          </tr>
        ))}
        {rowEdit && (
          <tr className="a360-addrow">
            <td colSpan={head.length}>
              <button type="button" className="a360-add" onClick={rowEdit.onAdd}>
                {rowEdit.addLabel}
              </button>
            </td>
          </tr>
        )}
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
  localChrome,
}: {
  a: Analysis360;
  settings: ProposalSettings;
  lang: Lang;
  updatedAt: string;
  /** Distributeur à qui le document est adressé (facultatif). */
  recipient?: string;
  /** Mode modification (absent : lecture seule). */
  edit?: EditMode;
  /** Étiquettes traduites de la 3ᵉ langue (utilisées seulement quand lang === "local"). */
  localChrome?: Record<string, string> | null;
}) {
  // 3ᵉ langue : étiquettes traduites + phrases calculées avec chiffres vivants ; sinon FR / EN (repli EN).
  const t = lang === "local" ? buildLocalChrome(localChrome) : lang === "en" ? L360.en : L360.fr;
  /** Texte d'un tableau : modifiable en mode modification, sinon tel quel (renvois [n] cliquables). */
  const f = (path: string, value: string): ReactNode => (edit ? <Ed path={path} value={value} mode={edit} /> : value);
  /** Texte fixe du modèle (titre, en-tête, mention) : modifiable, remplacé par labels[id] s'il a été changé. */
  const lb = (id: string, def: string): ReactNode => {
    const v = a.labels?.[id] ?? def;
    return edit ? <Ed path={`labels.${id}`} value={v} mode={edit} placeholder={def} /> : v;
  };
  const NEW = lang === "fr" ? "À compléter" : "To be completed";
  /** Ajout et suppression de lignes d'un tableau en mode modification. */
  const rowsOf = (path: string, list: unknown[], blank: unknown): RowEdit | undefined =>
    edit
      ? {
          onAdd: () => edit.onSet(path, [...list, blank]),
          onRemove: (i: number) => edit.onSet(path, list.filter((_, j) => j !== i)),
          addLabel: lang === "fr" ? "+ Ajouter une ligne" : "+ Add a row",
        }
      : undefined;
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
  /** Tous les segments fermés (embargo, interdiction) : pas de projection commerciale. */
  const closed = a.regulatory.access.length > 0 && a.regulatory.access.every((x) => x.status === "closed");
  const showMoney = ready && base > 0 && !closed;
  const date = new Date(updatedAt).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric" });
  const head = (n: number | null, q: string) => (n === null ? (lang === "fr" ? "Non publié" : "Not published") : `${q ? `${q} ` : ""}${N(n)}`);

  const projRows = (pr: typeof p) =>
    pr.years.map((y) => [
      lb(`proj_year${y.year}`, `${t.year} ${y.year}`),
      pct(y.share),
      N(y.units),
      ready ? E(y.revenue) : "—",
      ready ? E(y.purchase) : "—",
      ready ? E(y.margin) : "—",
    ]);
  const projHead = [t.year, t.phasing, t.units, t.revenue(ready ? E(s.resalePrice) : "—"), t.purchase(ready ? E(s.distributorPrice) : "—"), t.margin];
  const projTotal = (pr: typeof p) => [lb("proj_total", t.total3), pct(100), N(pr.units), ready ? E(pr.revenue) : "—", ready ? E(pr.purchase) : "—", ready ? E(pr.margin) : "—"];

  return (
    <article className="a360">
      <style>{CSS}</style>

      <header className="a360-cover">
        <div className="a360-band">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/netforce-logo.svg" alt="Netforce" className="a360-logo" />
        </div>
        <div className="a360-title">{lb("title", t.title)}</div>
        <div className="a360-product">{lb("product", t.product)}</div>
        <div className="a360-country">{edit ? <Ed path="country" value={a.country} mode={edit} /> : a.country.toUpperCase()}</div>
      </header>

      <Table
        head={[lb("field", t.field), lb("details", t.details)]}
        widths={["28%", "72%"]}
        rows={[
          [lb("territory", t.territory), f("territory", a.territory)],
          [lb("date", t.date), lb("dateValue", date)],
          [lb("recipient", t.recipient), lb("recipientValue", recipient ? `${recipient} — ${lang === "fr" ? "document confidentiel" : "confidential document"}` : t.recipientValue)],
          [lb("distribution", t.distribution), lb("distributionValue", t.distributionValue)],
        ]}
      />

      <h2>{lb("s1", t.s1)}</h2>
      <div className="a360-kpis">
        <div className="a360-kpi">
          <b>{base ? N(base) : "—"}</b>
          <span>{lb("kBase", t.kBase)}</span>
          <i>{f("baseLabel", a.baseLabel)}</i>
        </div>
        <div className="a360-kpi">
          <b>{base && !closed ? N(p.units) : "—"}</b>
          <span>
            {lb("kUnits", t.kUnits)} ({pct(rate)})
          </span>
          <i>{lb("kUnitsSub", t.kUnitsSub)}</i>
        </div>
        <div className="a360-kpi">
          <b>{showMoney ? E(p.revenue) : "—"}</b>
          <span>{lb("kRevenue", t.kRevenue)}</span>
          <i>{ready ? lb("atPair", t.atPair(E(s.resalePrice))) : ""}</i>
        </div>
        <div className="a360-kpi">
          <b>{showMoney ? E(p.margin) : "—"}</b>
          <span>{lb("kMargin", t.kMargin)}</span>
          <i>{ready ? lb("atPair_2", t.atPair(E(s.resalePrice - s.distributorPrice))) : ""}</i>
        </div>
      </div>
      {edit && (
        <p className="a360-hint">
          {lang === "fr"
            ? "Les chiffres des encadrés et des tableaux de projection sont calculés automatiquement : modifie les effectifs du tableau 1.1, ou les prix dans Pays & distributeurs → Réglages."
            : "Figures in the boxes and projection tables are calculated automatically: edit the headcounts in table 1.1, or the prices in Countries & distributors → Settings."}
        </p>
      )}
      {closed && (
        <p className="a360-warn">
          {lb("warnClosed", lang === "fr" ? "Marché fermé à Netforce (voir section 3) : aucune projection commerciale n'est calculée." : "Market closed to Netforce (see section 3): no commercial projection is calculated.")}
        </p>
      )}
      {!ready && !closed && (
        <p className="a360-warn">
          {lb("warnPrices", lang === "fr" ? "Les prix ne sont pas encore réglés (Pays & distributeurs → Réglages) : les montants s'afficheront ensuite." : "Prices are not set yet (Countries & distributors → Settings): amounts will appear once they are.")}
        </p>
      )}

      <h3>{lb("s11", t.s11(a.country))}</h3>
      <Table
        head={[lb("segment", t.segment), lb("headcount", t.headcount), lb("source", t.source)]}
        widths={["34%", "18%", "48%"]}
        rowEdit={rowsOf("segments", a.segments, { name: NEW, headcount: null, qualifier: "", source: "", accessible: true })}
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
        total={[lb("totalBase", t.totalBase), base ? N(base) : "—", lb("totalBaseSrc", t.totalBaseSrc)]}
      />
      <p className="a360-note">
        {fc("baseNote", a.baseNote)}
        {a.segments.some((x) => !x.accessible) && (
          <>
            {" "}
            {lb("starNote", lang === "fr" ? "* Segment non retenu dans le scénario ajusté (1.3)." : "* Segment excluded from the adjusted scenario (1.3).")}
          </>
        )}
      </p>

      {base > 0 && !closed && (
        <>
          <h3>{lb("s12", t.s12(rate))}</h3>
          <p>{lb("s12Lead", t.s12Lead(rate, split, ready ? E(s.resalePrice) : "—", ready ? E(s.distributorPrice) : "—"))}</p>
          <Table head={projHead.map((h, j) => lb(`proj_h${j}`, h))} rows={projRows(p)} total={projTotal(p)} />
          {ready && <p className="a360-note">{lb("marginNote", t.marginNote(E(s.resalePrice), E(s.distributorPrice)))}</p>}
        </>
      )}

      {accessible > 0 && accessible !== base && (
        <>
          <h3>{lb("s13", t.s13)}</h3>
          <p>{lb("s13Lead", t.s13Lead(N(accessible)))}</p>
          <Table head={projHead.map((h, j) => lb(`proj_h${j}`, h))} rows={projRows(pa)} total={projTotal(pa)} />
        </>
      )}

      <h3>{lb("s14", t.s14)}</h3>
      <Table head={[lb("phase", t.phase), lb("timing", t.timing), lb("targets", t.targets), lb("objective", t.objective)]} widths={["12%", "14%", "40%", "34%"]} rowEdit={rowsOf("phases", a.phases, { phase: NEW, timing: "", targets: "", objective: "" })}
        rows={a.phases.map((x, i) => [f(`phases.${i}.phase`, x.phase), f(`phases.${i}.timing`, x.timing), f(`phases.${i}.targets`, x.targets), f(`phases.${i}.objective`, x.objective)])} />

      <h2>{lb("s2", t.s2)}</h2>
      <Table
        head={[lb("competitor", t.competitor), lb("presence", t.presence(a.country)), lb("price", t.price), lb("positioning", t.positioning)]}
        widths={["22%", "36%", "18%", "24%"]}
        rowEdit={rowsOf("competitors", a.competitors, { name: NEW, presence: "", price: "", positioning: "" })}
        rows={a.competitors.map((x, i) => [f(`competitors.${i}.name`, x.name), f(`competitors.${i}.presence`, x.presence), f(`competitors.${i}.price`, x.price), f(`competitors.${i}.positioning`, x.positioning)])}
      />
      <h3>{lb("advTitle", t.advTitle)}</h3>
      <Table head={[lb("argument", t.argument), lb("detail", t.detail), lb("impact", t.impact)]} widths={["26%", "48%", "26%"]} rowEdit={rowsOf("advantages", a.advantages, { argument: NEW, detail: "", impact: "" })}
        rows={a.advantages.map((x, i) => [f(`advantages.${i}.argument`, x.argument), f(`advantages.${i}.detail`, x.detail), f(`advantages.${i}.impact`, x.impact)])} />
      {(edit || a.complementarity) && (
        <p className="a360-note">
          {fc("complementarity", a.complementarity)}
        </p>
      )}

      <h2>{lb("s3", t.s3(a.country))}</h2>
      <p>
        {fc("regulatory.intro", a.regulatory.intro)}
      </p>
      <h3>{lb("s31", t.s31)}</h3>
      <p>
        {fc("regulatory.classification", a.regulatory.classification)}
      </p>
      <Table head={[lb("question", t.question), lb("assessment", t.assessment)]} widths={["34%", "66%"]} rowEdit={rowsOf("regulatory.qa", a.regulatory.qa, { question: NEW, answer: "" })}
        rows={a.regulatory.qa.map((x, i) => [f(`regulatory.qa.${i}.question`, x.question), f(`regulatory.qa.${i}.answer`, x.answer)])} />
      <h3>{lb("s32", t.s32)}</h3>
      <p>
        {fc("regulatory.operationalUse", a.regulatory.operationalUse)}
      </p>
      {(edit || a.regulatory.keyPoint) && (
        <div className="a360-key">
          <b>{lb("keyPoint", t.keyPoint)}</b> {fc("regulatory.keyPoint", a.regulatory.keyPoint)}
        </div>
      )}
      <h3>{lb("s33", t.s33)}</h3>
      <Table
        head={[lb("segment_2", t.segment), lb("access", t.access), lb("legal", t.legal)]}
        widths={["30%", "18%", "52%"]}
        rowEdit={rowsOf("regulatory.access", a.regulatory.access, { segment: NEW, status: "evaluate", conditions: "" })}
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
      <h3>{lb("s34", t.s34)}</h3>
      <Table head={[lb("step", t.step), lb("content", t.content), lb("timeline", t.timeline)]} widths={["32%", "48%", "20%"]} rowEdit={rowsOf("regulatory.pathway", a.regulatory.pathway, { step: NEW, content: "", timeline: "" })}
        rows={a.regulatory.pathway.map((x, i) => [f(`regulatory.pathway.${i}.step`, x.step), f(`regulatory.pathway.${i}.content`, x.content), f(`regulatory.pathway.${i}.timeline`, x.timeline)])} />
      {(edit || a.regulatory.pathwayNote) && (
        <p className="a360-note">
          {fc("regulatory.pathwayNote", a.regulatory.pathwayNote)}
        </p>
      )}

      <h2>{lb("s4", t.s4)}</h2>
      <Table head={[lb("parameter", t.parameter), lb("analysis", t.analysis)]} widths={["30%", "70%"]} rowEdit={rowsOf("customs", a.customs, { parameter: NEW, analysis: "" })}
        rows={a.customs.map((x, i) => [f(`customs.${i}.parameter`, x.parameter), f(`customs.${i}.analysis`, x.analysis)])} />

      <h2>{lb("s5", t.s5)}</h2>
      <Table head={[lb("stakeholder", t.stakeholder), lb("role", t.role), lb("approach", t.approach)]} widths={["32%", "40%", "28%"]} rowEdit={rowsOf("decisionMakers", a.decisionMakers, { stakeholder: NEW, role: "", access: "" })}
        rows={a.decisionMakers.map((x, i) => [f(`decisionMakers.${i}.stakeholder`, x.stakeholder), f(`decisionMakers.${i}.role`, x.role), f(`decisionMakers.${i}.access`, x.access)])} />
      <p>
        <b>{lb("procurement", t.procurement)}</b> {fc("procurement", a.procurement)}
      </p>
      <p>
        <b>{lb("budget", t.budget)}</b> {fc("budgetCycle", a.budgetCycle)}
      </p>
      <p>
        <b>{lb("shows", t.shows)}</b> {fc("exhibitions", a.exhibitions)}
      </p>

      <h2>{lb("s6", t.s6)}</h2>
      <Table head={[lb("point", t.point), lb("nature", t.nature), lb("action", t.action)]} widths={["36%", "18%", "46%"]} rowEdit={rowsOf("attention", a.attention, { point: NEW, nature: "", action: "" })}
        rows={a.attention.map((x, i) => [f(`attention.${i}.point`, x.point), f(`attention.${i}.nature`, x.nature), f(`attention.${i}.action`, x.action)])} />

      <h2>{lb("s7", t.s7)}</h2>
      <Table head={[lb("factor", t.factor), lb("factorImpact", t.factorImpact)]} widths={["50%", "50%"]} rowEdit={rowsOf("accelerators", a.accelerators, { factor: NEW, impact: "" })}
        rows={a.accelerators.map((x, i) => [f(`accelerators.${i}.factor`, x.factor), f(`accelerators.${i}.impact`, x.impact)])} />

      <h2>{lb("s9", t.s9)}</h2>
      {a.conclusion.map((c, i) => (
        <p key={i}>
          {fc(`conclusion.${i}`, c)}
          {edit && (
            <button type="button" className="a360-del" title="Supprimer ce paragraphe" aria-label="Supprimer ce paragraphe" onClick={() => edit.onSet("conclusion", a.conclusion.filter((_, j) => j !== i))}>
              ×
            </button>
          )}
        </p>
      ))}
      {edit && (
        <button type="button" className="a360-add" onClick={() => edit.onSet("conclusion", [...a.conclusion, NEW])}>
          {lang === "fr" ? "+ Ajouter un paragraphe" : "+ Add a paragraph"}
        </button>
      )}

      <h2>{lb("s10", t.s10)}</h2>
      <table className="a360-table a360-sources">
        <colgroup>
          <col style={{ width: "8%" }} />
          <col style={{ width: "92%" }} />
        </colgroup>
        <thead>
          <tr>
            <th>{lb("ref", t.ref)}</th>
            <th>{lb("source_2", t.source)}</th>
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
                {edit && (
                  <button type="button" className="a360-del" title="Supprimer cette source" aria-label="Supprimer cette source" onClick={() => edit.onSet("sources", a.sources.filter((_, j) => j !== i))}>
                    ×
                  </button>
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
          {edit && (
            <tr className="a360-addrow">
              <td colSpan={2}>
                <button type="button" className="a360-add" onClick={() => edit.onSet("sources", [...a.sources, { text: NEW }])}>
                  {lang === "fr" ? "+ Ajouter une source" : "+ Add a source"}
                </button>
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <footer className="a360-footer">
        {lb("footer", t.footer)} — {lb("updated", t.updated)} : {lb("footerDate", date)}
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
.a360-del { margin-left: 6px; border: 1px solid #E3B4AE; background: #fff; color: #B42318; border-radius: 4px; font-size: 9pt; line-height: 1; padding: 1px 5px; cursor: pointer; vertical-align: middle; }
.a360-add { border: 1px dashed #9FB3D9; background: #F3F6FB; color: ${BLUE}; border-radius: 4px; font-size: 9pt; padding: 3px 10px; cursor: pointer; margin: 4px 0; }
.a360-table td:last-child { position: relative; }
.a360-rowdel { position: absolute; right: -30px; top: 6px; margin: 0; opacity: 0; transition: opacity .12s; }
.a360-table tr:hover .a360-rowdel, .a360-rowdel:focus { opacity: 1; }
@media (hover: none), (max-width: 820px) { .a360-rowdel { opacity: 1; position: static; margin-left: 6px; } }
.a360-addrow td { background: #fff !important; border-top: none; }
.a360-hint { color: ${MUTED}; font-size: 9pt; font-style: italic; }
@media print { .a360-del, .a360-add, .a360-addrow, .a360-hint { display: none !important; } .a360-ed { box-shadow: none; } .a360-changed { background: none; } }
.a360-ref { color: ${BLUE}; text-decoration: none; font-size: 8pt; vertical-align: super; }
.a360-sources td a { color: ${BLUE}; word-break: break-all; }
.a360-footer { margin-top: 18px; border-top: 1px solid ${LINE}; padding-top: 6px; color: ${MUTED}; font-size: 8pt; text-align: center; }
@media (max-width: 720px) { .a360 { padding: 16px; } .a360-kpis { grid-template-columns: repeat(2, 1fr); } .a360-table { font-size: 8.5pt; } }
@page { size: A4; margin: 12mm; }
@media print { .a360 { padding: 0; max-width: none; } .a360-ref { color: ${INK}; } }
`;
