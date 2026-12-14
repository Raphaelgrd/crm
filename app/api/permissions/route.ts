import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { isOwnerEmail } from "@/lib/owners";
import { SECTION_KEYS } from "@/lib/sections";
import { deleteRole, listAssignments, listRoles, mySections, saveAssignment, saveRole } from "@/lib/server/permissions";

// Rôles et permissions par section.
// GET : sections ouvertes pour la personne connectée ; GET ?gestion=1 (admins) : rôles et attributions.
// PUT (admins) : { role } crée ou modifie un rôle, { supprimerRole } le supprime, { uid, attribution } règle une personne.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const isOwner = isOwnerEmail(user.email);
  const headers = { "Cache-Control": "no-store" };
  try {
    if (req.nextUrl.searchParams.get("gestion")) {
      if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
      const [roles, assignments] = await Promise.all([listRoles(), listAssignments()]);
      return Response.json({ roles, assignments }, { headers });
    }
    const sections = user.isAdmin ? SECTION_KEYS : await mySections(user.uid);
    return Response.json({ isAdmin: user.isAdmin, isOwner, sections }, { headers });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Permissions indisponibles." }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { role?: { id?: string; name: string; sections: unknown }; supprimerRole?: string; uid?: string; attribution?: Record<string, unknown> };
  try {
    if (b.role) return Response.json({ role: await saveRole(b.role) });
    if (b.supprimerRole) {
      await deleteRole(b.supprimerRole);
      return Response.json({ ok: true });
    }
    if (b.uid && /^[A-Za-z0-9]{6,128}$/.test(b.uid) && b.attribution) return Response.json({ attribution: await saveAssignment(b.uid, b.attribution) });
    return Response.json({ error: "Demande incomplète." }, { status: 400 });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Enregistrement impossible." }, { status: 400 });
  }
}
