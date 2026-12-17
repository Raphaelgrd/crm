"use client";

import { useCallback, useEffect, useState } from "react";
import { Inbox, RefreshCw, UserPlus, X } from "lucide-react";
import { authFetch } from "@/lib/rapport";

interface Unmatched {
  id: string;
  email: string;
  name: string;
  lastSubject: string;
  lastDate: string;
  count: number;
  mailbox: string;
}
interface Data {
  enabled: boolean;
  lastRun?: string | null;
  mailboxes: string[];
  unmatched: Unmatched[];
}

const card =
  "border-border bg-card rounded-2xl border p-6 shadow-(--shadow-card)";

export function InboundMail() {
  const [data, setData] = useState<Data | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await authFetch("/api/mail/sync", { cache: "no-store" });
    if (r.ok) setData((await r.json()) as Data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const post = async (body: Record<string, unknown>) => {
    const r = await authFetch("/api/mail/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await r.json().catch(() => ({}))) as Record<string, unknown>;
  };

  const toggle = async () => {
    if (!data) return;
    setBusy(true);
    await post({ action: "settings", enabled: !data.enabled });
    await load();
    setBusy(false);
  };

  const run = async () => {
    setBusy(true);
    setMsg(null);
    const j = await post({ action: "run", days: 3 });
    const r = j.result as
      | { logged?: number; unmatched?: number; mailboxes?: number }
      | undefined;
    setMsg(
      r
        ? `${r.logged ?? 0} mail(s) classé(s), ${r.unmatched ?? 0} à rapprocher sur ${r.mailboxes ?? 0} boîte(s).`
        : "Terminé.",
    );
    await load();
    setBusy(false);
  };

  const createContact = async (u: Unmatched) => {
    setBusy(true);
    await post({ action: "create", id: u.id });
    await load();
    setBusy(false);
  };
  const dismiss = async (u: Unmatched) => {
    setBusy(true);
    await post({ action: "dismiss", id: u.id });
    await load();
    setBusy(false);
  };

  if (!data) return null;

  return (
    <div className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <Inbox className="h-5 w-5 text-sky-600" aria-hidden="true" />
            Entonnoir entrant — mails
          </h2>
          <p className="text-muted-foreground mt-1 max-w-xl text-sm">
            Les mails reçus dans les boîtes branchées enrichissent
            automatiquement les fiches : une note dans la timeline du contact
            reconnu, et les expéditeurs inconnus arrivent ci-dessous pour créer
            le contact en un clic. <strong>Aucun mail n'est envoyé.</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={toggle}
          disabled={busy}
          className={`shrink-0 rounded-full px-4 py-2 text-sm font-bold transition-colors disabled:opacity-50 ${
            data.enabled
              ? "bg-emerald-600 text-white hover:bg-emerald-700"
              : "border-border border bg-card hover:bg-muted"
          }`}
        >
          {data.enabled ? "Activé" : "Désactivé"}
        </button>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
        <button
          type="button"
          onClick={run}
          disabled={busy}
          className="border-border inline-flex items-center gap-2 rounded-lg border px-3 py-2 font-medium hover:bg-muted disabled:opacity-50"
        >
          <RefreshCw
            className={`h-4 w-4 ${busy ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          Importer maintenant
        </button>
        <span className="text-muted-foreground">
          {data.mailboxes.length} boîte(s) branchée(s)
          {data.lastRun
            ? ` · dernier passage ${new Date(data.lastRun).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}`
            : " · jamais lancé"}
        </span>
      </div>
      {msg && (
        <p className="mt-2 text-sm font-medium text-emerald-700">{msg}</p>
      )}

      {data.unmatched.length > 0 && (
        <div className="mt-5">
          <h3 className="text-sm font-bold">
            À rapprocher ({data.unmatched.length})
          </h3>
          <p className="text-muted-foreground mb-2 text-xs">
            Expéditeurs inconnus. Crée le contact ou ignore.
          </p>
          <div className="space-y-2">
            {data.unmatched.map((u) => (
              <div
                key={u.id}
                className="border-border flex flex-wrap items-center gap-3 rounded-xl border px-4 py-2.5 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">
                    {u.name || u.email}
                  </div>
                  <div className="text-muted-foreground truncate text-xs">
                    {u.email} · « {u.lastSubject} » · {u.count} mail(s)
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => createContact(u)}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground hover:opacity-90 disabled:opacity-50"
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  Créer le contact
                </button>
                <button
                  type="button"
                  onClick={() => dismiss(u)}
                  disabled={busy}
                  className="border-border inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50"
                  aria-label="Ignorer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
