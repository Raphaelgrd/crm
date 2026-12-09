"use client";

import { useEffect, useState } from "react";
import { Globe2 } from "lucide-react";
import { authFetch } from "@/lib/rapport";
import { scoreClass } from "@/lib/analysis360";

// Liste des pays prioritaires et de leur analyse 360° (page Pays & distributeurs).

interface Row {
  iso: string;
  nameFr: string;
  nameEn: string;
  updatedAt: string | null;
  seed: boolean;
  enStale: boolean;
  score: number | null;
  base: number;
}

export function Analysis360List() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        const r = await authFetch("/api/pays/analyse360", { cache: "no-store" });
        const j = (await r.json()) as { countries?: Row[]; error?: string };
        if (!r.ok || !j.countries) throw new Error(j.error ?? `Erreur ${r.status}`);
        setRows(j.countries);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, []);

  return (
    <section className="border-border bg-card overflow-hidden rounded-2xl border shadow-(--shadow-card)" aria-label="Analyses 360° par pays">
      <div className="border-border flex flex-wrap items-center justify-between gap-2 border-b p-4">
        <div>
          <h2 className="text-foreground flex items-center gap-2 text-base font-semibold">
            <Globe2 className="h-4 w-4" aria-hidden="true" />
            Analyses 360° par pays
          </h2>
          <p className="text-muted-foreground text-xs">
            Étude de marché complète par pays (effectifs, réglementation, douane, décideurs, score), en français et en anglais, avec ses sources. « Mettre à jour » relance la recherche
            sur le web.
          </p>
        </div>
      </div>
      {error && <p className="p-4 text-sm text-red-600">{error}</p>}
      {!rows && !error && <p className="text-muted-foreground p-4 text-sm">Chargement…</p>}
      {rows && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-muted-foreground text-left text-xs">
              <tr>
                <th className="px-4 py-2 font-medium">Pays</th>
                <th className="px-4 py-2 font-medium">Population sécurité</th>
                <th className="px-4 py-2 font-medium">Score</th>
                <th className="px-4 py-2 font-medium">Dernière mise à jour</th>
                <th className="px-4 py-2 font-medium">Ouvrir</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.iso} className="border-border border-t">
                  <td className="text-foreground px-4 py-2 font-medium">{r.nameFr}</td>
                  <td className="px-4 py-2 tabular-nums">{r.base ? r.base.toLocaleString("fr-FR") : "non publiée"}</td>
                  <td className="px-4 py-2">
                    {r.score === null ? "—" : (
                      <span title={scoreClass(r.score, "fr")}>
                        {r.score.toLocaleString("fr-FR", { minimumFractionDigits: 2 })} / 5
                      </span>
                    )}
                  </td>
                  <td className="text-muted-foreground px-4 py-2 text-xs">
                    {r.updatedAt ? new Date(r.updatedAt).toLocaleDateString("fr-FR") : "—"}
                    {r.seed ? " · version initiale" : ""}
                    {r.enStale ? " · anglais à retraduire" : ""}
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex gap-2">
                      {(["fr", "en"] as const).map((l) => (
                        <a
                          key={l}
                          href={`/analyse-360?pays=${r.iso}&lang=${l}`}
                          className="border-border text-foreground hover:bg-muted rounded-lg border px-2.5 py-1 text-xs font-semibold"
                        >
                          {l.toUpperCase()}
                        </a>
                      ))}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
