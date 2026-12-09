import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { getShare, listFolders, storageError, updateShare } from "@/lib/server/dataroom";
import { SHARE_DURATIONS, ShareScopeError, validateScope } from "@/lib/server/shares";

export const runtime = "nodejs";

/**
 * Modifie un accès invité :
 * - { days } : nouvelle durée à partir d'aujourd'hui (rétablit aussi un accès expiré ou retiré) ;
 * - { scope: { paths, fileIds } } : ce que l'invité peut voir, appliqué tout de suite (listes vides = toute la Data Room).
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ shareId: string }> }) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return Response.json({ error: "Seul un admin peut modifier un accès." }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { days?: unknown; scope?: { paths?: unknown; fileIds?: unknown } };
  try {
    const share = await getShare((await params).shareId);
    if (!share) return Response.json({ error: "Partage introuvable." }, { status: 404 });

    if (b.scope && typeof b.scope === "object") {
      const folder = (await listFolders()).find((f) => f.id === share.folderId);
      if (!folder) return Response.json({ error: "Data Room introuvable." }, { status: 404 });
      const scope = await validateScope(folder, b.scope.paths, b.scope.fileIds);
      const paths = scope.paths ?? [];
      const fileIds = scope.fileIds ?? [];
      await updateShare(share.id, { paths, fileIds });
      return Response.json({ ok: true, paths, fileIds });
    }

    const days = Number(b.days);
    if (!SHARE_DURATIONS.includes(days)) return Response.json({ error: "Durée invalide." }, { status: 400 });
    const expiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
    await updateShare(share.id, { expiresAt, revoked: false });
    return Response.json({ ok: true, expiresAt });
  } catch (e) {
    if (e instanceof ShareScopeError) return Response.json({ error: e.message }, { status: 400 });
    return storageError(e);
  }
}

/** Retire l'accès d'un invité immédiatement. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ shareId: string }> }) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return Response.json({ error: "Seul un admin peut retirer un accès." }, { status: 403 });
  try {
    const share = await getShare((await params).shareId);
    if (!share) return Response.json({ error: "Partage introuvable." }, { status: 404 });
    await updateShare(share.id, { revoked: true });
    return Response.json({ ok: true });
  } catch (e) {
    return storageError(e);
  }
}
