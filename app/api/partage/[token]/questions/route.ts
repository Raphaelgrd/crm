import { NextRequest, after } from "next/server";
import { storageError } from "@/lib/server/dataroom";
import { checkShareToken, sharedFiles } from "@/lib/server/shares";
import {
  QaInputError,
  askQuestion,
  draftAndSave,
  guestView,
  listQuestions,
  notifyTeam,
} from "@/lib/server/dataroomQa";

export const runtime = "nodejs";
// La préparation du brouillon par l'IA continue après la réponse à l'invité (lecture des documents).
export const maxDuration = 300;

// Questions de l'invité : il voit les siennes (et leurs réponses) et les réponses rendues visibles à tous.
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const access = await checkShareToken((await params).token);
    if ("error" in access)
      return Response.json({ error: access.error }, { status: access.status });
    const { share, folder } = access;
    const [all, files] = await Promise.all([
      listQuestions(folder.id),
      sharedFiles(folder, share),
    ]);
    return Response.json(
      guestView(all, share, new Set(files.map((f) => f.id))),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return storageError(e);
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const access = await checkShareToken((await params).token);
    if ("error" in access)
      return Response.json({ error: access.error }, { status: access.status });
    const { share, folder } = access;
    const body = (await req.json().catch(() => ({}))) as {
      text?: string;
      fileId?: string;
    };
    const q = await askQuestion(share, folder, body.text, body.fileId);
    after(async () => {
      await notifyTeam(q, folder);
      await draftAndSave(q, folder, share).catch((e) =>
        console.warn("[qa] brouillon :", e instanceof Error ? e.message : e),
      );
    });
    return Response.json({ ok: true, id: q.id });
  } catch (e) {
    if (e instanceof QaInputError)
      return Response.json({ error: e.message }, { status: 400 });
    return storageError(e);
  }
}
