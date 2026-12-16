"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Building2,
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  Loader2,
  Mail,
  Play,
  Radar,
  RotateCcw,
  Settings2,
  X,
} from "lucide-react";
import { authFetch, useCrmUser } from "@/lib/rapport";
import { notify } from "@/lib/ui/dialogs";
import { friendlyError } from "@/lib/friendlyError";

// Prospects du matin : l'agent parcourt chaque matin de semaine les appels d'offres (BOAMP, TED) et la presse,
// l'IA garde ce qui peut mener à une vente du G.I.E et prépare l'action (et le premier mail). L'équipe trie ici.

type Source = "boamp" | "ted" | "news";
interface Signal {
  id: string;
  source: Source;
  title: string;
  url: string;
  buyer?: string;
  date: string;
  deadline?: string;
  country?: string;
  place?: string;
  status: "new" | "added" | "dismissed";
  score: number;
  buyerType: string;
  org: string;
  city: string;
  reason: string;
  action: string;
  emailSubject: string;
  emailBody: string;
  known?: { kind: "organization" | "contact"; id: string; name: string };
  foundAt: string;
  handledBy?: string;
  organizationId?: string;
}
interface Settings {
  enabled: boolean;
  boampKeywords: string[];
  newsQueries: string[];
  ted: boolean;
  minScore: number;
}

const SOURCE: Record<Source, string> = {
  boamp: "Appel d'offres",
  ted: "Appel d'offres UE",
  news: "Presse",
};
const fmt = (iso: string) =>
  iso
    ? new Date(iso).toLocaleDateString("fr-FR", {
        day: "numeric",
        month: "short",
      })
    : "";
const daysLeft = (d?: string) =>
  d ? Math.ceil((Date.parse(d) - Date.now()) / 86_400_000) : null;

function scoreCls(s: number) {
  if (s >= 75) return "bg-red-50 text-red-700 border-red-200";
  if (s >= 60) return "bg-amber-50 text-amber-800 border-amber-200";
  return "bg-slate-50 text-slate-700 border-slate-200";
}

