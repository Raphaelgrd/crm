"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { authFetch, useCrmUser } from "@/lib/rapport";
import { cleanSettings, type Lang, type ProposalSettings } from "@/lib/distributorProposal";
import { cleanAnalysis, type Analysis360Doc } from "@/lib/analysis360";
import { Analysis360View } from "@/components/pays/Analysis360View";
import { copyElementText } from "@/lib/copyText";
import { setPath, typedValue } from "@/lib/analysis360Edit";
import { Analysis360Assistant, type AssistantTurn } from "@/components/pays/Analysis360Assistant";
import type { Analysis360 } from "@/lib/analysis360";

// Analyse de marché 360° d'un pays (FR / EN), prête à imprimer ou à enregistrer en PDF.
// Ouverte depuis « Pays & distributeurs » : /analyse-360?pays=<code ISO ou id de la fiche>&lang=fr|en
// « Mettre à jour » : recherche web, réécriture en français, puis traduction anglaise (trois appels successifs).

type Step = "research" | "write" | "translate";
const STEPS: { step: Step; label: string }[] = [
  { step: "research", label: "Recherche des dernières informations sur le web" },
  { step: "write", label: "Réécriture de l'analyse en français" },
  { step: "translate", label: "Traduction en anglais" },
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

function Page() {
  const q = useSearchParams();
  const { user, loading } = useCrmUser();
  const key = q.get("pays") ?? "";
  const [lang, setLang] = useState<Lang>(q.get("lang") === "en" ? "en" : "fr");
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

  const shown = doc ? (lang === "en" ? (doc.en ?? doc.fr) : (doc.fr ?? doc.en)) : null;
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
        if (j.doc) setDoc({ ...j.doc, fr: j.doc.fr ? cleanAnalysis(j.doc.fr) : null, en: j.doc.en ? cleanAnalysis(j.doc.en) : null });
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
  const stopEdit = () => {
    if (dirty && !window.confirm("Abandonner les modifications non enregistrées ?")) return;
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
      setDoc({ ...j.doc, fr: j.doc.fr ? cleanAnalysis(j.doc.fr) : null, en: j.doc.en ? cleanAnalysis(j.doc.en) : null });
      setDraft(null);
      setUndo([]);
      setChanged([]);
    } catch (e) {
      setEditError(`Enregistrement impossible : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const updated = new Date(doc.updatedAt).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });
  return (
    <>
      <style>{`@media print { .a360-bar { display: none !important; } }`}</style>
      <div className="a360-bar" style={{ position: "sticky", top: 0, zIndex: 10, background: "#fff", borderBottom: "1px solid #D9DEEA", fontFamily: "system-ui, sans-serif" }}>
        <div style={{ maxWidth: "190mm", margin: "0 auto", padding: "10px 16px", display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
          <a href="/pays" style={{ ...btn(false), textDecoration: "none" }}>
            ← Retour
          </a>
          <div role="group" aria-label="Langue" style={{ display: "flex", gap: 6 }}>
            {(["fr", "en"] as const).map((l) => (
              <button key={l} type="button" aria-pressed={lang === l} disabled={!!draft} onClick={() => setLang(l)} style={{ ...btn(lang === l), opacity: draft && lang !== l ? 0.5 : 1 }}>
                {l === "fr" ? "Français" : "English"}
              </button>
            ))}
          </div>
          {draft ? (
            <>
              <button type="button" disabled={saving || !dirty} onClick={() => void save()} style={{ ...btn(true), background: "#1C7C3A", opacity: saving || !dirty ? 0.6 : 1 }}>
                {saving ? "Enregistrement…" : "Enregistrer"}
              </button>
              <button
                type="button"
                disabled={!dirty}
                onClick={() => {
                  setDraft(undo[undo.length - 1]);
                  setUndo((u) => u.slice(0, -1));
                }}
                style={{ ...btn(false), opacity: dirty ? 1 : 0.5 }}
                title="Revenir à l'état d'avant la dernière modification"
              >
                ↶ Annuler la dernière modif
              </button>
              <button type="button" onClick={stopEdit} style={btn(false)}>
                Fermer sans enregistrer
              </button>
            </>
          ) : (
            <>
              <button type="button" disabled={!!running} onClick={startEdit} style={btn(true)} title="Modifier le texte directement, ou demander à l'assistant Claude">
                Modifier
              </button>
              <button type="button" disabled={!!running} onClick={() => void run()} style={{ ...btn(true), background: "#1E7ED9", opacity: running ? 0.6 : 1 }}>
                {running ? "Mise à jour en cours…" : "Mettre à jour"}
              </button>
            </>
          )}
          <button type="button" onClick={() => window.print()} style={btn(false)} title="Ouvre l'impression : choisis « Enregistrer en PDF » pour télécharger le fichier">
            Télécharger / Imprimer (PDF)
          </button>
          <button
            type="button"
            onClick={async () => {
              setCopied((await copyElementText("article.a360")) ? "ok" : "ko");
              setTimeout(() => setCopied(""), 2500);
            }}
            style={btn(false)}
            title="Copie tout le texte de l'analyse, à coller dans un e-mail ou un document"
          >
            {copied === "ok" ? "✓ Texte copié" : copied === "ko" ? "Copie impossible" : "Copier le texte"}
          </button>
          <a
            href={`/proposition-pays?pays=${encodeURIComponent(doc.countryId)}&lang=${lang}${recipient ? `&pour=${encodeURIComponent(recipient)}` : ""}`}
            style={{ ...btn(false), textDecoration: "none" }}
            title="Proposition commerciale du pays : contrat 3 ans 10 / 30 / 60, première commande, options"
          >
            Proposition commerciale
          </a>
          <span style={{ color: "#5B6680", fontSize: 13, marginLeft: "auto" }}>
            {doc.seed ? "Version initiale" : "Mise à jour"} du {updated}
            {!doc.seed && doc.searches ? ` · ${doc.searches} recherches web` : ""}
          </span>
        </div>
        {draft && (
          <div style={{ maxWidth: "190mm", margin: "0 auto", padding: "0 16px 10px", fontSize: 13 }}>
            <p style={{ margin: 0, color: "#5B6680" }}>
              Tout le texte se modifie en cliquant dessus, titres et en-têtes compris (Entrée pour valider, Échap pour annuler ; un titre vidé reprend le texte d&apos;origine). Les boutons « + » et « × » ajoutent ou suppriment des lignes. {dirty ? <b style={{ color: "#B36B00" }}>Modifications non enregistrées.</b> : null}
            </p>
            {editError && <p style={{ margin: "6px 0 0", color: "#B42318" }}>{editError}</p>}
          </div>
        )}
        {progress && <div style={{ maxWidth: "190mm", margin: "0 auto", padding: "0 16px 10px" }}>{progress}</div>}
        {(doc.changeSummary || (lang === "en" && doc.enStale)) && (
          <div style={{ maxWidth: "190mm", margin: "0 auto", padding: "0 16px 10px", fontSize: 13, color: "#16223D" }}>
            {lang === "en" && doc.enStale && <p style={{ margin: "0 0 4px", color: "#B36B00" }}>La version anglaise est antérieure à la dernière mise à jour française : relance la traduction.</p>}
            {doc.changeSummary && (
              <p style={{ margin: 0 }}>
                <b>Dernière mise à jour :</b> {doc.changeSummary}
              </p>
            )}
            {lang === "en" && doc.enStale && (
              <button type="button" disabled={!!running} onClick={() => void run("translate")} style={{ ...btn(false), marginTop: 6, padding: "3px 10px", fontSize: 13 }}>
                Traduire maintenant
              </button>
            )}
          </div>
        )}
      </div>
      {draft && (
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
      <Analysis360View a={a} settings={settings} lang={lang} updatedAt={doc.updatedAt} recipient={recipient} edit={draft ? { onEdit, onSet, changed } : undefined} />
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
