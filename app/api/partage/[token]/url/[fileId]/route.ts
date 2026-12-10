import { NextRequest } from "next/server";
import { getMeta, storageError } from "@/lib/server/dataroom";
import { directFileUrl } from "@/lib/server/remoteFiles";
import { checkShareToken, inShareScope } from "@/lib/server/shares";

// Invité : lien de téléchargement / lecture d'un gros fichier de son partage (envoyé directement à o2switch), valable 1 h.
export const runtime = "nodejs";

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string; fileId: string }> }) {
  try {
    const { token, fileId } = await params;
    const access = await checkShareToken(token);
    if ("error" in access) return Response.json({ error: access.error }, { status: access.status });
    const meta = await getMeta(fileId);
    if (!meta || !inShareScope(access.share, access.folder, meta)) return Response.json({ error: "Fichier introuvable." }, { status: 404 });
    if (!meta.chunkSize) return Response.json({ error: "Ce fichier se télécharge par morceaux." }, { status: 409 });
    return Response.json(
      { url: directFileUrl(meta, req.nextUrl.searchParams.get("d") === "inline" ? "inline" : "attachment") },
      { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } },
    );
  } catch (e) {
    return storageError(e);
  }
}
