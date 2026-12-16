import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { aiGuard } from "@/lib/server/permissions";
import { getShare, listFolders, storageError } from "@/lib/server/dataroom";
import { LlmError } from "@/lib/server/llm";
import { draftAndSave, getQuestion } from "@/lib/server/dataroomQa";

export const runtime = "nodejs";
export const maxDuration = 300;

// (Re)prépare le brouillon de réponse avec l'IA, à partir des documents que l'invité peut voir.
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; qid: string }> },
) {
  try {
    const user = await verifyCrmUser(req);
    if (!user) return unauthorized();
    const noAi = aiGuard(user);
    if (noAi) return noAi;
    if (!user.isAdmin)
      return Response.json({ error: "Réservé aux admins." }, { status: 403 });
    const { id, qid } = await params;
    const folder = (await listFolders()).find((f) => f.id === id);
    const q = await getQuestion(qid);
    if (!folder || !q || q.folderId !== id)
      return Response.json({ error: "Question introuvable." }, { status: 404 });
    const share = await getShare(q.shareId);
    // Sans le partage, on ne sait plus ce que l'invité a le droit de voir : pas de brouillon (aucun risque de fuite).
    if (!share)
      return Response.json(
        { error: "L'accès de cet invité a été supprimé : répondez sans l'IA." },
        { status: 409 },
      );
    const r = await draftAndSave(q, folder, share);
    return Response.json(r);
  } catch (e) {
    if (e instanceof LlmError)
      return Response.json({ error: e.message }, { status: 503 });
    return storageError(e);
  }
}
