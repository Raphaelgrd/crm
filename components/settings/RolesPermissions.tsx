"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { KeyRound, Plus, Trash2 } from "lucide-react";
import { authFetch, useCrmUser, useTeamMembers } from "@/lib/rapport";
import { askConfirm, notify } from "@/lib/ui/dialogs";
import { refreshPermissions } from "@/lib/ui/usePermissions";
import { DEFAULT_ROLE_ID, SECTIONS, sectionsFor, type Assignment, type Role } from "@/lib/sections";
import { friendlyError } from "@/lib/friendlyError";

// Paramètres → Rôles et permissions : les admins choisissent quelles sections chaque rôle ouvre,
// créent des rôles, attribuent un rôle à chaque personne et ajoutent des exceptions (ouvrir ou fermer une section pour elle seule).

const GROUPS = [...new Set(SECTIONS.map((s) => s.group))];
const card = "border-border bg-card rounded-2xl border p-5 shadow-(--shadow-card)";

export function RolesPermissions() {
  const { isAdmin } = useCrmUser();
  const { members } = useTeamMembers();
  const [roles, setRoles] = useState<Role[]>([]);
  const [assign, setAssign] = useState<Record<string, Assignment>>({});
  const [error, setError] = useState("");
  const [newRole, setNewRole] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(async () => {
    const r = await authFetch("/api/permissions?gestion=1", { cache: "no-store" });
    const j = (await r.json().catch(() => ({}))) as { roles?: Role[]; assignments?: Record<string, Assignment>; error?: string };
    if (!r.ok) return setError(friendlyError(j.error ?? `Erreur ${r.status}`, "Rôles indisponibles"));
    setRoles(j.roles ?? []);
    setAssign(j.assignments ?? {});
    setError("");
  }, []);

  useEffect(() => {
    if (isAdmin) void load().catch(() => setError("Permissions indisponibles."));
  }, [isAdmin, load]);

  const put = async (body: unknown) => {
    const r = await authFetch("/api/permissions", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    if (!r.ok) {
      notify(j.error ?? "Enregistrement impossible.", "error");
      return false;
    }
    refreshPermissions();
    return true;
  };

  const toggleRole = async (role: Role, key: string) => {
    const sections = role.sections.includes(key) ? role.sections.filter((k) => k !== key) : [...role.sections, key];
    setRoles((rs) => rs.map((r) => (r.id === role.id ? { ...r, sections } : r)));
    if (!(await put({ role: { ...role, sections } }))) await load();
  };

  const createRole = async () => {
    const name = (newRole ?? "").trim();
    if (!name) return;
    const base = roles.find((r) => r.id === DEFAULT_ROLE_ID);
    if (await put({ role: { name, sections: base?.sections ?? [] } })) {
      setNewRole(null);
      notify(`Rôle « ${name} » créé : coche ses sections.`, "success");
      await load();
    }
  };

  const renameRole = async (role: Role, raw: string) => {
    setRenaming(null);
    const name = raw.trim();
    if (!name || name === role.name) return;
    setRoles((rs) => rs.map((r) => (r.id === role.id ? { ...r, name } : r)));
    if (!(await put({ role: { ...role, name } }))) await load();
  };

  const removeRole = async (role: Role) => {
    if (!(await askConfirm(`Les personnes qui ont le rôle « ${role.name} » repasseront sur « Membre ».`, { title: "Supprimer ce rôle ?", confirmLabel: "Supprimer", danger: true }))) return;
    if (await put({ supprimerRole: role.id })) await load();
  };

  const setPerson = async (uid: string, a: Assignment) => {
    setAssign((m) => ({ ...m, [uid]: a }));
    if (!(await put({ uid, attribution: a }))) await load();
  };

  const people = useMemo(() => members.filter((m) => !m.isBot && !m.isAdmin && m.member !== false), [members]);

  if (!isAdmin) return null;

  return (
    <section id="roles" className={`${card} scroll-mt-20`}>
      <h2 className="text-foreground flex items-center gap-2 text-base font-bold">
        <KeyRound className="h-4 w-4 text-gray-400" aria-hidden="true" /> Rôles et permissions
      </h2>
      <p className="text-muted-foreground mt-1 mb-4 max-w-3xl text-xs">
        Chaque personne a un rôle, qui ouvre des sections du CRM. Tu peux créer des rôles (Commercial, Stagiaire…) et, pour une personne, ouvrir ou fermer une section en
        plus de son rôle. Les admins voient tout. Le tableau de bord et les paramètres restent toujours ouverts ; Équipe et Corbeille restent réservées aux admins ; les fonctions d&apos;IA (Assistant, Siège IA, Prospects du matin, scan de cartes, Historique IA) sont réservées à Gérard et Laurent. Les données suivent : une section fermée ferme aussi ses données dans la base (stock, modèles…), sauf celles dont une autre section ouverte a besoin (les contacts restent lisibles pour l&apos;agenda ou les pipelines, par exemple).
      </p>
      {error && <p className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {/* Rôles × sections */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="border-border border-b">
              <th className="text-muted-foreground py-2 pr-3 text-left text-xs font-semibold">Section</th>
              {roles.map((r) => (
                <th key={r.id} className="px-2 py-2 text-center align-bottom">
                  <div className="flex items-center justify-center gap-1">
                    {renaming?.id === r.id ? (
                      <input
                        autoFocus
                        aria-label="Nom du rôle"
                        value={renaming.name}
                        onChange={(e) => setRenaming({ id: r.id, name: e.target.value })}
                        onBlur={() => void renameRole(r, renaming.name)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void renameRole(r, renaming.name);
                          if (e.key === "Escape") setRenaming(null);
                        }}
                        className="border-border bg-background w-24 rounded-md border px-1.5 py-0.5 text-xs"
                      />
                    ) : (
                      <button type="button" onClick={() => setRenaming({ id: r.id, name: r.name })} title="Renommer" className="text-foreground hover:text-primary text-xs font-bold">
                        {r.name}
                      </button>
                    )}
                    {r.id !== DEFAULT_ROLE_ID && (
                      <button type="button" onClick={() => void removeRole(r)} title={`Supprimer le rôle ${r.name}`} aria-label={`Supprimer le rôle ${r.name}`} className="text-muted-foreground hover:text-red-600">
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  <span className="text-muted-foreground text-[10px] font-normal">{people.filter((p) => (assign[p.uid]?.roleId || DEFAULT_ROLE_ID) === r.id).length} pers.</span>
                </th>
              ))}
              <th className="px-2 py-2 text-left">
                {newRole === null ? (
                  <button type="button" onClick={() => setNewRole("")} className="text-primary inline-flex items-center gap-1 text-xs font-semibold whitespace-nowrap">
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Nouveau rôle
                  </button>
                ) : (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void createRole();
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      autoFocus
                      value={newRole}
                      onChange={(e) => setNewRole(e.target.value)}
                      onKeyDown={(e) => e.key === "Escape" && setNewRole(null)}
                      placeholder="Nom du rôle"
                      className="border-border bg-background w-28 rounded-md border px-2 py-1 text-xs"
                    />
                    <button type="submit" className="bg-primary text-primary-foreground rounded-md px-2 py-1 text-xs font-semibold">
                      Créer
                    </button>
                  </form>
                )}
              </th>
            </tr>
          </thead>
          <tbody>
            {GROUPS.map((g) => (
              <Fragment key={g}>
                <tr>
                  <td colSpan={roles.length + 2} className="text-muted-foreground pt-3 pb-1 text-[10px] font-semibold tracking-widest uppercase">
                    {g}
                  </td>
                </tr>
                {SECTIONS.filter((s) => s.group === g).map((s) => (
                  <tr key={s.key} className="border-border/60 border-b last:border-0">
                    <td className="text-foreground py-1.5 pr-3">{s.label}</td>
                    {roles.map((r) => (
                      <td key={r.id} className="px-2 py-1.5 text-center">
                        <input
                          type="checkbox"
                          aria-label={`${s.label} pour le rôle ${r.name}`}
                          checked={r.sections.includes(s.key)}
                          onChange={() => void toggleRole(r, s.key)}
                          className="h-4 w-4 cursor-pointer accent-[var(--color-primary,#2563eb)]"
                        />
                      </td>
                    ))}
                    <td />
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>

      {/* Personnes */}
      <h3 className="text-foreground mt-6 mb-2 text-sm font-bold">Rôle de chaque personne</h3>
      {people.length === 0 ? (
        <p className="text-muted-foreground text-sm">Aucun membre non admin pour l&apos;instant.</p>
      ) : (
        <ul className="divide-border border-border divide-y rounded-xl border">
          {people.map((m) => {
            const a = assign[m.uid] ?? { roleId: DEFAULT_ROLE_ID, allow: [], deny: [] };
            const opened = sectionsFor(roles, a);
            const exceptions = a.allow.length + a.deny.length;
            return (
              <li key={m.uid} className="px-3 py-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-foreground truncate text-sm font-semibold">{m.name}</p>
                    <p className="text-muted-foreground truncate text-xs">
                      {m.email} · {opened.length} section{opened.length > 1 ? "s" : ""} ouverte{opened.length > 1 ? "s" : ""}
                    </p>
                  </div>
                  <select
                    aria-label={`Rôle de ${m.name}`}
                    value={roles.some((r) => r.id === a.roleId) ? a.roleId : DEFAULT_ROLE_ID}
                    onChange={(e) => void setPerson(m.uid, { ...a, roleId: e.target.value })}
                    className="border-border bg-background rounded-lg border px-2 py-1.5 text-sm"
                  >
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setOpen(open === m.uid ? null : m.uid)}
                    className="border-border hover:bg-muted rounded-lg border px-2.5 py-1.5 text-xs font-semibold"
                  >
                    Exceptions{exceptions ? ` (${exceptions})` : ""}
                  </button>
                </div>
                {open === m.uid && (
                  <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {SECTIONS.map((s) => {
                      const v = a.allow.includes(s.key) ? "allow" : a.deny.includes(s.key) ? "deny" : "role";
                      const fromRole = sectionsFor(roles, { ...a, allow: [], deny: [] }).includes(s.key);
                      return (
                        <label key={s.key} className="bg-muted/40 flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs">
                          <span className={opened.includes(s.key) ? "text-foreground" : "text-muted-foreground line-through"}>{s.label}</span>
                          <select
                            aria-label={`${s.label} pour ${m.name}`}
                            value={v}
                            onChange={(e) => {
                              const allow = a.allow.filter((k) => k !== s.key);
                              const deny = a.deny.filter((k) => k !== s.key);
                              if (e.target.value === "allow") allow.push(s.key);
                              if (e.target.value === "deny") deny.push(s.key);
                              void setPerson(m.uid, { ...a, allow, deny });
                            }}
                            className={`border-border rounded-md border px-1.5 py-0.5 text-xs ${v === "allow" ? "bg-emerald-50 text-emerald-800" : v === "deny" ? "bg-red-50 text-red-700" : "bg-background"}`}
                          >
                            <option value="role">Selon le rôle ({fromRole ? "ouverte" : "fermée"})</option>
                            <option value="allow">Toujours ouverte</option>
                            <option value="deny">Toujours fermée</option>
                          </select>
                        </label>
                      );
                    })}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
