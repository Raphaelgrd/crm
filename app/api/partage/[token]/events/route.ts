import { NextRequest } from "next/server";
import { storageError } from "@/lib/server/dataroom";
import { checkShareToken, sharedFiles } from "@/lib/server/shares";
import { clientInfo, recordEvent, recordSeconds } from "@/lib/server/dataroomEvents";

export const runtime = "nodejs";

// Journal de l'invité : document ouvert, temps passé, téléchargement. Le lien fait office d'identifiant :
// seuls les documents compris dans le partage peuvent être notés.

type Body = { type?: string; fileId?: string; eventId?: string; seconds?: number; count?: number };

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const access = await checkShareToken((await params).token);
    if ("error" in access) return Response.json({ error: access.error }, { status: access.status });
    const { share, folder } = access;
    // sendBeacon envoie du texte brut : on lit le corps tel quel.
    const body = (JSON.parse((await req.text().catch(() => "")) || "{}") ?? {}) as Body;

    if (body.type === "time") {
      const ok = await recordSeconds(share.id, String(body.eventId ?? ""), Number(body.seconds));
      return Response.json({ ok }, { status: ok ? 200 : 400 });
    }

    const base = { shareId: share.id, folderId: folder.id, email: share.email, ...clientInfo(req) };
    if (body.type === "download_all") {
      const files = await sharedFiles(folder, share);
      const names = files.map((f) => (f.folder === folder.name ? f.name : `${f.folder.slice(folder.name.length + 1)}/${f.name}`)).sort((a, b) => a.localeCompare(b, "fr"));
      const ev = await recordEvent({ ...base, type: "download_all", count: files.length, files: names.slice(0, 500) });
      return Response.json({ ok: true, eventId: ev?.id ?? null });
    }
    if (body.type === "view" || body.type === "download") {
      const file = (await sharedFiles(folder, share)).find((f) => f.id === body.fileId);
      if (!file) return Response.json({ error: "Document introuvable." }, { status: 404 });
      const ev = await recordEvent({
        ...base,
        type: body.type,
        fileId: file.id,
        fileName: file.name,
        path: file.folder === folder.name ? "" : file.folder.slice(folder.name.length + 1),
      });
      return Response.json({ ok: true, eventId: ev?.id ?? null });
    }
    return Response.json({ error: "Événement inconnu." }, { status: 400 });
  } catch (e) {
    if (e instanceof SyntaxError) return Response.json({ error: "Requête illisible." }, { status: 400 });
    return storageError(e);
  }
}
