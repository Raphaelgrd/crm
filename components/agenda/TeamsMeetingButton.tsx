"use client";

import { useCallback, useEffect, useState } from "react";
import { Video, X, Copy, Check, ExternalLink } from "lucide-react";
import { authFetch, useCrmUser } from "@/lib/rapport";

// Bouton « Réunion Teams » (admins) : crée une réunion Teams depuis le CRM, avec enregistrement
// + transcription activés d'office (recordAutomatically). Le compte rendu remonte ensuite tout seul.

interface Created {
  joinUrl: string;
  eventWebLink?: string;
  organizer: string;
}

/** Prochaine demi-heure ronde, au format valeur d'un champ datetime-local. */
function nextHalfHour(): string {
  const d = new Date();
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() <= 30 ? 30 : 60);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export default function TeamsMeetingButton({
  className = "",
}: {
  className?: string;
}) {
  const { isAdmin } = useCrmUser();
  const [open, setOpen] = useState(false);
  if (!isAdmin) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={
          className ||
          "inline-flex cursor-pointer items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700"
        }
      >
        <Video className="h-4 w-4" aria-hidden="true" />
        Réunion Teams
      </button>
      {open && <TeamsMeetingModal onClose={() => setOpen(false)} />}
    </>
  );
}

function TeamsMeetingModal({ onClose }: { onClose: () => void }) {
  const [subject, setSubject] = useState("");
  const [start, setStart] = useState(nextHalfHour);
  const [durationMin, setDurationMin] = useState(30);
  const [attendees, setAttendees] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [created, setCreated] = useState<Created | null>(null);
  const [copied, setCopied] = useState(false);

  // Vérifie qu'une boîte est branchée pour créer des réunions.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await authFetch("/api/meetings/create");
        const j = (await r.json().catch(() => ({}))) as {
          mailboxes?: { email: string }[];
        };
        if (alive && (!j.mailboxes || j.mailboxes.length === 0))
          setNeedsSetup(true);
      } catch {
        /* on laisse l'utilisateur tenter quand même */
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const submit = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const list = attendees
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter((s) => /.+@.+\..+/.test(s));
      const r = await authFetch("/api/meetings/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: subject.trim() || "Réunion Netforce",
          start: new Date(start).toISOString(),
          durationMin,
          attendees: list,
        }),
      });
      const j = (await r.json().catch(() => ({}))) as Created & {
        ok?: boolean;
        error?: string;
      };
      if (!r.ok || !j.ok) throw new Error(j.error ?? `Erreur ${r.status}`);
      setCreated({
        joinUrl: j.joinUrl,
        eventWebLink: j.eventWebLink,
        organizer: j.organizer,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Échec de la création.");
    } finally {
      setBusy(false);
    }
  }, [subject, start, durationMin, attendees]);

  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.joinUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* copie manuelle possible */
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="bg-background max-h-[90vh] w-full max-w-md overflow-auto rounded-2xl border border-border p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-foreground flex items-center gap-2 text-lg font-bold">
            <Video className="h-5 w-5 text-indigo-600" aria-hidden="true" />{" "}
            Réunion Teams
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground"
            aria-label="Fermer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {created ? (
          <div className="space-y-3 text-sm">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-200">
              <p className="font-semibold">Réunion créée ✅</p>
              <p className="mt-1 text-xs">
                Elle s&apos;enregistrera et se transcrira <b>automatiquement</b>{" "}
                au démarrage. Le compte rendu remontera tout seul dans « Comptes
                rendus ».
              </p>
            </div>
            <div>
              <label className="text-muted-foreground mb-1 block text-xs font-medium">
                Lien de la réunion
              </label>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={created.joinUrl}
                  className="bg-muted/40 min-w-0 flex-1 rounded-lg border border-border px-2 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={copy}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copied ? "Copié" : "Copier"}
                </button>
              </div>
            </div>
            {created.eventWebLink && (
              <a
                href={created.eventWebLink}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:underline"
              >
                <ExternalLink className="h-3.5 w-3.5" /> Ouvrir dans
                l&apos;agenda Outlook
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="mt-2 w-full rounded-lg bg-muted px-3 py-2 text-sm font-semibold hover:bg-muted/70"
            >
              Fermer
            </button>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            {needsSetup && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                Aucune boîte n&apos;est encore autorisée à créer des réunions.
                Va dans{" "}
                <a
                  href="/settings#boites-mail"
                  className="font-semibold underline"
                >
                  Réglages → Boîtes mail
                </a>{" "}
                et reconnecte ta boîte avec l&apos;autorisation « créer des
                réunions Teams ».
              </div>
            )}
            <div>
              <label className="text-muted-foreground mb-1 block text-xs font-medium">
                Sujet
              </label>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Réunion Netforce"
                className="bg-background w-full rounded-lg border border-border px-3 py-2"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-muted-foreground mb-1 block text-xs font-medium">
                  Début
                </label>
                <input
                  type="datetime-local"
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                  className="bg-background w-full rounded-lg border border-border px-3 py-2"
                />
              </div>
              <div>
                <label className="text-muted-foreground mb-1 block text-xs font-medium">
                  Durée
                </label>
                <select
                  value={durationMin}
                  onChange={(e) => setDurationMin(Number(e.target.value))}
                  className="bg-background w-full rounded-lg border border-border px-3 py-2"
                >
                  <option value={15}>15 min</option>
                  <option value={30}>30 min</option>
                  <option value={45}>45 min</option>
                  <option value={60}>1 h</option>
                  <option value={90}>1 h 30</option>
                  <option value={120}>2 h</option>
                </select>
              </div>
            </div>
            <div>
              <label className="text-muted-foreground mb-1 block text-xs font-medium">
                Invités (e-mails, facultatif)
              </label>
              <textarea
                value={attendees}
                onChange={(e) => setAttendees(e.target.value)}
                rows={2}
                placeholder="prenom@exemple.com, autre@exemple.com"
                className="bg-background w-full rounded-lg border border-border px-3 py-2 text-xs"
              />
            </div>
            <div className="rounded-lg border border-border bg-muted/40 p-2.5 text-[11px] text-muted-foreground">
              Enregistrement + transcription <b>automatiques</b> dès le
              démarrage. Teams prévient toujours les participants que la réunion
              est enregistrée.
            </div>
            {error && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
                {error}
              </p>
            )}
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy}
              className="w-full rounded-lg bg-indigo-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
            >
              {busy ? "Création…" : "Créer la réunion Teams"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
