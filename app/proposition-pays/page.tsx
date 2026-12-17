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

type PropTexts = { labels?: Record<string, string>; chrome?: Record<string, string>; localLang?: string | null; localName?: string | null };

function Dossier() {
  const q = useSearchParams();
  const { user, loading } = useCrmUser();
  const id = q.get("pays") ?? "";
  const [lang, setLang] = useState<Lang>(q.get("lang") === "en" ? "en" : q.get("lang") === "local" ? "local" : "fr");
  const recipient = (q.get("pour") ?? "").slice(0, 120);
  const optionIds = (q.get("options") ?? "")
    .split(",")
    .filter(Boolean)
    .slice(0, 12);
  const [data, setData] = useState<{
    country: MarketCountry;
    settings: ProposalSettings;
    labels: Record<string, string>;
    chrome?: Record<string, string>;
    localName?: string;
    hasLocal: boolean;
  } | null>(null);
  const [error, setError] = useState("");
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState("");

  const fetchTexts = (countryId: string, l: Lang) =>
    authFetch(`/api/pays/proposition-textes?pays=${encodeURIComponent(countryId)}&lang=${l}`, { cache: "no-store" })
      .then((x) => (x.ok ? (x.json() as Promise<PropTexts>) : ({} as PropTexts)))
      .catch(() => ({}) as PropTexts);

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
        // Textes de la langue affichée + état de la 3ᵉ langue (pour le sélecteur). En « local », un seul appel suffit.
        const t = await fetchTexts(country.id, lang);
        const loc = lang === "local" ? t : await fetchTexts(country.id, "local");
        setData({
          country,
          settings: cleanSettings(j.settings),
          labels: t.labels ?? {},
          chrome: loc.chrome,
          localName: loc.localName ?? undefined,
          hasLocal: !!loc.localName,
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [id, lang, user, loading]);

  const generateLocal = async () => {
    if (!data) return;
    setGenerating(true);
    setGenError("");
    try {
      const r = await authFetch("/api/pays/proposition-textes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pays: data.country.id }),
      });
      const j = (await r.json().catch(() => ({}))) as PropTexts & { error?: string };
      if (!r.ok || !j.chrome) throw new Error(j.error ?? `Erreur ${r.status}`);
      setData((d) => (d ? { ...d, labels: j.labels ?? {}, chrome: j.chrome, localName: j.localName ?? undefined, hasLocal: true } : d));
      setLang("local");
    } catch (e) {
      setGenError(e instanceof Error ? e.message : String(e));
    } finally {
      setGenerating(false);
    }
  };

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
    <>
      {genError && (
        <div style={{ position: "fixed", top: 8, left: "50%", transform: "translateX(-50%)", zIndex: 50, background: "#B42318", color: "#fff", padding: "8px 14px", borderRadius: 8, fontFamily: "system-ui, sans-serif", fontSize: 13, maxWidth: "90%" }}>
          Traduction impossible : {genError}
          <button type="button" onClick={() => setGenError("")} style={{ marginLeft: 10, background: "transparent", border: "1px solid rgba(255,255,255,.5)", color: "#fff", borderRadius: 6, cursor: "pointer", padding: "2px 8px" }}>
            Fermer
          </button>
        </div>
      )}
      <DossierView
        country={data.country}
        settings={data.settings}
        lang={lang}
        labels={data.labels}
        recipient={recipient}
        optionIds={optionIds}
        localChrome={lang === "local" ? data.chrome : undefined}
        localName={data.localName}
        onLang={setLang}
        onGenerateLocal={() => void generateLocal()}
        generatingLocal={generating}
        hasLocal={data.hasLocal}
      />
    </>
  );
}

export default function DossierPage() {
  return (
    <Suspense fallback={null}>
      <Dossier />
    </Suspense>
  );
}
