import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { sectionGuard } from "@/lib/server/permissions";
import { store } from "@/lib/server/store";
import {
  folderAccess,
  getMeta,
  maxUploadSize,
  saveMeta,
  storageError,
  type FileMeta,
} from "@/lib/server/dataroom";
import {
  directInfo,
  directPutUrl,
  remoteDelete,
  remoteStat,
} from "@/lib/server/remoteFiles";

// Envoi direct d'un gros fichier : le navigateur envoie les morceaux à o2switch avec des liens signés,
// le CRM ne fait que donner les liens et vérifier à la fin. Jusqu'à 20 Go par fichier.
// POST { action: "start", name, size, mime, folder }  → { id, chunkSize, chunks }
// POST { action: "urls", id, from, count }             → { urls }  (liens valables 1 h, 200 au plus par demande)
// POST { action: "finish", id }                        → { file }  (seulement si tout est arrivé)
// POST { action: "cancel", id }                        → envoi abandonné, morceaux effacés
export const runtime = "nodejs";

const UPLOADS = "dataroom_uploads";
const DAY = 86_400_000;

interface UploadRecord {
  id: string;
  by: string;
  name: string;
  mime: string;
  size: number;
  folder: string;
  createdAt: string;
  chunkSize: number;
  chunks: number;
}

const str = (v: unknown, max: number) =>
  typeof v === "string" ? v.trim().slice(0, max) : "";
const newId = () =>
  `f_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const noDr = await sectionGuard(user, ["/data-room"]);
  if (noDr) return noDr;
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<
    string,
    unknown
  >;
  const s = await store();
  try {
    if (b.action === "start") {
      const { max, direct } = await maxUploadSize();
      if (!direct)
        return Response.json(
          {
            error:
              "Envoi direct indisponible (script o2switch à mettre à jour).",
            direct: false,
          },
          { status: 409 },
        );
      const name = str(b.name, 255);
      const folder = str(b.folder, 500);
      const size = Number(b.size);
      if (!name)
        return Response.json(
          { error: "Nom de fichier manquant." },
          { status: 400 },
        );
      if (!Number.isInteger(size) || size < 0 || size > max)
        return Response.json(
          {
            error: `Fichier trop lourd (${Math.round(max / 1024 ** 3)} Go max).`,
          },
          { status: 413 },
        );
      if (!(await folderAccess(user))(folder))
        return Response.json(
          { error: "Dossier non autorisé." },
          { status: 403 },
        );
      // Ménage : envois commencés il y a plus de 2 jours et jamais terminés.
      const old = ((await s.list(UPLOADS)) as unknown as UploadRecord[]).filter(
        (u) => Date.now() - Date.parse(u.createdAt) > 2 * DAY,
      );
      for (const u of old.slice(0, 5)) {
        await remoteDelete(u.id).catch(() => null);
        await s.remove(UPLOADS, u.id);
      }
      const { chunkSize } = await directInfo();
      const rec: UploadRecord = {
        id: newId(),
        by: user.email ?? "",
        name,
        mime: str(b.mime, 120) || "application/octet-stream",
        size,
        folder,
        createdAt: new Date().toISOString(),
        chunkSize,
        chunks: Math.max(1, Math.ceil(size / chunkSize)),
      };
      await s.set(UPLOADS, rec.id, rec as unknown as Record<string, unknown>);
      return Response.json({
        id: rec.id,
        chunkSize: rec.chunkSize,
        chunks: rec.chunks,
      });
    }

    const id = str(b.id, 80);
    const rec = id
      ? ((await s.get(UPLOADS, id)) as unknown as UploadRecord | null)
      : null;
    // Seule la personne qui a commencé l'envoi peut le poursuivre ou le terminer.
    if (!rec || rec.by !== (user.email ?? ""))
      return Response.json(
        { error: "Envoi introuvable : recommence." },
        { status: 404 },
      );

    if (b.action === "urls") {
      const from = Math.max(0, Math.floor(Number(b.from) || 0));
      const count = Math.min(
        200,
        Math.max(1, Math.floor(Number(b.count) || 1)),
      );
      const urls: string[] = [];
      for (let i = from; i < Math.min(rec.chunks, from + count); i++)
        urls.push(directPutUrl(rec.id, i));
      return Response.json({ urls });
    }

    if (b.action === "finish") {
      if (await getMeta(rec.id))
        return Response.json(
          { error: "Fichier déjà enregistré." },
          { status: 409 },
        );
      // Tout doit être arrivé : le bon nombre de morceaux et exactement la taille du fichier.
      const st = await remoteStat(rec.id);
      const expected = Math.max(rec.size, 1);
      if (st.count !== rec.chunks || st.bytes !== expected) {
        return Response.json(
          {
            error: `Envoi incomplet (${st.count}/${rec.chunks} morceaux reçus) : réessaie.`,
          },
          { status: 409 },
        );
      }
      const meta: FileMeta = {
        id: rec.id,
        name: rec.name,
        mime: rec.mime,
        size: rec.size,
        folder: rec.folder,
        createdAt: new Date().toISOString(),
        chunks: rec.chunks,
        uploadedBy: rec.by,
        storage: "o2switch",
        chunkSize: rec.chunkSize,
      };
      await saveMeta(meta);
      await s.remove(UPLOADS, rec.id);
      return Response.json({ file: meta });
    }
    if (b.action === "cancel") {
      await remoteDelete(rec.id).catch(() => null);
      await s.remove(UPLOADS, rec.id);
      return Response.json({ ok: true });
    }
    return Response.json({ error: "Action inconnue." }, { status: 400 });
  } catch (e) {
    return storageError(e);
  }
}
