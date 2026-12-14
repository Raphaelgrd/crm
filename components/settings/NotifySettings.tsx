"use client";

import { useEffect, useMemo, useState } from "react";
import { Bell, Plus, X } from "lucide-react";
import { authFetch, useCrmUser, useTeamMembers } from "@/lib/rapport";
import { notify } from "@/lib/ui/dialogs";

// Paramètres → Notifications par email : qui reçoit l'alerte « nouveau contact » (formulaire du site)
// et le rapport d'activité quotidien. Réglé par les admins.

interface Settings {
  leadTo: string[];
  dailyTo: string[];
}
const KINDS: { key: keyof Settings; label: string }[] = [
  { key: "leadTo", label: "Nouveaux contacts" },
  { key: "dailyTo", label: "Rapport quotidien" },
];

export function NotifySettings() {
  const { isAdmin } = useCrmUser();
  const { members } = useTeamMembers();
  const [s, setS] = useState<Settings | null>(null);
  const [extra, setExtra] = useState("");

  useEffect(() => {
    if (!isAdmin) return;
    void authFetch("/api/settings/notifications", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<Settings>) : null))
      .then((j) => j && setS({ leadTo: j.leadTo, dailyTo: j.dailyTo }))
      .catch(() => {});
  }, [isAdmin]);

  const people = useMemo(() => {
    const team = members.filter((m) => !m.isBot && m.email).map((m) => ({ email: m.email.toLowerCase(), name: m.name }));
    const known = new Set(team.map((t) => t.email));
    const others = [...new Set([...(s?.leadTo ?? []), ...(s?.dailyTo ?? [])])].filter((e) => !known.has(e)).map((email) => ({ email, name: "" }));
    return [...team, ...others];
  }, [members, s]);

  if (!isAdmin) return null;

  const save = async (next: Settings) => {
    const prev = s;
    setS(next);
    const r = await authFetch("/api/settings/notifications", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
    if (!r.ok) {
      setS(prev);
      notify("Enregistrement impossible.", "error");
    }
  };
  const toggle = (k: keyof Settings, email: string) => {
    if (!s) return;
    const list = s[k].includes(email) ? s[k].filter((e) => e !== email) : [...s[k], email];
    void save({ ...s, [k]: list });
  };
  const addExtra = () => {
    const e = extra.trim().toLowerCase();
    if (!s || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return notify("Adresse email invalide.", "error");
    setExtra("");
    void save({ ...s, leadTo: [...new Set([...s.leadTo, e])] });
  };

  return (
    <section id="notifications" className="border-border bg-card scroll-mt-20 rounded-2xl border p-5 shadow-(--shadow-card)">
      <h2 className="text-foreground flex items-center gap-2 text-base font-bold">
        <Bell className="h-4 w-4 text-gray-400" aria-hidden="true" /> Notifications par email
      </h2>
      <p className="text-muted-foreground mt-1 mb-4 text-xs">Qui reçoit un email à chaque nouveau contact arrivé par le site, et le rapport d&apos;activité de l&apos;équipe chaque soir.</p>
      {!s ? (
        <p className="text-muted-foreground text-sm">Chargement…</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead>
                <tr className="border-border border-b">
                  <th className="text-muted-foreground py-2 text-left text-xs font-semibold">Personne</th>
                  {KINDS.map((k) => (
                    <th key={k.key} className="text-muted-foreground px-2 py-2 text-center text-xs font-semibold">
                      {k.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {people.map((p) => (
                  <tr key={p.email} className="border-border/60 border-b last:border-0">
                    <td className="py-2">
                      <span className="text-foreground font-medium">{p.name || p.email}</span>
                      {p.name && <span className="text-muted-foreground"> · {p.email}</span>}
                      {!p.name && (
                        <button
                          type="button"
                          title="Retirer cette adresse"
                          aria-label={`Retirer ${p.email}`}
                          onClick={() => void save({ leadTo: s.leadTo.filter((e) => e !== p.email), dailyTo: s.dailyTo.filter((e) => e !== p.email) })}
                          className="text-muted-foreground ml-2 align-middle hover:text-red-600"
                        >
                          <X className="inline h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      )}
                    </td>
                    {KINDS.map((k) => (
                      <td key={k.key} className="px-2 py-2 text-center">
                        <input type="checkbox" aria-label={`${k.label} pour ${p.name || p.email}`} checked={s[k.key].includes(p.email)} onChange={() => toggle(k.key, p.email)} className="h-4 w-4 cursor-pointer" />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <form
            className="mt-3 flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              addExtra();
            }}
          >
            <input
              type="email"
              value={extra}
              onChange={(e) => setExtra(e.target.value)}
              placeholder="Autre adresse (hors équipe)"
              className="border-border bg-background w-64 rounded-lg border px-3 py-1.5 text-sm"
            />
            <button type="submit" className="border-border hover:bg-muted inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold">
              <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Ajouter
            </button>
          </form>
          {s.leadTo.length === 0 && <p className="mt-2 text-xs text-amber-700">Personne ne reçoit les nouveaux contacts.</p>}
        </>
      )}
    </section>
  );
}
