import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { sectionGuard } from "@/lib/server/permissions";
import { folderAccess, getMeta, storageError } from "@/lib/server/dataroom";
import { directFileUrl } from "@/lib/server/remoteFiles";

// Lien de téléchargement (?d=attachment) ou de lecture (?d=inline) d'un gros fichier envoyé directement à o2switch,
// valable 1 h, pour un membre qui a accès au dossier. Le navigateur télécharge sans passer par le CRM.
export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const noDr = await sectionGuard(user, ["/data-room"]);
  if (noDr) return noDr;
  try {
    const meta = await getMeta((await params).id);
    if (!meta || !(await folderAccess(user))(meta.folder))
      return Response.json({ error: "Fichier introuvable." }, { status: 404 });
    if (!meta.chunkSize)
      return Response.json(
        { error: "Ce fichier se télécharge par le CRM." },
        { status: 409 },
      );
    return Response.json(
      {
        url: directFileUrl(
          meta,
          req.nextUrl.searchParams.get("d") === "inline"
            ? "inline"
            : "attachment",
        ),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return storageError(e);
  }
}
