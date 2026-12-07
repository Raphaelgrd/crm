"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BellRing, CheckCircle2, FileText, Globe2, Loader2, Search, Send, Trash2, Upload } from "lucide-react";
import { authFetch } from "@/lib/rapport";
import { applyContactPatch, contactFullName, useContacts } from "@/lib/contacts";
import { logActivity } from "@/lib/activities";
import { PROPOSAL_STATUSES, RELANCE_DAYS, dayIn, relanceState, type DistributorProposal, type ProposalStatus } from "@/lib/distributorTracking";
import {
  DEFAULT_SETTINGS,
  computeProposal,
  countryName,
  fmtEuro,
  fmtNumber,
  parseMarketSheet,
  settingsReady,
  type Lang,
  type MarketCountry,
  type ProposalSettings,
} from "@/lib/distributorProposal";

// Pays & distributeurs : quand un distributeur se présente pour un pays, on lui envoie le dossier du pays
// (vision Netforce, marché, proposition commerciale sur 3 ans 10 / 30 / 60, accompagnement, étapes).

interface Data {
  countries: MarketCountry[];
  settings: ProposalSettings;
  importedAt: string | null;
  importedBy: string | null;
  isAdmin: boolean;
}

const pct = (x: number) => Math.round(x * 1000) / 10;

/** Champ nombre qu'on peut vider : le texte tapé est gardé tel quel (pas de 0 forcé), et cliquer dedans sélectionne la valeur pour la remplacer. */
function NumberField({ value, step, onChange }: { value: number; step: string; onChange: (v: number) => void }) {
  const [draft, setDraft] = useState(Number.isFinite(value) ? String(value) : "");
  useEffect(() => {
    // Valeur changée ailleurs (chargement des réglages) : on l'affiche, sauf si c'est déjà ce qui est tapé.
    setDraft((d) => (Number(d.replace(",", ".") || 0) === value ? d : Number.isFinite(value) ? String(value) : ""));
  }, [value]);
  return (
    <input
      type="text"
      inputMode="decimal"
      data-step={step}
      value={draft}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        const t = e.target.value.replace(/[^\d.,]/g, "");
        setDraft(t);
        const n = Number(t.replace(",", ".") || 0);
        if (Number.isFinite(n)) onChange(n);
      }}
      className="border-border bg-card w-24 rounded-lg border px-2 py-1.5 text-sm tabular-nums"
    />
  );
}

