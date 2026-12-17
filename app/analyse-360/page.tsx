"use client";

import { askConfirm } from "@/lib/ui/dialogs";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { authFetch, useCrmUser } from "@/lib/rapport";
import { cleanSettings, type Lang, type ProposalSettings } from "@/lib/distributorProposal";
import { cleanAnalysis, type Analysis360Doc } from "@/lib/analysis360";
import { Analysis360View } from "@/components/pays/Analysis360View";
import { copyElementText } from "@/lib/copyText";
import { downloadPdf } from "@/lib/downloadPdf";
import { setPath, typedValue } from "@/lib/analysis360Edit";
import { Analysis360Assistant, type AssistantTurn } from "@/components/pays/Analysis360Assistant";
import type { Analysis360 } from "@/lib/analysis360";

// Analyse de marché 360° d'un pays (FR / EN), prête à imprimer ou à enregistrer en PDF.
// Ouverte depuis « Pays & distributeurs » : /analyse-360?pays=<code ISO ou id de la fiche>&lang=fr|en
// « Mettre à jour » : recherche web, réécriture en français, puis traduction anglaise (trois appels successifs).

type Step = "research" | "write" | "translate" | "local";
const STEPS: { step: Step; label: string }[] = [
  { step: "research", label: "Recherche des dernières informations sur le web" },
  { step: "write", label: "Réécriture de l'analyse en français" },
  { step: "translate", label: "Traduction en anglais" },
  { step: "local", label: "Traduction dans la langue du pays" },
];

const btn = (on: boolean) => ({
  padding: "7px 14px",
  borderRadius: 8,
  border: on ? "1px solid transparent" : "1px solid #D9DEEA",
  background: on ? "#0B1733" : "#fff",
  color: on ? "#fff" : "#16223D",
  fontWeight: 600,
  fontSize: 14,
  cursor: "pointer",
});

/** Menu « Exporter » : PDF, copie du texte, proposition commerciale. */
function ExportMenu({ copied, pdf, onPdf, onPrint, onCopy, proposalHref }: { copied: "" | "ok" | "ko"; pdf: string; onPdf: () => void; onPrint: () => void; onCopy: () => void; proposalHref: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button type="button" className="tb-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} style={btn(false)}>
        {pdf === "busy" ? "Préparation du PDF…" : copied === "ok" ? "✓ Texte copié" : copied === "ko" ? "Copie impossible" : "Exporter ▾"}
      </button>
      {open && (
        <div
          role="menu"
          className="a360-menu"
          style={{ position: "absolute", right: 0, top: "calc(100% + 6px)", width: 270, background: "#fff", border: "1px solid #D9DEEA", borderRadius: 10, boxShadow: "0 8px 24px rgba(11,23,51,.12)", padding: 6, zIndex: 20 }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onPdf();
            }}
          >
            Télécharger en PDF
            <small>Le fichier se télécharge directement</small>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onCopy();
            }}
          >
            Copier le texte
            <small>À coller dans un e-mail ou un document</small>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onPrint();
            }}
          >
            Imprimer
            <small>Fenêtre d&apos;impression du navigateur</small>
          </button>
          <a role="menuitem" href={proposalHref}>
            Proposition commerciale →<small>Contrat 3 ans, première commande, options</small>
          </a>
        </div>
      )}
    </div>
  );
}

