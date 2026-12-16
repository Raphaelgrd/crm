// Rôles et permissions par section (lus et écrits uniquement par le serveur ; collections réservées au serveur).
import { DEFAULT_ROLE_ID, SECTION_KEYS, defaultRole, sectionsFor, type Assignment, type Role } from "@/lib/sections";
import { isOwnerEmail } from "@/lib/owners";
import { store } from "./store";

export const ROLES_COL = "crmRoles";
export const ASSIGN_COL = "crmPermissions";

const clean = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((k): k is string => typeof k === "string" && SECTION_KEYS.includes(k)))] : []);

export async function listRoles(): Promise<Role[]> {
  const rows = (await (await store()).list(ROLES_COL)) as unknown as Role[];
  const roles = rows.map((r) => ({ id: r.id, name: String(r.name || r.id), sections: clean(r.sections) }));
  if (!roles.some((r) => r.id === DEFAULT_ROLE_ID)) roles.unshift(defaultRole());
  return roles.sort((a, b) => (a.id === DEFAULT_ROLE_ID ? -1 : b.id === DEFAULT_ROLE_ID ? 1 : a.name.localeCompare(b.name)));
}

export async function listAssignments(): Promise<Record<string, Assignment>> {
  const rows = (await (await store()).list(ASSIGN_COL)) as unknown as (Assignment & { id: string })[];
  return Object.fromEntries(rows.map((r) => [r.id, { roleId: r.roleId || DEFAULT_ROLE_ID, allow: clean(r.allow), deny: clean(r.deny) }]));
}

export async function mySections(uid: string): Promise<string[]> {
  const s = await store();
  const [roles, a] = await Promise.all([listRoles(), s.get(ASSIGN_COL, uid)]);
  return sectionsFor(roles, a ? { roleId: String(a.roleId || DEFAULT_ROLE_ID), allow: clean(a.allow), deny: clean(a.deny) } : null);
}

export async function saveRole(r: { id?: string; name: string; sections: unknown }): Promise<Role> {
  const name = String(r.name ?? "").trim().slice(0, 40);
  if (!name) throw new Error("Donne un nom au rôle.");
  const id = r.id && /^[a-z0-9_-]{2,40}$/.test(r.id) ? r.id : `r_${Date.now().toString(36)}`;
  const role: Role = { id, name, sections: clean(r.sections) };
  await (await store()).set(ROLES_COL, id, role as unknown as Record<string, unknown>);
  return role;
}

export async function deleteRole(id: string) {
  if (id === DEFAULT_ROLE_ID) throw new Error("Le rôle « Membre » ne se supprime pas.");
  const s = await store();
  await s.remove(ROLES_COL, id);
  // Les personnes qui avaient ce rôle repassent sur « Membre ».
  for (const [uid, a] of Object.entries(await listAssignments())) if (a.roleId === id) await s.set(ASSIGN_COL, uid, { ...a, roleId: DEFAULT_ROLE_ID });
}

export async function saveAssignment(uid: string, a: { roleId?: unknown; allow?: unknown; deny?: unknown }): Promise<Assignment> {
  const roles = await listRoles();
  const roleId = typeof a.roleId === "string" && roles.some((r) => r.id === a.roleId) ? a.roleId : DEFAULT_ROLE_ID;
  const allow = clean(a.allow);
  const deny = clean(a.deny).filter((k) => !allow.includes(k));
  const rec: Assignment = { roleId, allow, deny };
  await (await store()).set(ASSIGN_COL, uid, rec as unknown as Record<string, unknown>);
  return rec;
}

/**
 * Refuse une action serveur si la personne n'a aucune des sections qui y donnent droit (admins : toujours permis).
 * Renvoie la réponse 403 à retourner, ou null si c'est permis.
 */
export async function sectionGuard(user: { uid: string; isAdmin: boolean }, keys: string[]): Promise<Response | null> {
  if (user.isAdmin) return null;
  try {
    const mine = await mySections(user.uid);
    if (keys.some((k) => mine.includes(k))) return null;
  } catch {
    return null; // permissions illisibles : on ne bloque pas le travail en cours
  }
  return Response.json({ error: "Cette fonction ne fait pas partie de tes sections (demande à un admin)." }, { status: 403 });
}

/** Fonctions d'IA : réservées aux propriétaires du CRM (Gérard et Laurent). Renvoie la réponse 403, ou null si c'est permis. */
export function aiGuard(user: { email?: string | null }): Response | null {
  if (isOwnerEmail(user.email)) return null;
  return Response.json({ error: "Les fonctions d'IA sont réservées à Gérard et Laurent." }, { status: 403 });
}