export default function ProspectsPage() {
  const { isAdmin } = useCrmUser();
  const [signals, setSignals] = useState<Signal[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [ignored, setIgnored] = useState(0);
  const [lastRun, setLastRun] = useState("");
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"new" | "added" | "dismissed">("new");
  const [source, setSource] = useState<"all" | "tender" | "news">("all");
  const [running, setRunning] = useState(false);
  const [showSettings, setShowSettings] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await authFetch("/api/prospects", { cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as {
        signals?: Signal[];
        settings?: Settings;
        ignored?: number;
        lastRun?: string;
        error?: string;
      };
      if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
      setSignals(j.signals ?? []);
      setSettings(j.settings ?? null);
      setIgnored(j.ignored ?? 0);
      setLastRun(j.lastRun ?? "");
      setError("");
    } catch (e) {
      setError(friendlyError(e, "Prospects indisponibles"));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const c = { new: 0, added: 0, dismissed: 0 };
    for (const s of signals ?? []) c[s.status]++;
    return c;
  }, [signals]);
  const shown = useMemo(
    () =>
      (signals ?? [])
        .filter(
          (s) =>
            s.status === tab &&
            (source === "all" ||
              (source === "news" ? s.source === "news" : s.source !== "news")),
        )
        .sort((a, b) =>
          tab === "new"
            ? b.score - a.score || b.foundAt.localeCompare(a.foundAt)
            : b.foundAt.localeCompare(a.foundAt),
        ),
    [signals, tab, source],
  );

  async function runNow() {
    setRunning(true);
    try {
      const r = await authFetch("/api/prospects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run", days: 7 }),
      });
      const j = (await r.json().catch(() => ({}))) as {
        relevant?: number;
        newSignals?: number;
        errors?: string[];
        error?: string;
      };
      if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
      notify(
        `${j.newSignals ?? 0} nouveau${(j.newSignals ?? 0) > 1 ? "x" : ""} ${(j.newSignals ?? 0) > 1 ? "signaux" : "signal"} lu${(j.newSignals ?? 0) > 1 ? "s" : ""}, ${j.relevant ?? 0} retenu${(j.relevant ?? 0) > 1 ? "s" : ""}.` +
          (j.errors?.length ? ` Problème : ${j.errors.join(" ; ")}` : ""),
        j.errors?.length ? "error" : "info",
      );
      await load();
    } catch (e) {
      notify(friendlyError(e), "error");
    } finally {
      setRunning(false);
    }
  }

  return (
    <div>
      <div className="border-border bg-background/95 border-b px-4 py-4 backdrop-blur-sm sm:px-6 lg:px-8 lg:py-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="text-foreground flex items-center gap-2 text-xl font-bold sm:text-2xl">
              <Radar className="text-primary h-6 w-6" aria-hidden="true" />
              Prospects du matin
            </h1>
            <p className="text-muted-foreground mt-1 max-w-3xl text-sm">
              Chaque matin de semaine à 6 h 30, l&apos;agent lit les appels
              d&apos;offres (BOAMP, TED) et la presse, et garde ce qui peut
              mener à une vente du G.I.E.
              {lastRun
                ? ` Dernier passage : ${new Date(lastRun).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.`
                : ""}
              {ignored
                ? ` ${ignored} ${ignored > 1 ? "signaux" : "signal"} sans rapport écarté${ignored > 1 ? "s" : ""} par l'IA.`
                : ""}
            </p>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap gap-2 sm:shrink-0">
              <button
                type="button"
                onClick={() => setShowSettings((v) => !v)}
                className="border-border hover:bg-muted inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm"
              >
                <Settings2 className="h-4 w-4" aria-hidden="true" />
                Réglages
              </button>
              <button
                type="button"
                onClick={() => void runNow()}
                disabled={running}
                className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold hover:opacity-90 disabled:opacity-60"
              >
                {running ? (
                  <Loader2
                    className="h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Play className="h-4 w-4" aria-hidden="true" />
                )}
                {running
                  ? "Recherche en cours (1 à 3 min)…"
                  : "Lancer maintenant"}
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="space-y-4 px-4 py-6 sm:px-6 lg:px-8">
        {showSettings && settings && (
          <SettingsPanel
            settings={settings}
            onSaved={(s) => (setSettings(s), setShowSettings(false))}
          />
        )}
        {settings && !settings.enabled && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            L&apos;agent est en pause : il ne passe plus le matin. Réactivez-le
            dans « Réglages ».
          </p>
        )}
        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div role="tablist" className="flex flex-wrap gap-1">
            {(
              [
                ["new", `À traiter (${counts.new})`],
                ["added", `Ajoutés au CRM (${counts.added})`],
                ["dismissed", `Écartés (${counts.dismissed})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                role="tab"
                aria-selected={tab === k}
                type="button"
                onClick={() => setTab(k)}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${tab === k ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="text-muted-foreground flex items-center gap-2 text-sm">
            Source
            <select
              value={source}
              onChange={(e) => setSource(e.target.value as typeof source)}
              className="border-border bg-background rounded-lg border px-2 py-1.5 text-sm"
            >
              <option value="all">Toutes</option>
              <option value="tender">Appels d&apos;offres</option>
              <option value="news">Presse</option>
            </select>
          </label>
        </div>

        {!signals && !error && (
          <div className="flex justify-center py-16">
            <Loader2
              className="text-primary h-6 w-6 animate-spin"
              aria-hidden="true"
            />
          </div>
        )}
        {signals && shown.length === 0 && (
          <div className="bg-card border-border text-muted-foreground rounded-xl border p-8 text-center text-sm">
            {tab === "new"
              ? signals.length
                ? "Tout est traité. Les nouveaux signaux arrivent demain matin."
                : "Aucun signal pour l'instant. Le premier passage a lieu demain à 6 h 30" +
                  (isAdmin ? ", ou cliquez sur « Lancer maintenant »." : ".")
              : tab === "added"
                ? "Aucun signal ajouté au CRM pour l'instant."
                : "Aucun signal écarté."}
          </div>
        )}
        <ul className="space-y-3">
          {shown.map((s) => (
            <SignalCard key={s.id} s={s} onChange={load} />
          ))}
        </ul>
      </div>
    </div>
  );
}

function SignalCard({
  s,
  onChange,
}: {
  s: Signal;
  onChange: () => Promise<void>;
}) {
  const [busy, setBusy] = useState("");
  const [orgName, setOrgName] = useState(s.org || s.buyer || "");
  const [mailOpen, setMailOpen] = useState(false);
  const left = daysLeft(s.deadline);
  const needsName = !s.known && !s.org && !s.buyer;

  async function act(action: "add" | "dismiss" | "restore") {
    if (action === "add" && needsName && !orgName.trim())
      return notify("Indiquez le nom de l'organisation.", "error");
    setBusy(action);
    try {
      const r = await authFetch(`/api/prospects/${s.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, org: orgName }),
      });
      const j = (await r.json().catch(() => ({}))) as {
        error?: string;
        created?: boolean;
      };
      if (!r.ok) throw new Error(j.error || `Erreur ${r.status}`);
      if (action === "add")
        notify(
          j.created
            ? "Organisation créée dans le CRM, avec le signal et le mail en note."
            : "Signal ajouté dans les notes de l'organisation.",
        );
      await onChange();
    } catch (e) {
      notify(friendlyError(e), "error");
    } finally {
      setBusy("");
    }
  }

  async function copyMail() {
    try {
      await navigator.clipboard.writeText(
        `${s.emailSubject}\n\n${s.emailBody}`,
      );
      notify("Mail copié.");
    } catch {
      notify("Copie impossible : sélectionnez le texte à la main.", "error");
    }
  }

  return (
    <li className="bg-card border-border rounded-xl border p-4 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <span
          className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border text-sm font-bold tabular-nums ${scoreCls(s.score)}`}
          title="Pertinence estimée par l'IA (sur 100)"
        >
          {s.score}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span className="text-foreground font-semibold">
              {SOURCE[s.source]}
            </span>
            {s.buyerType && (
              <span className="bg-muted rounded px-1.5 py-0.5">
                {s.buyerType}
              </span>
            )}
            {s.city && <span>{s.city}</span>}
            {s.country && s.country !== "France" && <span>{s.country}</span>}
            {s.place && s.source === "news" && <span>{s.place}</span>}
            <span>publié le {fmt(s.date)}</span>
            {left !== null && (
              <span
                className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium ${left <= 7 ? "bg-red-50 text-red-700" : "bg-sky-50 text-sky-800"}`}
              >
                <CalendarClock className="h-3 w-3" aria-hidden="true" />
                {left < 0
                  ? "date limite passée"
                  : `réponse avant le ${fmt(s.deadline!)} (${left} j)`}
              </span>
            )}
          </div>
          <h2 className="text-foreground mt-1 text-base font-bold">
            {s.org || s.buyer || s.title}
          </h2>
          {(s.org || s.buyer) && (
            <p className="text-foreground/80 text-sm">{s.title}</p>
          )}
          {s.known && (
            <p className="mt-1 inline-flex items-center gap-1.5 rounded-md bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-800">
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
              Déjà dans le CRM : {s.known.name}
            </p>
          )}
          <p className="text-muted-foreground mt-2 text-sm">{s.reason}</p>
          {s.action && (
            <p className="text-foreground mt-1 text-sm">
              <strong>À faire :</strong> {s.action}
            </p>
          )}
          {s.emailBody && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setMailOpen((v) => !v)}
                className="text-primary inline-flex items-center gap-1.5 text-sm font-medium hover:underline"
                aria-expanded={mailOpen}
              >
                <Mail className="h-4 w-4" aria-hidden="true" />
                {mailOpen ? "Masquer le mail préparé" : "Voir le mail préparé"}
              </button>
              {mailOpen && (
                <div className="border-border bg-muted/40 mt-2 rounded-lg border p-3">
                  <p className="text-foreground text-sm font-semibold">
                    {s.emailSubject}
                  </p>
                  <p className="text-foreground mt-2 text-sm whitespace-pre-wrap">
                    {s.emailBody}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void copyMail()}
                      className="border-border hover:bg-muted inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm"
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />
                      Copier
                    </button>
                    <a
                      href={`mailto:?subject=${encodeURIComponent(s.emailSubject)}&body=${encodeURIComponent(s.emailBody)}`}
                      className="border-border hover:bg-muted inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm"
                    >
                      <Mail className="h-4 w-4" aria-hidden="true" />
                      Ouvrir dans ma messagerie
                    </a>
                  </div>
                  <p className="text-muted-foreground mt-2 text-xs">
                    Préparé par l&apos;IA : vérifiez le destinataire et le
                    contenu avant d&apos;envoyer.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="border-border mt-3 flex flex-col gap-2 border-t pt-3 sm:flex-row sm:items-center sm:justify-between">
        <a
          href={s.url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm"
        >
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          {s.source === "news" ? "Lire l'article" : "Voir l'avis"}
        </a>
        {s.status === "new" ? (
          <div className="flex flex-wrap items-center gap-2">
            {needsName && (
              <input
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                placeholder="Nom de l'organisation"
                aria-label="Nom de l'organisation à créer"
                className="border-border bg-background min-w-0 flex-1 rounded-lg border px-2 py-1.5 text-sm sm:w-56 sm:flex-none"
              />
            )}
            <button
              type="button"
              onClick={() => void act("dismiss")}
              disabled={!!busy}
              className="border-border hover:bg-muted inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm disabled:opacity-50"
            >
              {busy === "dismiss" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <X className="h-4 w-4" aria-hidden="true" />
              )}
              Écarter
            </button>
            <button
              type="button"
              onClick={() => void act("add")}
              disabled={!!busy}
              className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold hover:opacity-90 disabled:opacity-50"
            >
              {busy === "add" ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Check className="h-4 w-4" aria-hidden="true" />
              )}
              {s.known?.kind === "organization"
                ? "Ajouter à sa fiche"
                : "Ajouter au CRM"}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            {s.status === "added" && (
              <Link
                href="/organisations"
                className="text-primary font-medium hover:underline"
              >
                Voir les organisations
              </Link>
            )}
            {s.handledBy && (
              <span className="text-muted-foreground text-xs">
                par {s.handledBy}
              </span>
            )}
            <button
              type="button"
              onClick={() => void act("restore")}
              disabled={!!busy}
              className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Remettre à traiter
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

function SettingsPanel({
  settings,
  onSaved,
}: {
  settings: Settings;
  onSaved: (s: Settings) => void;
}) {
  const [enabled, setEnabled] = useState(settings.enabled);
  const [ted, setTed] = useState(settings.ted);
  const [minScore, setMinScore] = useState(settings.minScore);
  const [keywords, setKeywords] = useState(settings.boampKeywords.join("\n"));
  const [queries, setQueries] = useState(settings.newsQueries.join("\n"));
  const [saving, setSaving] = useState(false);
  const lines = (s: string) =>
    s
      .split("\n")
      .map((x) => x.trim())
      .filter(Boolean);

  async function save() {
    setSaving(true);
    try {
      const r = await authFetch("/api/prospects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "settings",
          settings: {
            enabled,
            ted,
            minScore,
            boampKeywords: lines(keywords),
            newsQueries: lines(queries),
          },
        }),
      });
      const j = (await r.json().catch(() => ({}))) as {
        settings?: Settings;
        error?: string;
      };
      if (!r.ok || !j.settings)
        throw new Error(j.error || `Erreur ${r.status}`);
      notify("Réglages enregistrés : ils servent dès le prochain passage.");
      onSaved(j.settings);
    } catch (e) {
      notify(friendlyError(e), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-label="Réglages de l'agent"
      className="bg-card border-border space-y-4 rounded-xl border p-4 shadow-sm"
    >
      <div className="flex flex-col gap-3 text-sm sm:flex-row sm:flex-wrap sm:items-center sm:gap-6">
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-4 w-4"
          />
          Passage automatique chaque matin de semaine
        </label>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={ted}
            onChange={(e) => setTed(e.target.checked)}
            className="h-4 w-4"
          />
          Appels d&apos;offres européens (TED, hors France)
        </label>
        <label className="inline-flex items-center gap-2">
          Score minimal
          <input
            type="number"
            min={0}
            max={100}
            value={minScore}
            onChange={(e) => setMinScore(Number(e.target.value))}
            className="border-border bg-background w-20 rounded-lg border px-2 py-1 text-sm"
          />
        </label>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <label className="block text-sm">
          <span className="text-foreground font-semibold">
            Mots-clés des appels d&apos;offres (BOAMP)
          </span>
          <span className="text-muted-foreground block text-xs">
            Un par ligne, cherchés dans l&apos;objet des avis.
          </span>
          <textarea
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            rows={8}
            className="border-border bg-background mt-1 w-full rounded-lg border px-3 py-2 text-sm"
          />
        </label>
        <label className="block text-sm">
          <span className="text-foreground font-semibold">
            Recherches dans la presse (Google Actualités)
          </span>
          <span className="text-muted-foreground block text-xs">
            Une par ligne. Guillemets pour une expression exacte, OR pour
            l&apos;une ou l&apos;autre.
          </span>
          <textarea
            value={queries}
            onChange={(e) => setQueries(e.target.value)}
            rows={8}
            className="border-border bg-background mt-1 w-full rounded-lg border px-3 py-2 text-sm"
          />
        </label>
      </div>
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
        >
          {saving && (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          )}
          Enregistrer
        </button>
      </div>
    </section>
  );
}
