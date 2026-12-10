"use client";

import { useEffect, useMemo, useState } from "react";
import { copyElementText } from "@/lib/copyText";
import { downloadPdf } from "@/lib/downloadPdf";
import Link from "next/link";
import {
  CONTINENT_EN,
  TEXTS,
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

/** Rendu du dossier (3 pages A4) à partir d'un pays et des réglages. */
export function DossierView({
  country: c,
  settings: s,
  lang,
  recipient,
  optionIds = [],
}: {
  country: MarketCountry;
  settings: ProposalSettings;
  lang: Lang;
  recipient: string;
  /** Options choisies pour ce dossier (dans l'ordre des réglages). */
  optionIds?: string[];
}) {
  const t = TEXTS[lang];
  const p = useMemo(() => computeProposal(c, s), [c, s]);
  const name = countryName(c, lang);
  const [copied, setCopied] = useState<"" | "ok" | "ko">("");
  /** « busy » pendant la création du PDF, sinon message d'erreur (vide : rien). */
  const [pdf, setPdf] = useState("");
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
  const continent =
    lang === "en" ? (CONTINENT_EN[c.continent] ?? c.continent) : c.continent;
  const N = (n: number) => fmtNumber(n, lang);
  const E = (n: number) => fmtEuro(n, lang);
  const options = s.options.filter((o) => optionIds.includes(o.id));
  const hasOptions = options.length > 0;
  // Avec des options : elles suivent la proposition (04) ; l'accompagnement et les étapes passent sur une 4e page.
  const num = (n: number) => String(hasOptions ? n + 1 : n).padStart(2, "0");
  const optionPrice = (o: (typeof options)[number]) =>
    o.unit === "included"
      ? t.included
      : o.unit === "pair"
        ? `${E(o.price)} ${t.perPair}`
        : `${E(o.price)} (${t.flat})`;
  const market: [string, string][] = [
    [t.population, c.population ? N(c.population) : "—"],
    [t.police, c.police ? N(c.police) : "—"],
    [t.military, c.military ? N(c.military) : "—"],
    [t.security, c.security ? N(c.security) : "—"],
  ];

  // Accompagnement, étapes, mention et contact : fin de la page 3, ou page 4 quand il y a des options.
  const closing = (
    <>
      <div className="two" style={{ marginTop: hasOptions ? 0 : "8mm" }}>
        <div>
          <div className="eyebrow">{num(4)}</div>
          <h2>{t.supportTitle}</h2>
          <ul className="ticks">
            {t.support.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
        <div>
          <div className="eyebrow">{num(5)}</div>
          <h2>{t.stepsTitle}</h2>
          <ol className="steps">
            {t.steps.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ol>
        </div>
      </div>
      <p className="note">{t.disclaimer}</p>
      {(s.contactName || s.contactEmail || s.contactPhone) && (
        <div style={{ marginTop: "5mm", fontSize: "10pt" }}>
          <span className="eyebrow" style={{ marginRight: "3mm" }}>
            {t.contact}
          </span>
          {[s.contactName, s.contactEmail, s.contactPhone]
            .filter(Boolean)
            .join(" · ")}
        </div>
      )}
    </>
  );

  return (
    <div className="dossier">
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
        @media print { html, body { background: #fff; } .bar { display: none; } h1 { background: none; color: #E4E9F7; } .page { margin: 0; box-shadow: none; } }
      `}</style>

      <div className="bar">
        <Link className="back" href="/pays">
          ← Retour
        </Link>
        <span>
          {name} · {lang.toUpperCase()}
          {recipient ? ` · ${recipient}` : ""}
        </span>
        <button
          type="button"
          disabled={pdf === "busy"}
          onClick={async () => {
            setPdf("busy");
            try {
              await downloadPdf(".dossier", `Proposition-commerciale-${name}-${lang.toUpperCase()}`);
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
      </div>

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
              HIGH-TECH TACTICAL GLOVE
            </div>
            <div style={{ marginTop: "auto", marginBottom: "22mm" }}>
              <div className="eyebrow">{t.docTitle}</div>
              <h1>{name}</h1>
              <div
                style={{ fontSize: "12pt", color: "#C3CCEA", marginTop: "3mm" }}
              >
                {continent}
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
                    <span style={{ color: "#9FC2FF" }}>{t.preparedFor} : </span>
                    {recipient}
                  </div>
                )}
                <div>
                  <span style={{ color: "#9FC2FF" }}>{t.date} : </span>
                  {date}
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
              {t.confidential}
            </div>
          </div>
        </section>

        {/* 2. Vision et marché */}
        <section className="page">
          <div className="in">
            <div className="eyebrow">01</div>
            <h2>{t.visionTitle}</h2>
            <p className="lead">{t.visionLead}</p>
            <div className="facts">
              {t.facts.map(([a, b]) => (
                <div key={a} className="fact">
                  <b>{a}</b>
                  <span>{b}</span>
                </div>
              ))}
            </div>
            <p className="lead muted" style={{ marginBottom: "10mm" }}>
              {t.visionClose}
            </p>

            <div className="eyebrow">02</div>
            <h2>{t.marketTitle}</h2>
            <p className="lead muted">{t.marketLead(name)}</p>
            <table style={{ marginTop: "3mm" }}>
              <tbody>
                {market.map(([k, v]) => (
                  <tr key={k}>
                    <td>{k}</td>
                    <td className="r">{v}</td>
                  </tr>
                ))}
                <tr className="total">
                  <td>{t.forces}</td>
                  <td className="r">{N(p.forces)}</td>
                </tr>
              </tbody>
            </table>
            <div className="kpis">
              <div className="kpi">
                <div className="l">{t.potential}</div>
                <div className="v">{N(p.potential)}</div>
                <div className="n">{t.potentialNote(s.potentialRate)}</div>
              </div>
              <div className="kpi">
                <div className="l">{t.crime}</div>
                <div className="v">
                  {c.crimeIndex != null
                    ? `${c.crimeIndex.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB")} / 100`
                    : "—"}
                </div>
              </div>
              <div className="kpi">
                <div className="l">{t.safety}</div>
                <div className="v">
                  {c.safetyIndex != null
                    ? `${c.safetyIndex.toLocaleString(lang === "fr" ? "fr-FR" : "en-GB")} / 100`
                    : "—"}
                </div>
              </div>
            </div>
            {c.sources && Object.keys(c.sources).length > 0 && (
              <p className="muted" style={{ fontSize: 11, marginTop: 14 }}>
                Sources{lang === "fr" ? " :" : ":"}{" "}
                {[...new Set(Object.values(c.sources))]
                  .map((x) =>
                    lang === "en"
                      ? String(x)
                          .replace(/Banque mondiale/g, "World Bank")
                          .replace(/édition/g, "edition")
                          .replace(/mi-année/g, "mid-year")
                      : x,
                  )
                  .join(" · ")}
              </p>
            )}
          </div>
          <div className="foot">
            <span>
              NETFORCE · {t.docTitle} · {name}
            </span>
            <span>{t.confidential}</span>
          </div>
        </section>

        {/* 3. Proposition, accompagnement, étapes */}
        <section className="page">
          <div className="in">
            <div className="eyebrow">03</div>
            <h2>{t.offerTitle}</h2>
            <p className="lead muted">{t.offerLead(s.exclusivityYears)}</p>
            <table style={{ marginTop: "3mm" }}>
              <thead>
                <tr>
                  <th>{t.year}</th>
                  <th className="r">{t.share}</th>
                  <th className="r">{t.pairs}</th>
                  <th className="r">{t.amount}</th>
                </tr>
              </thead>
              <tbody>
                {p.years.map((y) => (
                  <tr key={y.year}>
                    <td>
                      {t.year} {y.year}
                    </td>
                    <td className="r">{y.share} %</td>
                    <td className="r">{N(y.pairs)}</td>
                    <td className="r">{E(y.amount)}</td>
                  </tr>
                ))}
                <tr className="total">
                  <td>{t.total}</td>
                  <td className="r">100 %</td>
                  <td className="r">{N(p.contractPairs)}</td>
                  <td className="r">{E(p.contractAmount)}</td>
                </tr>
              </tbody>
            </table>
            <div className="kpis">
              <div className="kpi">
                <div className="l">{t.firstOrder}</div>
                <div className="v">{E(p.firstOrderAmount)}</div>
                <div className="n">
                  {N(p.firstOrderPairs)} {t.pairs.toLowerCase()} ·{" "}
                  {t.deposit(s.depositRate)} : {E(p.deposit)}
                </div>
              </div>
              <div className="kpi">
                <div className="l">{t.turnover}</div>
                <div className="v">{E(p.resaleTurnover)}</div>
                <div className="n">
                  {t.resalePrice} : {E(s.resalePrice)} {t.perPair}
                </div>
              </div>
              <div className="kpi">
                <div className="l">{t.margin}</div>
                <div className="v">{E(p.distributorMargin)}</div>
                <div className="n">
                  {t.marginRate} {Math.round(p.marginRate * 100)} % ·{" "}
                  {t.unitPrice} : {E(s.distributorPrice)}
                </div>
              </div>
            </div>
            <p className="note">{t.basis(s.contractRate)}</p>

            {hasOptions ? (
              <div style={{ marginTop: "9mm" }}>
                <div className="eyebrow">04</div>
                <h2>{t.optionsTitle}</h2>
                <p className="lead muted">{t.optionsLead}</p>
                <table style={{ marginTop: "3mm" }}>
                  <thead>
                    <tr>
                      <th>{t.option}</th>
                      <th className="r">{t.price}</th>
                      <th className="r">{t.over3}</th>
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
                              {lang === "en" ? o.nameEn : o.nameFr}
                            </b>
                            {desc && (
                              <div
                                style={{
                                  fontSize: "8.5pt",
                                  color: MUTED,
                                  marginTop: "0.6mm",
                                }}
                              >
                                {desc}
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
            <span>{t.confidential}</span>
          </div>
        </section>

        {hasOptions && (
          <section className="page">
            <div className="in">{closing}</div>
            <div className="foot">
              <span>NETFORCE · netforce-defense.com</span>
              <span>{t.confidential}</span>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