function Page() {
  const q = useSearchParams();
  const { user, loading } = useCrmUser();
  const key = q.get("pays") ?? "";
  const [lang, setLang] = useState<Lang>(q.get("lang") === "en" ? "en" : q.get("lang") === "local" ? "local" : "fr");
  const [doc, setDoc] = useState<Analysis360Doc | null>(null);
  const [settings, setSettings] = useState<ProposalSettings | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState<Step | null>(null);
  const [done, setDone] = useState<Step[]>([]);
  const [runError, setRunError] = useState("");
  /** Pays sans analyse : on propose de la créer. */
  const [missing, setMissing] = useState<{ name: string } | null>(null);
  const recipient = (q.get("pour") ?? "").slice(0, 120);
  const [copied, setCopied] = useState<"" | "ok" | "ko">("");
  /** « busy » pendant la création du PDF, sinon message d'erreur (vide : rien). */
  const [pdf, setPdf] = useState("");
  // Mode modification : brouillon de la langue affichée, modifiable à la main ou par l'assistant Claude.
  const [draft, setDraft] = useState<Analysis360 | null>(null);
  const [undo, setUndo] = useState<Analysis360[]>([]);
  const [changed, setChanged] = useState<string[]>([]);
  const [asked, setAsked] = useState<string[]>([]);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState("");
  const dirty = undo.length > 0;
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const load = useCallback(async () => {
    const r = await authFetch(`/api/pays/analyse360?pays=${encodeURIComponent(key)}`, { cache: "no-store" });
    const j = (await r.json()) as { doc?: Analysis360Doc; settings?: unknown; error?: string; canCreate?: boolean; name?: string };
    if (r.status === 404 && j.canCreate) {
      setMissing({ name: j.name ?? key });
      return;
    }
    if (!r.ok || !j.doc) throw new Error(j.error ?? `Erreur ${r.status}`);
    setMissing(null);
    setDoc(j.doc);
    setSettings(cleanSettings(j.settings));
  }, [key]);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      setError("Connecte-toi au CRM pour ouvrir cette analyse.");
      return;
    }
    if (!key) {
      setError("Aucun pays choisi.");
      return;
    }
    load().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [user, loading, key, load]);

  const shown = doc ? (lang === "en" ? (doc.en ?? doc.fr) : lang === "local" ? (doc.local ?? doc.fr ?? doc.en) : (doc.fr ?? doc.en)) : null;
  const a = draft ?? shown;
  useEffect(() => {
    if (a) document.title = `${lang === "fr" ? "Analyse 360°" : "360° Analysis"} — ${a.country} — NETFORCE`;
  }, [a, lang]);

  /** Lance les étapes à partir de `from` (permet de reprendre après une erreur). */
  const update = async (from: Step = "research") => {
    setRunError("");
    const start = STEPS.findIndex((s) => s.step === from);
    setDone(STEPS.slice(0, start).map((s) => s.step));
    for (const { step } of STEPS.slice(start)) {
      setRunning(step);
      try {
        const r = await authFetch("/api/pays/analyse360", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pays: key, step }),
        });
        const j = (await r.json().catch(() => ({}))) as { doc?: Analysis360Doc; error?: string };
        if (!r.ok) throw new Error(j.error ?? `Erreur ${r.status}`);
        if (j.doc) setDoc({ ...j.doc, fr: j.doc.fr ? cleanAnalysis(j.doc.fr) : null, en: j.doc.en ? cleanAnalysis(j.doc.en) : null, local: j.doc.local ? cleanAnalysis(j.doc.local) : null });
        setDone((d) => [...d, step]);
      } catch (e) {
        setRunError(`${STEPS.find((s) => s.step === step)!.label} : ${e instanceof Error ? e.message : String(e)}`);
        setRunning(null);
        return step;
      }
    }
    setRunning(null);
    return null;
  };
  const [failedAt, setFailedAt] = useState<Step | null>(null);
  const run = async (from?: Step) => {
    const failed = await update(from);
    setFailedAt(failed);
    // Création terminée : on charge l'analyse (prix des réglages compris).
    if (!failed && missing) await load().catch((e) => setError(e instanceof Error ? e.message : String(e)));
  };

  const progress = (running || done.length > 0 || runError) && (
    <div style={{ fontSize: 13, marginTop: 10 }}>
      <ol style={{ margin: 0, paddingLeft: 18 }}>
        {STEPS.map((s) => (
          <li key={s.step} style={{ color: done.includes(s.step) ? "#1C7C3A" : running === s.step ? "#0B1733" : "#5B6680", fontWeight: running === s.step ? 700 : 400 }}>
            {s.label}
            {done.includes(s.step) ? " ✓" : running === s.step ? " (une à quatre minutes)…" : ""}
          </li>
        ))}
      </ol>
      {runError && (
        <p style={{ color: "#B42318", margin: "6px 0 0" }}>
          {runError}{" "}
          {failedAt && (
            <button type="button" onClick={() => void run(failedAt)} style={{ ...btn(false), padding: "3px 10px", fontSize: 13 }}>
              Reprendre à cette étape
            </button>
          )}
        </p>
      )}
    </div>
  );

  if (missing && (!doc || !settings))
    return (
      <div style={{ maxWidth: 640, margin: "60px auto", padding: "0 16px", fontFamily: "system-ui, sans-serif", color: "#16223D" }}>
        <a href="/pays" style={{ ...btn(false), textDecoration: "none", display: "inline-block", marginBottom: 16 }}>
          ← Retour
        </a>
        <h1 style={{ fontSize: 22, margin: "0 0 8px" }}>Analyse 360° — {missing.name}</h1>
        <p style={{ color: "#5B6680", margin: "0 0 16px" }}>
          Ce pays n&apos;a pas encore d&apos;analyse 360°. Claude peut la créer : recherche sur le web (effectifs, réglementation, douane, décideurs, concurrents, salons), rédaction en
          français avec les sources, puis traduction en anglais. Compte cinq à dix minutes ; garde cet onglet ouvert.
        </p>
        <button type="button" disabled={!!running} onClick={() => void run()} style={{ ...btn(true), background: "#1E7ED9", opacity: running ? 0.6 : 1 }}>
          {running ? "Création en cours…" : "Créer l'analyse 360°"}
        </button>
        {progress}
      </div>
    );

  if (error) return <p style={{ padding: 40, fontFamily: "system-ui, sans-serif" }}>{error}</p>;
  if (!doc || !settings || !a) return <p style={{ padding: 40, fontFamily: "system-ui, sans-serif", color: "#5B6680" }}>Préparation de l&apos;analyse…</p>;

  const startEdit = () => {
    setDraft(shown);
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
    setEditError("");
  };
  const change = (next: Analysis360, paths: string[]) => {
    setUndo((u) => [...u, a!].slice(-30));
    setDraft(next);
    setChanged((c) => [...new Set([...c, ...paths])]);
  };
  const onEdit = (path: string, text: string) => {
    try {
      change(cleanAnalysis(setPath(a, path, typedValue(path, text))), [path]);
      setEditError("");
    } catch (e) {
      setEditError(e instanceof Error ? e.message : String(e));
    }
  };
  const onSet = (path: string, value: unknown) => {
    try {
      change(cleanAnalysis(setPath(a, path, value)), [path]);
      setEditError("");
    } catch (e) {
      setEditError(e instanceof Error ? e.message : String(e));
    }
  };
  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setEditError("");
    try {
      const summary = asked.length ? `Modifié avec l'assistant : ${asked.join(" · ")}` : "";
      const r = await authFetch("/api/pays/analyse360", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pays: key, lang, analysis: draft, summary }),
      });
      const j = (await r.json().catch(() => ({}))) as { doc?: Analysis360Doc; error?: string };
      if (!r.ok || !j.doc) throw new Error(j.error ?? `Erreur ${r.status}`);
      setDoc({ ...j.doc, fr: j.doc.fr ? cleanAnalysis(j.doc.fr) : null, en: j.doc.en ? cleanAnalysis(j.doc.en) : null, local: j.doc.local ? cleanAnalysis(j.doc.local) : null });
      setDraft(null);
      setUndo([]);
      setChanged([]);
    } catch (e) {
      setEditError(`Enregistrement impossible : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const updated = new Date(doc.updatedAt).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
  const proposalHref = `/proposition-pays?pays=${encodeURIComponent(doc.countryId)}&lang=${lang}${recipient ? `&pour=${encodeURIComponent(recipient)}` : ""}`;
  const copy = async () => {
    setCopied((await copyElementText("article.a360")) ? "ok" : "ko");
    setTimeout(() => setCopied(""), 2500);
  };
  const pdfDownload = async () => {
    setPdf("busy");
    try {
      await downloadPdf("article.a360", `Analyse-360-${a.country}-${lang === "local" ? (doc.localLang || "LOC").toUpperCase() : lang.toUpperCase()}`);
      setPdf("");
    } catch (e) {
      setPdf(e instanceof Error ? e.message : String(e));
    }
  };
  const undoLast = () => {
    setDraft(undo[undo.length - 1]);
    setUndo((u) => u.slice(0, -1));
  };
  const inner = { maxWidth: 1000, margin: "0 auto", padding: "0 16px" } as const;
  return (
    <>
      <style>{`@media print { .a360-bar { display: none !important; } }
.a360-tb button:disabled { cursor: default; }
.a360-tb .tb-btn:hover:not(:disabled) { background: #F3F6FB; }
.a360-menu a, .a360-menu button { display: block; width: 100%; text-align: left; padding: 8px 12px; border: none; background: none; font: inherit; font-size: 14px; color: #16223D; text-decoration: none; cursor: pointer; border-radius: 6px; }
.a360-menu a:hover, .a360-menu button:hover { background: #F3F6FB; }
.a360-menu small { display: block; color: #5B6680; font-size: 12px; }`}</style>
      <div className="a360-bar a360-tb" style={{ position: "sticky", top: 0, zIndex: 10, background: draft ? "#FFFBEB" : "#fff", borderBottom: `1px solid ${draft ? "#F3D58A" : "#D9DEEA"}`, fontFamily: "system-ui, sans-serif", color: "#16223D" }}>
        {draft ? (
          <div style={{ ...inner, paddingTop: 10, paddingBottom: 10, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            <span style={{ background: "#B36B00", color: "#fff", fontSize: 12, fontWeight: 700, padding: "3px 9px", borderRadius: 999, textTransform: "uppercase", letterSpacing: 0.4 }}>Modification</span>
            <span style={{ fontWeight: 600 }}>
              {a.country} · {lang === "fr" ? "version française" : "version anglaise"}
            </span>
            <span style={{ fontSize: 13, color: dirty ? "#B36B00" : "#5B6680" }}>
              {dirty ? `● ${undo.length} modification${undo.length > 1 ? "s" : ""} non enregistrée${undo.length > 1 ? "s" : ""}` : "Aucune modification"}
            </span>
            <span style={{ flex: 1 }} />
            <button type="button" className="tb-btn" disabled={!dirty} onClick={undoLast} style={{ ...btn(false), opacity: dirty ? 1 : 0.45 }} title="Revenir à l'état d'avant la dernière modification">
              ↶ Annuler
            </button>
            <button type="button" className="tb-btn" onClick={stopEdit} style={btn(false)} title={dirty ? "Quitter sans enregistrer les modifications" : "Revenir à la lecture"}>
              Quitter
            </button>
            <button type="button" disabled={saving || !dirty} onClick={() => void save()} style={{ ...btn(true), background: "#1C7C3A", opacity: saving || !dirty ? 0.5 : 1 }}>
              {saving ? "Enregistrement…" : "Enregistrer"}
            </button>
            <div style={{ flexBasis: "100%", fontSize: 12.5, color: "#7A5A12" }}>
              Clique sur n&apos;importe quel texte pour le modifier, ou demande à Claude ci-dessous. « + » et « × » ajoutent ou retirent des lignes.
              {editError && <span style={{ color: "#B42318", marginLeft: 8 }}>{editError}</span>}
            </div>
          </div>
        ) : (
          <div style={{ ...inner, paddingTop: 10, paddingBottom: 10, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            <a href="/pays" className="tb-btn" style={{ ...btn(false), textDecoration: "none", padding: "7px 10px" }} title="Retour à Pays & distributeurs" aria-label="Retour à Pays & distributeurs">
              ←
            </a>
            <div style={{ minWidth: 0, marginRight: "auto" }}>
              <div style={{ fontWeight: 700, fontSize: 16, lineHeight: 1.2 }}>Analyse 360° — {doc.fr?.country ?? a.country}</div>
              <div style={{ fontSize: 12.5, color: "#5B6680" }} title={doc.changeSummary || undefined}>
                {doc.seed ? "Version initiale" : "Mise à jour"} du {updated}
                {!doc.seed && doc.searches ? ` · ${doc.searches} recherches web` : ""}
              </div>
            </div>
            <div role="group" aria-label="Langue" style={{ display: "flex", border: "1px solid #D9DEEA", borderRadius: 8, overflow: "hidden" }}>
              {([{ l: "fr" as Lang, label: "FR", title: "Version française" }, { l: "en" as Lang, label: "EN", title: "Version anglaise" }, ...(doc.local ? [{ l: "local" as Lang, label: doc.localName || "Pays", title: `Version dans la langue du pays${doc.localName ? ` (${doc.localName})` : ""}` }] : [])]).map(({ l, label, title }) => (
                <button
                  key={l}
                  type="button"
                  aria-pressed={lang === l}
                  onClick={() => setLang(l)}
                  style={{ padding: "7px 12px", border: "none", borderLeft: l === "en" || l === "local" ? "1px solid #D9DEEA" : "none", background: lang === l ? "#0B1733" : "#fff", color: lang === l ? "#fff" : "#16223D", fontWeight: 600, fontSize: 14, cursor: "pointer" }}
                  title={title}
                >
                  {label}
                </button>
              ))}
            </div>
            {!doc.local && (
              <button
                type="button"
                className="tb-btn"
                disabled={!!running}
                onClick={() => void run("local")}
                style={{ ...btn(false), opacity: running ? 0.6 : 1 }}
                title="Claude traduit l'analyse dans la langue principale du pays (anglais et français restent disponibles)"
              >
                + Langue du pays
              </button>
            )}
            <button
              type="button"
              className="tb-btn"
              disabled={!!running}
              onClick={() => void run()}
              style={{ ...btn(false), opacity: running ? 0.6 : 1 }}
              title="Claude cherche les dernières informations sur le web, réécrit l'analyse puis la traduit (quelques minutes)"
            >
              {running ? "Mise à jour…" : "↻ Mettre à jour"}
            </button>
            <ExportMenu
              copied={copied}
              pdf={pdf}
              onPdf={() => void pdfDownload()}
              onPrint={() => window.print()}
              onCopy={() => void copy()}
              proposalHref={proposalHref}
            />
            <button type="button" disabled={!!running} onClick={startEdit} style={{ ...btn(true), opacity: running ? 0.6 : 1 }} title="Modifier le texte, ou demander à Claude de le faire">
              ✎ Modifier
            </button>
          </div>
        )}
        {pdf && pdf !== "busy" && (
          <div style={{ ...inner, paddingBottom: 10, fontSize: 13, color: "#B42318", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            {pdf}
            <button type="button" className="tb-btn" onClick={() => window.print()} style={{ ...btn(false), padding: "3px 10px", fontSize: 13 }}>
              Imprimer à la place
            </button>
            <button type="button" className="tb-btn" onClick={() => setPdf("")} style={{ ...btn(false), padding: "3px 10px", fontSize: 13 }}>
              Fermer
            </button>
          </div>
        )}
        {progress && <div style={{ ...inner, paddingBottom: 10 }}>{progress}</div>}
        {!draft && lang === "en" && doc.enStale && (
          <div style={{ ...inner, paddingBottom: 10, fontSize: 13, color: "#B36B00", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            La version anglaise date d&apos;avant la dernière modification en français.
            <button type="button" className="tb-btn" disabled={!!running} onClick={() => void run("translate")} style={{ ...btn(false), padding: "3px 10px", fontSize: 13 }}>
              Retraduire
            </button>
          </div>
        )}
        {!draft && lang === "local" && doc.local && doc.localStale && (
          <div style={{ ...inner, paddingBottom: 10, fontSize: 13, color: "#B36B00", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            La version {doc.localName || "dans la langue du pays"} date d&apos;avant la dernière modification en français.
            <button type="button" className="tb-btn" disabled={!!running} onClick={() => void run("local")} style={{ ...btn(false), padding: "3px 10px", fontSize: 13 }}>
              Retraduire
            </button>
          </div>
        )}
      </div>
      {!draft && doc.changeSummary && (
        <div className="a360-bar" style={{ ...inner, maxWidth: "190mm", marginTop: 12, fontFamily: "system-ui, sans-serif", fontSize: 13, color: "#5B6680" }}>
          <b style={{ color: "#16223D" }}>Dernière modification :</b> {doc.changeSummary}
        </div>
      )}
      {draft && lang !== "local" && (
        <div className="a360-bar" style={{ maxWidth: "190mm", margin: "12px auto 0", padding: "0 16px", fontFamily: "system-ui, sans-serif", color: "#16223D" }}>
          <Analysis360Assistant
            lang={lang}
            analysis={draft}
            turns={turns}
            setTurns={setTurns}
            onResult={(next, paths, instruction) => {
              if (paths.length) change(next, paths);
              setAsked((x) => [...x, instruction.slice(0, 160)]);
            }}
          />
        </div>
      )}
      <Analysis360View a={a} settings={settings} lang={lang} updatedAt={doc.updatedAt} recipient={recipient} edit={draft ? { onEdit, onSet, changed } : undefined} localChrome={lang === "local" ? doc.localChrome : undefined} />
    </>
  );
}

export default function Analyse360Page() {
  return (
    <Suspense fallback={null}>
      <Page />
    </Suspense>
  );
}