export default function CountriesPage() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [q, setQ] = useState("");
  const [continent, setContinent] = useState("");
  const [selected, setSelected] = useState<MarketCountry | null>(null);
  const [recipient, setRecipient] = useState("");
  const [lang, setLang] = useState<Lang>("en");
  const [busy, setBusy] = useState("");
  const [form, setForm] = useState<ProposalSettings>(DEFAULT_SETTINGS);
  const [showSettings, setShowSettings] = useState(false);
  const { contacts } = useContacts();
  const [contactId, setContactId] = useState("");
  const [proposals, setProposals] = useState<DistributorProposal[]>([]);
  const [suiviFilter, setSuiviFilter] = useState<"actifs" | "tous">("actifs");

  const load = useCallback(async () => {
    setError("");
    try {
      const r = await authFetch("/api/pays", { cache: "no-store" });
      const j = (await r.json()) as Data & { error?: string };
      if (r.status === 403) {
        setError("Cette page est réservée.");
        return;
      }
      if (!r.ok || !j.countries) throw new Error(j.error ?? `Erreur ${r.status}`);
      setData(j);
      setForm(j.settings);
    } catch (e) {
      setError(`Lecture impossible : ${e instanceof Error ? e.message : String(e)}`);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const loadSuivi = useCallback(async () => {
    try {
      const r = await authFetch("/api/pays/suivi", { cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as { proposals?: DistributorProposal[] };
      if (r.ok && j.proposals) setProposals(j.proposals);
    } catch {
      /* le suivi reste vide, la page fonctionne */
    }
  }, []);

  useEffect(() => {
    void loadSuivi();
  }, [loadSuivi]);

  const continents = useMemo(() => [...new Set((data?.countries ?? []).map((c) => c.continent).filter(Boolean))].sort(), [data]);
  const shown = useMemo(() => {
    const n = q.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    return (data?.countries ?? []).filter(
      (c) => (!continent || c.continent === continent) && (!n || c.name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").includes(n)),
    );
  }, [data, q, continent]);
  // Fiches contact qui correspondent au distributeur tapé (société ou nom).
  const contactMatches = useMemo(() => {
    const n = recipient.trim().toLowerCase();
    if (n.length < 2) return [];
    return contacts.filter((c) => c.company.toLowerCase().includes(n) || contactFullName(c).toLowerCase().includes(n)).slice(0, 20);
  }, [contacts, recipient]);
  useEffect(() => {
    // Une seule fiche correspond : on la choisit ; la fiche choisie ne correspond plus : on la retire.
    setContactId((cur) => (contactMatches.some((c) => c.id === cur) ? cur : contactMatches.length === 1 ? contactMatches[0].id : ""));
  }, [contactMatches]);
  const companies = useMemo(() => [...new Set(contacts.map((c) => c.company).filter(Boolean))].sort().slice(0, 500), [contacts]);
  const ready = data ? settingsReady(data.settings) : false;

  const importFile = async (file: File) => {
    setBusy("import");
    setError("");
    setNotice("");
    try {
      const readXlsxFile = (await import("read-excel-file/browser")).default;
      const sheets = (await readXlsxFile(file)) as unknown as { sheet: string; data: unknown[][] }[];
      const sheet = sheets.find((s) => /5 continents/i.test(s.sheet)) ?? sheets[0];
      const { countries, skipped } = parseMarketSheet(sheet.data);
      if (!countries.length) throw new Error("Aucun pays lisible dans la fiche.");
      const r = await authFetch("/api/pays", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ countries }) });
      const j = (await r.json().catch(() => ({}))) as { count?: number; error?: string };
      if (!r.ok) throw new Error(j.error ?? `Erreur ${r.status}`);
      setNotice(`${j.count} pays importés depuis la feuille « ${sheet.sheet} »${skipped ? ` (${skipped} lignes sans effectifs ignorées)` : ""}.`);
      await load();
    } catch (e) {
      setError(`Import impossible : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const saveSettings = async () => {
    setBusy("settings");
    setError("");
    setNotice("");
    try {
      const r = await authFetch("/api/pays", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error ?? `Erreur ${r.status}`);
      setNotice("Réglages enregistrés.");
      setShowSettings(false);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  };

  const openDossier = () => {
    if (!selected) return;
    const u = `/dossier-pays?pays=${encodeURIComponent(selected.id)}&lang=${lang}${recipient.trim() ? `&pour=${encodeURIComponent(recipient.trim())}` : ""}`;
    window.open(u, "_blank", "noopener");
  };

  const markSent = async () => {
    if (!selected || !recipient.trim()) return;
    setBusy("send");
    setError("");
    setNotice("");
    try {
      const contact = contacts.find((c) => c.id === contactId);
      const followUpAt = dayIn(RELANCE_DAYS);
      const r = await authFetch("/api/pays/suivi", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          countryId: selected.id,
          lang,
          recipient: recipient.trim(),
          contactId: contact?.id ?? "",
          contactName: contact ? contactFullName(contact) : "",
          followUpAt,
        }),
      });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error ?? `Erreur ${r.status}`);
      if (contact) {
        // Sur la fiche contact : une ligne dans l'historique (sans les montants, visibles seulement ici) et la relance.
        await logActivity({ contactId: contact.id, type: "email", text: `Dossier distributeur envoyé : ${countryName(selected, "fr")} (${lang.toUpperCase()})`, auto: true });
        if (!contact.nextFollowUpAt || contact.nextFollowUpAt > followUpAt) await applyContactPatch(contact.id, { nextFollowUpAt: followUpAt });
      }
      setNotice(`Envoi noté : ${recipient.trim()} · ${countryName(selected, "fr")}. Relance prévue le ${followUpAt.split("-").reverse().join("/")}${contact ? ", aussi sur la fiche contact" : ""}.`);
      await loadSuivi();
    } catch (e) {
      setError(`Envoi non noté : ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy("");
    }
  };

  const patchProposal = async (p: DistributorProposal, patch: { status?: ProposalStatus; followUpAt?: string; relanced?: boolean }) => {
    setError("");
    try {
      const r = await authFetch("/api/pays/suivi", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: p.id, ...patch }) });
      const j = (await r.json().catch(() => ({}))) as { proposal?: DistributorProposal; error?: string };
      if (!r.ok || !j.proposal) throw new Error(j.error ?? `Erreur ${r.status}`);
      setProposals((list) => list.map((x) => (x.id === p.id ? j.proposal! : x)));
      if (p.contactId) {
        const label = patch.status ? PROPOSAL_STATUSES.find((x) => x.id === patch.status)?.label : null;
        if (label) await logActivity({ contactId: p.contactId, type: "note", text: `Distributeur ${p.countryName} : ${label.toLowerCase()}`, auto: true });
        if (patch.relanced) await logActivity({ contactId: p.contactId, type: "note", text: `Relance distributeur ${p.countryName}`, auto: true });
        if (patch.followUpAt) await applyContactPatch(p.contactId, { nextFollowUpAt: patch.followUpAt });
      }
    } catch (e) {
      setError(`Modification impossible : ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const removeProposal = async (p: DistributorProposal) => {
    if (!window.confirm(`Retirer du suivi le dossier ${p.recipient} · ${p.countryName} ?`)) return;
    const r = await authFetch(`/api/pays/suivi?id=${encodeURIComponent(p.id)}`, { method: "DELETE" });
    if (r.ok) setProposals((list) => list.filter((x) => x.id !== p.id));
  };

  const today = dayIn(0);
  const active = proposals.filter((p) => p.status === "envoye" || p.status === "discussion");
  const toRelance = active.filter((p) => relanceState(p, today));
  const signed = proposals.filter((p) => p.status === "signe");
  const shownProposals = suiviFilter === "actifs" ? active : proposals;

  const set = <K extends keyof ProposalSettings>(k: K, v: ProposalSettings[K]) => setForm((f) => ({ ...f, [k]: v }));
  const numInput = (label: string, value: number, onChange: (v: number) => void, suffix: string, step = "1") => (
    <label className="text-foreground flex flex-col gap-1 text-xs font-medium">
      {label}
      <span className="flex items-center gap-1.5">
        <NumberField value={value} step={step} onChange={onChange} />
        <span className="text-muted-foreground">{suffix}</span>
      </span>
    </label>
  );
  const proposal = selected && data && ready ? computeProposal(selected, data.settings) : null;
  const splitOk = Math.round(form.yearSplit[0] + form.yearSplit[1] + form.yearSplit[2]) === 100;

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-foreground flex items-center gap-2 text-2xl font-bold">
            <Globe2 className="h-6 w-6 text-gray-400" aria-hidden="true" />
            Pays & distributeurs
          </h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Un distributeur se présente pour un pays : choisis le pays et envoie-lui son dossier (marché, proposition sur 3 ans, accompagnement).
          </p>
        </div>
        {data?.isAdmin && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className="border-border bg-card text-foreground hover:bg-muted rounded-lg border px-3 py-2 text-sm font-semibold"
            >
              Réglages
            </button>
            <label className="bg-primary text-primary-foreground inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold hover:opacity-90">
              {busy === "import" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
              Importer la fiche pays
              <input
                type="file"
                accept=".xlsx"
                className="sr-only"
                disabled={!!busy}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void importFile(f);
                }}
              />
            </label>
          </div>
        )}
      </div>

      {notice && <p className="rounded-lg bg-emerald-50 px-4 py-2 text-sm font-medium text-emerald-700">{notice}</p>}
      {error && <p className="rounded-lg bg-red-50 px-4 py-2 text-sm font-medium text-red-700">{error}</p>}
      {data && !ready && (
        <p className="rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-900">
          {data.isAdmin
            ? "Prix pas encore réglés : ouvre « Réglages » et saisis le prix d'achat distributeur et le prix de revente conseillé."
            : "Les prix ne sont pas encore réglés : un admin doit les saisir."}
        </p>
      )}

      {showSettings && data?.isAdmin && (
        <section className="border-border bg-card space-y-4 rounded-2xl border p-5 shadow-(--shadow-card)">
          <h2 className="text-foreground text-base font-bold">Réglages de la proposition</h2>
          <div className="flex flex-wrap gap-5">
            {numInput("Prix d'achat distributeur", form.distributorPrice, (v) => set("distributorPrice", v), "€ / paire")}
            {numInput("Prix de revente conseillé", form.resalePrice, (v) => set("resalePrice", v), "€ / paire")}
            {numInput("Potentiel marché", pct(form.potentialRate), (v) => set("potentialRate", v / 100), "% des forces", "0.1")}
            {numInput("Contrat sur 3 ans", pct(form.contractRate), (v) => set("contractRate", v / 100), "% des forces", "0.1")}
            {numInput("Première commande minimum", form.minFirstOrder, (v) => set("minFirstOrder", v), "paires")}
            {numInput("Acompte", pct(form.depositRate), (v) => set("depositRate", v / 100), "%")}
            {numInput("Exclusivité territoriale", form.exclusivityYears, (v) => set("exclusivityYears", v), "ans")}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {[0, 1, 2].map((i) =>
              numInput(
                `Année ${i + 1}`,
                form.yearSplit[i],
                (v) => set("yearSplit", form.yearSplit.map((x, j) => (j === i ? v : x)) as [number, number, number]),
                "% du contrat",
              ),
            )}
            {!splitOk && <span className="pb-2 text-xs font-semibold text-red-700">Le total des 3 années doit faire 100 %.</span>}
          </div>
          <div className="flex flex-wrap gap-3">
            {(
              [
                ["contactName", "Contact (nom)"],
                ["contactEmail", "Email"],
                ["contactPhone", "Téléphone"],
              ] as const
            ).map(([k, label]) => (
              <label key={k} className="text-foreground flex flex-col gap-1 text-xs font-medium">
                {label}
                <input
                  value={form[k]}
                  onChange={(e) => set(k, e.target.value)}
                  className="border-border bg-card w-56 rounded-lg border px-2 py-1.5 text-sm"
                />
              </label>
            ))}
          </div>
          <button
            type="button"
            disabled={busy === "settings" || !splitOk}
            onClick={() => void saveSettings()}
            className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm font-semibold hover:opacity-90 disabled:opacity-50"
          >
            {busy === "settings" ? "Enregistrement…" : "Enregistrer les réglages"}
          </button>
        </section>
      )}

      {!data && !error && (
        <div className="text-muted-foreground flex items-center gap-2 text-sm">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Chargement…
        </div>
      )}

      {data && !data.countries.length && (
        <div className="border-border bg-card rounded-2xl border p-10 text-center">
          <Globe2 className="mx-auto mb-3 h-10 w-10 text-gray-300" aria-hidden="true" />
          <p className="text-foreground font-semibold">Aucun pays pour l&apos;instant</p>
          <p className="text-muted-foreground mt-1 text-sm">
            {data.isAdmin ? "Importe la fiche pays (fichier Excel, feuille « 5 continents »)." : "Un admin doit importer la fiche pays."}
          </p>
        </div>
      )}

      {data && data.countries.length > 0 && (
        <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
          <section className="border-border bg-card overflow-hidden rounded-2xl border shadow-(--shadow-card)">
            <div className="border-border flex flex-wrap items-center gap-2 border-b p-3">
              <label className="border-border flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-3 py-2">
                <Search className="text-muted-foreground h-4 w-4" aria-hidden="true" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un pays" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
              </label>
              <select value={continent} onChange={(e) => setContinent(e.target.value)} className="border-border bg-card rounded-lg border px-3 py-2 text-sm" aria-label="Continent">
                <option value="">Tous les continents</option>
                {continents.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="max-h-[65vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="bg-muted text-muted-foreground sticky top-0 text-left text-xs">
                  <tr>
                    <th className="px-4 py-2 font-semibold">Pays</th>
                    <th className="px-4 py-2 font-semibold">Continent</th>
                    <th className="px-4 py-2 text-right font-semibold">Forces de sûreté</th>
                    <th className="px-4 py-2 text-right font-semibold">Potentiel (paires)</th>
                    <th className="px-4 py-2 text-right font-semibold">Contrat 3 ans</th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {shown.map((c) => {
                    const p = computeProposal(c, data.settings);
                    const on = selected?.id === c.id;
                    return (
                      <tr
                        key={c.id}
                        onClick={() => setSelected(c)}
                        className={"cursor-pointer " + (on ? "bg-primary/10" : "hover:bg-muted/60")}
                        aria-selected={on}
                      >
                        <td className="text-foreground px-4 py-2 font-semibold">{c.name}</td>
                        <td className="text-muted-foreground px-4 py-2">{c.continent}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{fmtNumber(p.forces, "fr")}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{fmtNumber(p.potential, "fr")}</td>
                        <td className="px-4 py-2 text-right tabular-nums">
                          {fmtNumber(p.contractPairs, "fr")} paires{ready ? ` · ${fmtEuro(p.contractAmount, "fr")}` : ""}
                        </td>
                      </tr>
                    );
                  })}
                  {!shown.length && (
                    <tr>
                      <td colSpan={5} className="text-muted-foreground px-4 py-6 text-center">
                        Aucun pays ne correspond.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="text-muted-foreground border-border border-t px-4 py-2 text-xs">
              {data.countries.length} pays
              {data.importedAt ? ` · fiche importée le ${new Date(data.importedAt).toLocaleDateString("fr-FR")}${data.importedBy ? ` par ${data.importedBy}` : ""}` : ""}
            </p>
          </section>

          <aside className="border-border bg-card h-fit space-y-4 rounded-2xl border p-5 shadow-(--shadow-card)" aria-label="Dossier distributeur">
            <h2 className="text-foreground text-base font-bold">Dossier distributeur</h2>
            {!selected ? (
              <p className="text-muted-foreground text-sm">Choisis un pays dans la liste.</p>
            ) : (
              <>
                <p className="text-foreground text-lg font-bold">
                  {selected.name}
                  {countryName(selected, "en") !== selected.name && <span className="text-muted-foreground ml-2 text-sm font-normal">({countryName(selected, "en")})</span>}
                </p>
                {proposal ? (
                  <dl className="space-y-1.5 text-sm">
                    {proposal.years.map((y) => (
                      <div key={y.year} className="flex justify-between gap-3">
                        <dt className="text-muted-foreground">
                          Année {y.year} ({y.share} %)
                        </dt>
                        <dd className="tabular-nums">
                          {fmtNumber(y.pairs, "fr")} paires · {fmtEuro(y.amount, "fr")}
                        </dd>
                      </div>
                    ))}
                    <div className="border-border flex justify-between gap-3 border-t pt-1.5 font-semibold">
                      <dt>Total 3 ans</dt>
                      <dd className="tabular-nums">{fmtEuro(proposal.contractAmount, "fr")}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-muted-foreground">1ʳᵉ commande · acompte</dt>
                      <dd className="tabular-nums">
                        {fmtEuro(proposal.firstOrderAmount, "fr")} · {fmtEuro(proposal.deposit, "fr")}
                      </dd>
                    </div>
                  </dl>
                ) : (
                  <p className="text-sm text-amber-900">Règle d&apos;abord les prix.</p>
                )}
                <label className="text-foreground flex flex-col gap-1 text-xs font-medium">
                  Distributeur (société)
                  <input
                    list="pays-companies"
                    value={recipient}
                    onChange={(e) => setRecipient(e.target.value)}
                    placeholder="Ex. : Beijing Security Co."
                    className="border-border bg-card rounded-lg border px-3 py-2 text-sm"
                  />
                  <datalist id="pays-companies">
                    {companies.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </label>
                {contactMatches.length > 0 && (
                  <label className="text-foreground flex flex-col gap-1 text-xs font-medium">
                    Fiche contact
                    <select value={contactId} onChange={(e) => setContactId(e.target.value)} className="border-border bg-card rounded-lg border px-3 py-2 text-sm">
                      <option value="">Aucune</option>
                      {contactMatches.map((c) => (
                        <option key={c.id} value={c.id}>
                          {contactFullName(c) || c.email} {c.company ? `· ${c.company}` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="flex gap-2" role="group" aria-label="Langue du dossier">
                  {(["en", "fr"] as const).map((l) => (
                    <button
                      key={l}
                      type="button"
                      aria-pressed={lang === l}
                      onClick={() => setLang(l)}
                      className={
                        "rounded-lg border px-3 py-1.5 text-sm font-semibold " +
                        (lang === l ? "bg-primary text-primary-foreground border-transparent" : "border-border text-foreground")
                      }
                    >
                      {l === "en" ? "Anglais" : "Français"}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={!ready}
                  onClick={openDossier}
                  className="bg-primary text-primary-foreground inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold hover:opacity-90 disabled:opacity-50"
                >
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  Ouvrir le dossier
                </button>
                <button
                  type="button"
                  disabled={!ready || !recipient.trim() || busy === "send"}
                  onClick={() => void markSent()}
                  className="border-border text-foreground hover:bg-muted inline-flex w-full items-center justify-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold disabled:opacity-50"
                >
                  {busy === "send" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />}
                  Noter comme envoyé
                </button>
                <p className="text-muted-foreground text-xs">
                  Le dossier s&apos;ouvre dans un nouvel onglet : « Imprimer / Enregistrer en PDF », puis joins le PDF à ton email. Une fois envoyé, clique sur « Noter comme envoyé » : il
                  passe dans le suivi, avec une relance dans {RELANCE_DAYS} jours.
                </p>
              </>
            )}
          </aside>
        </div>
      )}

      {data && (
        <section className="border-border bg-card overflow-hidden rounded-2xl border shadow-(--shadow-card)" aria-label="Suivi des distributeurs">
          <div className="border-border flex flex-wrap items-center justify-between gap-3 border-b p-4">
            <div>
              <h2 className="text-foreground text-base font-bold">Suivi des distributeurs</h2>
              <p className="text-muted-foreground text-xs">Les dossiers envoyés, où en est chaque discussion et quand relancer.</p>
            </div>
            <div className="flex flex-wrap gap-2 text-xs font-semibold">
              <span className="rounded-full bg-blue-50 px-3 py-1 text-blue-700">{active.length} en cours</span>
              <span className={"rounded-full px-3 py-1 " + (toRelance.length ? "bg-red-50 text-red-700" : "bg-muted text-muted-foreground")}>{toRelance.length} à relancer</span>
              <span className="rounded-full bg-emerald-50 px-3 py-1 text-emerald-700">{signed.length} signé{signed.length > 1 ? "s" : ""}</span>
              <span className="bg-muted text-foreground rounded-full px-3 py-1">En jeu : {fmtEuro(active.reduce((t, p) => t + p.contractAmount, 0), "fr")}</span>
            </div>
          </div>
          <div className="border-border flex gap-2 border-b px-4 py-2" role="group" aria-label="Filtre du suivi">
            {(
              [
                ["actifs", "En cours"],
                ["tous", "Tous"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={suiviFilter === k}
                onClick={() => setSuiviFilter(k)}
                className={"rounded-lg px-3 py-1 text-xs font-semibold " + (suiviFilter === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}
              >
                {label}
              </button>
            ))}
          </div>
          {shownProposals.length === 0 ? (
            <p className="text-muted-foreground px-4 py-8 text-center text-sm">
              {proposals.length ? "Aucun dossier en cours." : "Aucun dossier envoyé pour l'instant : choisis un pays, ouvre le dossier, puis « Noter comme envoyé »."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="bg-muted text-muted-foreground text-left text-xs">
                  <tr>
                    <th className="px-4 py-2 font-semibold">Distributeur</th>
                    <th className="px-4 py-2 font-semibold">Pays</th>
                    <th className="px-4 py-2 font-semibold">Envoyé le</th>
                    <th className="px-4 py-2 text-right font-semibold">Contrat 3 ans</th>
                    <th className="px-4 py-2 font-semibold">Statut</th>
                    <th className="px-4 py-2 font-semibold">Relance</th>
                    <th className="px-4 py-2 font-semibold">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-border divide-y">
                  {shownProposals.map((p) => {
                    const rs = relanceState(p, today);
                    const closed = p.status === "signe" || p.status === "perdu";
                    return (
                      <tr key={p.id} className={rs === "overdue" ? "bg-red-50/40" : ""}>
                        <td className="px-4 py-2">
                          <p className="text-foreground font-semibold">{p.recipient}</p>
                          {p.contactName && <p className="text-muted-foreground text-xs">{p.contactName}</p>}
                        </td>
                        <td className="px-4 py-2">
                          {p.countryName} <span className="text-muted-foreground text-xs">· {p.lang.toUpperCase()}</span>
                        </td>
                        <td className="text-muted-foreground px-4 py-2 tabular-nums">{new Date(p.sentAt).toLocaleDateString("fr-FR")}</td>
                        <td className="px-4 py-2 text-right tabular-nums">
                          {fmtEuro(p.contractAmount, "fr")}
                          <p className="text-muted-foreground text-xs">{fmtNumber(p.contractPairs, "fr")} paires</p>
                        </td>
                        <td className="px-4 py-2">
                          <select
                            value={p.status}
                            onChange={(e) => void patchProposal(p, { status: e.target.value as ProposalStatus })}
                            aria-label={`Statut ${p.recipient}`}
                            className={"rounded-full border-0 px-2.5 py-1 text-xs font-semibold " + (PROPOSAL_STATUSES.find((x) => x.id === p.status)?.tone ?? "")}
                          >
                            {PROPOSAL_STATUSES.map((x) => (
                              <option key={x.id} value={x.id}>
                                {x.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-2">
                          {closed ? (
                            <span className="text-muted-foreground text-xs">—</span>
                          ) : (
                            <div className="flex items-center gap-2">
                              <input
                                type="date"
                                value={p.followUpAt}
                                onChange={(e) => e.target.value && void patchProposal(p, { followUpAt: e.target.value })}
                                aria-label={`Relance ${p.recipient}`}
                                className={"border-border rounded-lg border px-2 py-1 text-xs " + (rs === "overdue" ? "border-red-300 text-red-700" : rs === "today" ? "border-amber-300 text-amber-800" : "")}
                              />
                              {rs && (
                                <span className={"text-xs font-semibold " + (rs === "overdue" ? "text-red-700" : "text-amber-800")}>{rs === "overdue" ? "En retard" : "Aujourd'hui"}</span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2">
                          <div className="flex items-center justify-end gap-1">
                            {!closed && (
                              <button
                                type="button"
                                title={`Relancé : prochaine relance dans ${RELANCE_DAYS} jours`}
                                onClick={() => void patchProposal(p, { relanced: true, followUpAt: dayIn(RELANCE_DAYS) })}
                                className="text-foreground hover:bg-muted inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold"
                              >
                                <BellRing className="h-3.5 w-3.5" aria-hidden="true" /> Relancé
                              </button>
                            )}
                            {p.status !== "signe" && (
                              <button
                                type="button"
                                title="Contrat signé"
                                aria-label={`Contrat signé avec ${p.recipient}`}
                                onClick={() => void patchProposal(p, { status: "signe" })}
                                className="rounded-lg p-1.5 text-emerald-700 hover:bg-emerald-50"
                              >
                                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                              </button>
                            )}
                            <a
                              href={`/dossier-pays?pays=${encodeURIComponent(p.countryId)}&lang=${p.lang}&pour=${encodeURIComponent(p.recipient)}`}
                              target="_blank"
                              rel="noopener"
                              title="Rouvrir le dossier (réglages actuels)"
                              aria-label={`Rouvrir le dossier ${p.recipient}`}
                              className="text-muted-foreground hover:bg-muted rounded-lg p-1.5"
                            >
                              <FileText className="h-4 w-4" aria-hidden="true" />
                            </a>
                            <button
                              type="button"
                              title="Retirer du suivi"
                              aria-label={`Retirer ${p.recipient} du suivi`}
                              onClick={() => void removeProposal(p)}
                              className="text-muted-foreground rounded-lg p-1.5 hover:bg-red-50 hover:text-red-700"
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
