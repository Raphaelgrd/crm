"use client";

import { useState } from "react";
import { ExternalLink, Mail, Paperclip } from "lucide-react";
import { authFetch, useCrmUser } from "@/lib/rapport";

// Fiche contact → « Mails échangés » : les mails avec cette personne dans toutes les boîtes Outlook branchées.
// Chargés à la demande (un clic) pour garder la fiche rapide. Admins seulement.

interface Msg {
  mailbox: string;
  id: string;
  subject: string;
  from: string;
  fromName: string;
  to: string[];
  date: string;
  preview: string;
  webLink: string;
  hasAttachments: boolean;
}

export function ContactMails({ email }: { email: string }) {
  const { isAdmin } = useCrmUser();
  const [state, setState] = useState<"idle" | "loading" | "done">("idle");
  const [data, setData] = useState<{ configured: boolean; mailboxes: string[]; messages: Msg[]; errors: { mailbox: string; error: string }[] } | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [bodies, setBodies] = useState<Record<string, string>>({});

  if (!isAdmin || !email.includes("@")) return null;

  const load = async () => {
    setState("loading");
    setError("");
    try {
      const r = await authFetch(`/api/outlook/messages?contact=${encodeURIComponent(email)}&limit=30`, { cache: "no-store" });
      const j = (await r.json()) as typeof data & { error?: string };
      if (!r.ok || !j) throw new Error(j?.error ?? `Erreur ${r.status}`);
      setData(j);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setState("done");
    }
  };

  const toggle = async (m: Msg) => {
    const k = `${m.mailbox}|${m.id}`;
    setOpen(open === k ? null : k);
    if (bodies[k] !== undefined) return;
    try {
      const r = await authFetch(`/api/outlook/message?mailbox=${encodeURIComponent(m.mailbox)}&id=${encodeURIComponent(m.id)}`, { cache: "no-store" });
      const j = (await r.json()) as { message?: { body: string }; error?: string };
      setBodies((b) => ({ ...b, [k]: r.ok && j.message ? j.message.body || "(mail vide)" : (j.error ?? "Lecture impossible.") }));
    } catch {
      setBodies((b) => ({ ...b, [k]: "Lecture impossible." }));
    }
  };

  const dt = (iso: string) => (iso ? new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
  const low = email.toLowerCase();
  return (
    <div>
      <p className="text-muted-foreground mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase">
        <Mail className="h-3.5 w-3.5" aria-hidden="true" /> Mails échangés
      </p>
      {state === "idle" && (
        <button type="button" onClick={() => void load()} className="border-border text-foreground hover:bg-muted rounded-lg border px-3 py-1.5 text-sm font-semibold">
          Voir les mails avec {email}
        </button>
      )}
      {state === "loading" && <p className="text-muted-foreground text-sm">Recherche dans les boîtes Outlook…</p>}
      {state === "done" && error && <p className="text-sm text-red-700">{error}</p>}
      {state === "done" && data && !data.configured && <p className="text-muted-foreground text-sm">Aucune boîte Outlook branchée : Paramètres → Boîtes mail Outlook.</p>}
      {state === "done" && data?.configured && (
        <>
          {data.mailboxes.length === 0 && <p className="text-muted-foreground text-sm">Aucune boîte Outlook branchée : Paramètres → Boîtes mail Outlook.</p>}
          {data.mailboxes.length > 0 && data.messages.length === 0 && <p className="text-muted-foreground text-sm">Aucun mail avec {email} dans {data.mailboxes.join(", ")}.</p>}
          {data.errors.map((e) => (
            <p key={e.mailbox} className="mb-1 text-xs text-amber-700">
              {e.mailbox} : {e.error}
            </p>
          ))}
          <ul className="border-border divide-border divide-y overflow-hidden rounded-xl border">
            {data.messages.map((m) => {
              const k = `${m.mailbox}|${m.id}`;
              const incoming = m.from === low;
              return (
                <li key={k}>
                  <button type="button" onClick={() => void toggle(m)} className="hover:bg-muted/50 w-full px-3 py-2 text-left" aria-expanded={open === k}>
                    <span className="flex items-center gap-2">
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${incoming ? "bg-sky-50 text-sky-700" : "bg-emerald-50 text-emerald-700"}`}>{incoming ? "Reçu" : "Envoyé"}</span>
                      <span className="text-foreground min-w-0 flex-1 truncate text-sm font-semibold">{m.subject}</span>
                      {m.hasAttachments && <Paperclip className="text-muted-foreground h-3.5 w-3.5 shrink-0" aria-label="Pièce jointe" />}
                      <span className="text-muted-foreground shrink-0 text-xs">{dt(m.date)}</span>
                    </span>
                    <span className="text-muted-foreground mt-0.5 block truncate text-xs">
                      {incoming ? `De ${m.fromName || m.from}` : `De ${m.fromName || m.from} à ${m.to.join(", ")}`} · boîte {m.mailbox}
                    </span>
                    {open !== k && <span className="text-muted-foreground mt-0.5 line-clamp-2 block text-xs">{m.preview}</span>}
                  </button>
                  {open === k && (
                    <div className="px-3 pb-3">
                      <p className="text-foreground bg-muted/40 max-h-72 overflow-y-auto rounded-lg p-3 text-xs leading-relaxed whitespace-pre-wrap">{bodies[k] ?? "Chargement…"}</p>
                      {m.webLink && (
                        <a href={m.webLink} target="_blank" rel="noopener noreferrer" className="text-primary mt-2 inline-flex items-center gap-1 text-xs font-semibold hover:underline">
                          Ouvrir dans Outlook <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
