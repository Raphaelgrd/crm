"use client";

import { useEffect, useState } from "react";
import { authFetch } from "@/lib/rapport";
import { baseTotal, globalScore, scoreClass, type Analysis360Doc } from "@/lib/analysis360";
import { fmtNumber } from "@/lib/distributorProposal";

// Résumé de l'analyse 360° du pays choisi (panneau de la page Pays & distributeurs).

type State = { status: "loading" } | { status: "missing" } | { status: "error"; message: string } | { status: "ok"; doc: Analysis360Doc };

export function Analysis360Summary({ pays }: { pays: string }) {
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let alive = true;
    setState({ status: "loading" });
    void (async () => {
      try {
        const r = await authFetch(`/api/pays/analyse360?pays=${encodeURIComponent(pays)}`, { cache: "no-store" });
        const j = (await r.json()) as { doc?: Analysis360Doc; canCreate?: boolean; error?: string };
        if (!alive) return;
        if (r.status === 404 && j.canCreate) setState({ status: "missing" });
        else if (!r.ok || !j.doc) setState({ status: "error", message: j.error ?? `Erreur ${r.status}` });
        else setState({ status: "ok", doc: j.doc });
      } catch (e) {
        if (alive) setState({ status: "error", message: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [pays]);

  if (state.status === "loading") return <p className="text-muted-foreground text-sm">Chargement de l&apos;analyse…</p>;
  if (state.status === "error") return <p className="text-sm text-red-700">{state.message}</p>;
  if (state.status === "missing")
    return (
      <p className="text-muted-foreground text-sm">
        Pas encore d&apos;analyse 360° pour ce pays. En l&apos;ouvrant, tu pourras la faire créer par Claude (recherche web, sources, version anglaise).
      </p>
    );
  const a = state.doc.fr ?? state.doc.en;
  if (!a) return null;
  const score = globalScore(a);
  const base = baseTotal(a);
  return (
    <dl className="space-y-1.5 text-sm">
      <div className="flex justify-between gap-3">
        <dt className="text-muted-foreground">Score global</dt>
        <dd className="font-semibold tabular-nums">{score.toLocaleString("fr-FR", { minimumFractionDigits: 2 })} / 5</dd>
      </div>
      <div className="text-muted-foreground text-xs">{scoreClass(score, "fr")}</div>
      <div className="flex justify-between gap-3">
        <dt className="text-muted-foreground">Population sécurité</dt>
        <dd className="tabular-nums">{base ? fmtNumber(base, "fr") : "non publiée"}</dd>
      </div>
      {a.recommendation && (
        <div className="border-border border-t pt-1.5">
          <dt className="sr-only">Recommandation</dt>
          <dd className="font-semibold">{a.recommendation}</dd>
        </div>
      )}
      <div className="text-muted-foreground text-xs">
        {state.doc.seed ? "Version initiale" : "Mise à jour"} du {new Date(state.doc.updatedAt).toLocaleDateString("fr-FR")} · {a.sources.length} sources
      </div>
    </dl>
  );
}
