import { NextRequest } from "next/server";
import { storageError } from "@/lib/server/dataroom";
import { checkShareToken, isPartialShare, recordOpen, sharedFiles } from "@/lib/server/shares";
import { clientInfo, recordEvent } from "@/lib/server/dataroomEvents";

export const runtime = "nodejs";

// Accès invité : aucun compte CRM, le lien signé fait office d'identifiant.
// L'invité ne voit que la Data Room partagée, jusqu'à l'expiration.

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const access = await checkShareToken((await params).token);
    if ("error" in access) return Response.json({ error: access.error }, { status: access.status });
    const { share, folder } = access;
    // ?refresh=1 : la page de l'invité relit la liste (droits modifiés en direct) ; ce n'est pas une nouvelle ouverture.
    let visitId: string | null = null;
    if (req.nextUrl.searchParams.get("refresh") !== "1") {
      await recordOpen(share);
      // Journal : chaque ouverture de l'espace invité, avec l'appareil utilisé ; la page envoie ensuite la durée de la visite.
      visitId = (await recordEvent({ shareId: share.id, folderId: folder.id, email: share.email, type: "open", seconds: 0, ...clientInfo(req) }))?.id ?? null;
    }
    const files = (await sharedFiles(folder, share)).map((f) => ({
      id: f.id,
      name: f.name,
      mime: f.mime,
      size: f.size,
      chunks: f.chunks,
      // Gros fichier envoyé directement à o2switch : téléchargé par un lien signé.
      direct: !!f.chunkSize,
      // Chemin relatif à la Data Room ("" = racine).
      path: f.folder === folder.name ? "" : f.folder.slice(folder.name.length + 1),
      createdAt: f.createdAt,
    }));
    return Response.json(
      { folder: folder.name, email: share.email, expiresAt: share.expiresAt, partial: isPartialShare(share), files, visitId },
      { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } },
    );
  } catch (e) {
    return storageError(e);
  }
}
