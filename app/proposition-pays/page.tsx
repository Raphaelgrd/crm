"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { authFetch, useCrmUser } from "@/lib/rapport";
import {
  cleanSettings,
  countryIso,
  type Lang,
  type MarketCountry,
  type ProposalSettings,
} from "@/lib/distributorProposal";
import { DossierView } from "@/components/pays/DossierView";

// Proposition commerciale d'un pays (contrat 3 ans 10 / 30 / 60, options), prête à imprimer ou à enregistrer en PDF.
// Ouvert depuis « Pays & distributeurs » : /proposition-pays?pays=<id>&lang=fr|en&pour=<distributeur>&options=<id1,id2>

function Dossier() {
  const q = useSearchParams();
  const { user, loading } = useCrmUser();
  const id = q.get("pays") ?? "";
  const lang: Lang = q.get("lang") === "en" ? "en" : "fr";
  const recipient = (q.get("pour") ?? "").slice(0, 120);
  const optionIds = (q.get("options") ?? "")
    .split(",")
    .filter(Boolean)
    .slice(0, 12);
  const [data, setData] = useState<{
    country: MarketCountry;
    settings: ProposalSettings;
    labels: Record<string, string>;
  } | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (loading) return;
    if (!user) {
      setError("Connecte-toi au CRM pour ouvrir ce dossier.");
      return;
    }
    void (async () => {
      try {
        const r = await authFetch("/api/pays", { cache: "no-store" });
        const j = (await r.json()) as {
          countries?: MarketCountry[];
          settings?: unknown;
          error?: string;
        };
        if (!r.ok || !j.countries)
          throw new Error(j.error ?? `Erreur ${r.status}`);
        // Lien par identifiant de la fiche ou par code ISO (depuis l'analyse 360°).
        const country =
          j.countries.find((c) => c.id === id) ??
          j.countries.find((c) => countryIso(c) === id.toUpperCase());
        if (!country)
          throw new Error(
            "Pays introuvable : réimporte la fiche pays ou choisis un autre pays.",
          );
        // Textes déjà modifiés pour ce pays et cette langue (sinon ceux du modèle).
        const t = await authFetch(`/api/pays/proposition-textes?pays=${encodeURIComponent(country.id)}&lang=${lang}`, { cache: "no-store" })
          .then((x) => (x.ok ? (x.json() as Promise<{ labels?: Record<string, string> }>) : {}))
          .catch(() => ({}) as { labels?: Record<string, string> });
        setData({ country, settings: cleanSettings(j.settings), labels: (t as { labels?: Record<string, string> }).labels ?? {} });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [id, lang, user, loading]);

  if (error)
    return (
      <p style={{ padding: 40, fontFamily: "system-ui, sans-serif" }}>
        {error}
      </p>
    );
  if (!data)
    return (
      <p
        style={{
          padding: 40,
          fontFamily: "system-ui, sans-serif",
          color: "#5B6680",
        }}
      >
        Préparation du dossier…
      </p>
    );
  return (
    <DossierView
      country={data.country}
      settings={data.settings}
      lang={lang}
      labels={data.labels}
      recipient={recipient}
      optionIds={optionIds}
    />
  );
}

export default function DossierPage() {
  return (
    <Suspense fallback={null}>
      <Dossier />
    </Suspense>
  );
}
