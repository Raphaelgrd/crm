"use client";

import { askConfirm } from "@/lib/ui/dialogs";
import { useCallback, useEffect, useState } from "react";
import { Copy, Mail, Plus, Trash2, Video } from "lucide-react";
import { authFetch, useCrmUser } from "@/lib/rapport";

// Paramètres → Boîtes mail : les boîtes Outlook / Microsoft 365 de l'équipe branchées au CRM (lecture), et la boîte d'envoi de Laurent.
// Claude les lit par le connecteur du CRM ; chaque fiche contact montre les mails échangés avec la personne.

interface Account {
  id: string;
  email: string;
  name: string;
  connectedBy: string;
  connectedAt: string;
  lastError: string | null;
  lastUsedAt: string | null;
  canSend: boolean;
  canMeetings: boolean;
}
interface Data {
  configured: boolean;
  redirectUri: string;
  senderEmail: string;
  accounts: Account[];
}

export function MailAccounts() {
  const { isAdmin } = useCrmUser();
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    const r = await authFetch("/api/outlook", { cache: "no-store" });
    if (r.ok) setData((await r.json()) as Data);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    void load().catch(() => {});
    // Retour de la connexion Microsoft : message puis adresse propre.
    const p = new URLSearchParams(window.location.search);
    const ok = p.get("outlook_ok");
    const ko = p.get("outlook_erreur");
    if (ok || ko) {
      setMsg(
        ok
          ? { ok: true, text: `Boîte ${ok} branchée.` }
          : { ok: false, text: ko ?? "" },
      );
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}#boites-mail`,
      );
      document
        .getElementById("boites-mail")
        ?.scrollIntoView({ block: "start" });
    }
  }, [isAdmin, load]);

  if (!isAdmin) return null;

  const connect = async (
    opts: {
      send?: boolean;
      files?: boolean;
      meetings?: boolean;
      organize?: boolean;
    } = {},
  ) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await authFetch("/api/outlook/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(opts),
      });
      const j = (await r.json().catch(() => ({}))) as {
        url?: string;
        error?: string;
      };
      if (!r.ok || !j.url) throw new Error(j.error ?? `Erreur ${r.status}`);
      window.location.href = j.url;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
      setBusy(false);
    }
  };

  const remove = async (a: Account) => {
    if (
      !(await askConfirm(
        `Claude et le CRM ne liront plus ${a.email}. Tu pourras la rebrancher plus tard.`,
        {
          title: "Débrancher la boîte ?",
          confirmLabel: "Débrancher",
          danger: true,
        },
      ))
    )
      return;
    const r = await authFetch(`/api/outlook?id=${a.id}`, { method: "DELETE" });
    setMsg(
      r.ok
        ? { ok: true, text: `${a.email} débranchée.` }
        : { ok: false, text: "Impossible de débrancher la boîte." },
    );
    await load();
  };

  const card =
    "border-border bg-card rounded-2xl border p-6 shadow-(--shadow-card)";
  return (
    <section id="boites-mail" className={`${card} scroll-mt-20`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-foreground flex items-center gap-2 text-base font-bold">
            <Mail className="text-primary h-5 w-5" aria-hidden="true" /> Boîtes
            mail Outlook
          </h2>
          <p className="text-muted-foreground mt-1 max-w-2xl text-sm">
            Branche les boîtes Outlook / Microsoft 365 de l&apos;équipe : Claude
            peut alors chercher et lire les mails de toutes les boîtes
            (connecteur du CRM), et chaque fiche contact montre les mails
            échangés avec la personne. Seule la boîte d&apos;envoi de Laurent
            peut envoyer ; aucune boîte n&apos;est modifiée ni vidée.
          </p>
        </div>
        {data?.configured && (
          <button
            type="button"
            onClick={() => void connect({})}
            disabled={busy}
            className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-60"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />{" "}
            {busy ? "Ouverture de Microsoft…" : "Brancher une boîte Outlook"}
          </button>
        )}
      </div>

      {msg && (
        <p
          className={`mt-4 rounded-lg px-3 py-2 text-sm ${msg.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}
        >
          {msg.text}
        </p>
      )}

      {data && !data.configured && (
        <div className="border-border mt-4 rounded-xl border border-dashed p-4 text-sm">
          <p className="text-foreground font-semibold">
            À faire une seule fois (environ 10 minutes), dans le portail
            Microsoft Azure :
          </p>
          <ol className="text-foreground mt-2 list-decimal space-y-1.5 pl-5">
            <li>
              Ouvre <b>portal.azure.com</b> → « Inscriptions d&apos;applications
              » → « Nouvelle inscription ». Nom : <b>Netforce CRM</b>. Types de
              comptes :{" "}
              <b>
                comptes dans un annuaire organisationnel et comptes Microsoft
                personnels
              </b>
              .
            </li>
            <li>
              URI de redirection, type <b>Web</b> :
              <span className="bg-muted ml-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-xs break-all">
                {data.redirectUri}
                <button
                  type="button"
                  title="Copier"
                  aria-label="Copier l'adresse"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(data.redirectUri)
                      .then(() => {
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      });
                  }}
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {copied && <span className="text-emerald-700">copié</span>}
              </span>
            </li>
            <li>
              « Autorisations des API » → Microsoft Graph →{" "}
              <b>Autorisations déléguées</b> : <b>Mail.Read</b>,{" "}
              <b>Mail.Send</b>, <b>Files.Read.All</b> (import depuis SharePoint
              dans la banque d&apos;images), <b>OnlineMeetings.Read</b> et{" "}
              <b>OnlineMeetingTranscript.Read.All</b> (comptes rendus Teams
              automatiques), <b>User.Read</b> et <b>offline_access</b>. Clique
              ensuite sur{" "}
              <b>« Accorder un consentement d&apos;administrateur »</b>{" "}
              (nécessaire pour les transcriptions).
            </li>
            <li>
              « Certificats et secrets » → « Nouveau secret client » (24 mois) →
              copie la <b>Valeur</b> tout de suite (elle ne s&apos;affiche
              qu&apos;une fois).
            </li>
            <li>
              Sur Vercel (Settings → Environment Variables) :{" "}
              <b>MS_CLIENT_ID</b> = « ID d&apos;application (client) » de la
              page Vue d&apos;ensemble, <b>MS_CLIENT_SECRET</b> = la valeur du
              secret. Puis « Redeploy ».
            </li>
          </ol>
          <p className="text-muted-foreground mt-2 text-xs">
            Ne m&apos;envoie jamais ces valeurs : colle-les toi-même dans
            Vercel. Le bouton « Brancher une boîte Outlook » apparaîtra ici
            ensuite.
          </p>
        </div>
      )}

      {data?.configured && (
        <SenderBox
          data={data}
          busy={busy}
          onConnect={() => void connect({ send: true })}
        />
      )}

      {data?.configured && (
        <MeetingsBox
          data={data}
          busy={busy}
          onConnect={() => void connect({ meetings: true, organize: true })}
        />
      )}

      {data?.configured && (
        <div className="mt-4 space-y-2">
          {data.accounts.length === 0 && (
            <p className="text-muted-foreground text-sm">
              Aucune boîte branchée. Clique sur « Brancher une boîte Outlook »
              et connecte-toi avec le compte voulu.
            </p>
          )}
          {data.accounts.map((a) => (
            <div
              key={a.id}
              className="border-border flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3"
            >
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${a.lastError ? "bg-red-500" : "bg-emerald-500"}`}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <p className="text-foreground truncate text-sm font-semibold">
                  {a.name}{" "}
                  <span className="text-muted-foreground font-normal">
                    · {a.email}
                  </span>
                  {a.canSend && (
                    <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                      envoie les mails du CRM
                    </span>
                  )}
                  {a.canMeetings && (
                    <span className="ml-2 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800 dark:bg-sky-950/40 dark:text-sky-300">
                      comptes rendus Teams
                    </span>
                  )}
                </p>
                <p
                  className={`text-xs ${a.lastError ? "text-red-700" : "text-muted-foreground"}`}
                >
                  {a.lastError
                    ? `${a.lastError} Clique sur « Brancher une boîte Outlook » et reconnecte ${a.email}.`
                    : `Branchée par ${a.connectedBy || "—"} le ${new Date(a.connectedAt).toLocaleDateString("fr-FR")}${a.lastUsedAt ? ` · dernière lecture ${new Date(a.lastUsedAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}` : ""}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void remove(a)}
                className="text-muted-foreground hover:bg-muted inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold hover:text-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Débrancher
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/** Lecture des réunions Teams : les transcriptions deviennent des comptes rendus (en attente de relecture). */
function MeetingsBox({
  data,
  busy,
  onConnect,
}: {
  data: Data;
  busy: boolean;
  onConnect: (email: string) => void;
}) {
  const connected = data.accounts.filter((a) => a.canMeetings && !a.lastError);
  const ready = connected.length > 0;
  return (
    <div
      className={`mt-4 rounded-xl border p-4 text-sm ${ready ? "border-sky-200 bg-sky-50/60 dark:border-sky-900 dark:bg-sky-950/20" : "border-border bg-muted/40"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-foreground flex items-center gap-2 font-semibold">
            <Video className="h-4 w-4 text-sky-600" aria-hidden="true" />{" "}
            Réunions Teams automatiques
          </p>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {ready
              ? `Branché pour ${connected.map((a) => a.email).join(", ")}. Chaque réunion Teams enregistrée et transcrite devient un compte rendu (résumé, décisions, tâches), rangé dans « Comptes rendus ». Le CRM peut aussi créer des réunions Teams qui s'enregistrent toutes seules (bouton « Réunion Teams » dans l'Agenda).`
              : "Branche la boîte de Gérard ou de Laurent : (1) leurs réunions enregistrées et transcrites deviennent des comptes rendus préparés par l'IA, et (2) le CRM peut créer des réunions Teams qui s'enregistrent automatiquement (Agenda → « Réunion Teams »). Teams prévient toujours les participants que la réunion est enregistrée."}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onConnect("")}
          disabled={busy}
          className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-sky-700 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-60"
        >
          <Video className="h-4 w-4" aria-hidden="true" />{" "}
          {busy
            ? "Ouverture de Microsoft…"
            : ready
              ? "Brancher une autre boîte"
              : "Brancher la lecture des réunions"}
        </button>
      </div>
    </div>
  );
}

/** Boîte d'envoi : tous les mails du CRM aux contacts partent de la vraie boîte de Laurent une fois branchée. */
function SenderBox({
  data,
  busy,
  onConnect,
}: {
  data: Data;
  busy: boolean;
  onConnect: () => void;
}) {
  const acc = data.accounts.find(
    (a) => a.email === data.senderEmail.toLowerCase(),
  );
  const ready = !!acc?.canSend && !acc.lastError;
  return (
    <div
      className={`mt-4 rounded-xl border p-4 text-sm ${ready ? "border-emerald-200 bg-emerald-50/60" : "border-amber-200 bg-amber-50/70"}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-foreground font-semibold">
            Boîte d&apos;envoi : {data.senderEmail}
          </p>
          <p className="text-muted-foreground mt-0.5 text-xs">
            {ready
              ? "Branchée : les invitations Data Room, les mails de l'assistant, les relances automatiques et les campagnes jusqu'à 25 destinataires partent de cette boîte (visibles dans ses Éléments envoyés)."
              : acc?.lastError
                ? `${acc.lastError} En attendant, les mails partent au nom de Laurent par le service d'envoi du CRM.`
                : "Pas encore branchée : les mails partent au nom de Laurent par le service d'envoi du CRM. Laurent clique sur le bouton et se connecte avec son compte Microsoft (il accepte l'envoi de mails)."}
          </p>
        </div>
        {!ready && (
          <button
            type="button"
            onClick={onConnect}
            disabled={busy}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
          >
            <Mail className="h-4 w-4" aria-hidden="true" />{" "}
            {busy
              ? "Ouverture de Microsoft…"
              : "Brancher la boîte d'envoi de Laurent"}
          </button>
        )}
      </div>
    </div>
  );
}
