"use client";

import { askConfirm } from "@/lib/ui/dialogs";
import { useCallback, useEffect, useState } from "react";
import { MessageCircle, Trash2 } from "lucide-react";
import { authFetch, useCrmUser } from "@/lib/rapport";

// Paramètres → WhatsApp : l'équipe écrit au numéro WhatsApp de Netforce et l'Assistant IA répond avec les données du CRM.
// Un numéro autorisé = un membre de l'équipe (ses droits dans le CRM s'appliquent).

interface Link {
  number: string;
  email: string;
  addedBy: string;
  lastAt: number | null;
}
interface Data {
  config: { token: boolean; phoneNumberId: boolean; verifyToken: boolean; appSecret: boolean };
  users: Link[];
  webhook: string;
}
interface Member {
  email: string;
  name: string;
  member: boolean;
  isBot: boolean;
}

const VARS: { key: keyof Data["config"]; name: string }[] = [
  { key: "token", name: "WHATSAPP_TOKEN" },
  { key: "phoneNumberId", name: "WHATSAPP_PHONE_NUMBER_ID" },
  { key: "verifyToken", name: "WHATSAPP_VERIFY_TOKEN" },
  { key: "appSecret", name: "WHATSAPP_APP_SECRET" },
];

const pretty = (n: string) => "+" + n.replace(/^(\d{2})(\d)(\d{2})(\d{2})(\d{2})(\d{2})$/, "$1 $2 $3 $4 $5 $6");

export function WhatsAppAccess() {
  const { isAdmin } = useCrmUser();
  const [data, setData] = useState<Data | null>(null);
  const [team, setTeam] = useState<Member[]>([]);
  const [number, setNumber] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const [w, t] = await Promise.all([authFetch("/api/admin/whatsapp"), authFetch("/api/team")]);
    if (w.ok) setData((await w.json()) as Data);
    if (t.ok) setTeam((((await t.json()) as { members?: Member[] }).members ?? []).filter((m) => m.member && !m.isBot));
  }, []);

  useEffect(() => {
    if (isAdmin) void load().catch(() => {});
  }, [isAdmin, load]);

  if (!isAdmin) return null;
  const ready = data ? VARS.every((v) => data.config[v.key]) : false;
  const nameOf = (e: string) => team.find((m) => m.email.toLowerCase() === e)?.name ?? e;

  const add = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await authFetch("/api/admin/whatsapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ number, email }) });
      const j = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) throw new Error(j.error ?? `Erreur ${r.status}`);
      setNumber("");
      setMsg({ ok: true, text: "Numéro autorisé." });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async (n: string) => {
    if (!(await askConfirm(`Le ${pretty(n)} ne pourra plus écrire à l'assistant WhatsApp.`, { title: "Retirer l'accès WhatsApp ?", confirmLabel: "Retirer", danger: true }))) return;
    await authFetch(`/api/admin/whatsapp?number=${n}`, { method: "DELETE" });
    await load();
  };

  return (
    <div className="border-border bg-card rounded-2xl border p-5 shadow-(--shadow-card)">
      <h2 className="text-foreground flex items-center gap-2 text-base font-bold">
        <MessageCircle className="h-4 w-4 text-gray-400" aria-hidden="true" />
        WhatsApp
      </h2>
      <p className="text-muted-foreground mt-1 text-xs">
        L&apos;équipe écrit ou envoie une note vocale au numéro WhatsApp de Netforce ; l&apos;Assistant IA répond avec les données du CRM.
        Seuls les numéros ci-dessous sont servis, avec les droits de leur membre.
      </p>

      {data && (
        <div className={"mt-3 rounded-lg px-3 py-2 text-xs " + (ready ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900")}>
          {ready ? (
            <p className="font-semibold">Connexion à WhatsApp configurée.</p>
          ) : (
            <>
              <p className="font-semibold">À configurer sur Vercel :</p>
              <ul className="mt-1 space-y-0.5">
                {VARS.map((v) => (
                  <li key={v.key}>
                    {data.config[v.key] ? "✓" : "✗"} <code>{v.name}</code>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-1">
            Adresse du webhook à donner à Meta : <code className="break-all">{data.webhook}</code>
          </p>
        </div>
      )}

      <form
        className="mt-3 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <input
          value={number}
          onChange={(e) => setNumber(e.target.value)}
          placeholder="+33 6 12 34 56 78"
          className="border-border bg-card w-44 rounded-lg border px-3 py-2 text-sm"
          aria-label="Numéro WhatsApp"
          required
        />
        <select value={email} onChange={(e) => setEmail(e.target.value)} className="border-border bg-card rounded-lg border px-3 py-2 text-sm" aria-label="Membre de l'équipe" required>
          <option value="">Membre de l&apos;équipe…</option>
          {team.map((m) => (
            <option key={m.email} value={m.email.toLowerCase()}>
              {m.name}
            </option>
          ))}
        </select>
        <button type="submit" disabled={busy} className="bg-primary text-primary-foreground rounded-lg px-3 py-2 text-sm font-semibold hover:opacity-90 disabled:opacity-50">
          {busy ? "…" : "Autoriser"}
        </button>
      </form>
      {msg && <p className={"mt-2 text-sm font-medium " + (msg.ok ? "text-emerald-700" : "text-red-700")}>{msg.text}</p>}

      {data && (
        <ul className="divide-border border-border mt-3 divide-y rounded-xl border">
          {data.users.map((u) => (
            <li key={u.number} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
              <div className="min-w-0">
                <p className="text-foreground font-semibold tabular-nums">{pretty(u.number)}</p>
                <p className="text-muted-foreground truncate text-xs">
                  {nameOf(u.email)}
                  {u.lastAt ? ` · dernier message le ${new Date(u.lastAt).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })}` : " · aucun message"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void remove(u.number)}
                className="text-muted-foreground rounded-md p-1 hover:bg-red-50 hover:text-red-600"
                aria-label={`Retirer le ${pretty(u.number)}`} title={`Retirer le ${pretty(u.number)}`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
          {!data.users.length && <li className="text-muted-foreground px-3 py-2 text-sm">Aucun numéro autorisé.</li>}
        </ul>
      )}
    </div>
  );
}
