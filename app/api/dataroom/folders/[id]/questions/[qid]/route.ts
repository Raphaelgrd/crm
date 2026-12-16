import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { listFolders, storageError } from "@/lib/server/dataroom";
import {
  getQuestion,
  mailAnswer,
  updateQuestion,
} from "@/lib/server/dataroomQa";

export const runtime = "nodejs";

// Réponse d'un admin : envoyer (l'invité la voit dans son espace et la reçoit par email), classer, rouvrir,
// rendre visible à tous les invités de la Data Room.
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; qid: string }> },
) {
  try {
    const user = await verifyCrmUser(req);
    if (!user) return unauthorized();
    if (!user.isAdmin)
      return Response.json({ error: "Réservé aux admins." }, { status: 403 });
    const { id, qid } = await params;
    const folder = (await listFolders()).find((f) => f.id === id);
    const q = await getQuestion(qid);
    if (!folder || !q || q.folderId !== id)
      return Response.json({ error: "Question introuvable." }, { status: 404 });
    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      answer?: string;
      shared?: boolean;
      notify?: boolean;
    };
    const shared = body.shared === undefined ? undefined : !!body.shared;
    if (body.action === "answer") {
      const answer = String(body.answer ?? "").trim();
      if (answer.length < 2)
        return Response.json(
          { error: "La réponse est vide." },
          { status: 400 },
        );
      if (answer.length > 8000)
        return Response.json(
          { error: "Réponse trop longue (8 000 caractères au plus)." },
          { status: 400 },
        );
      if (/\[À compléter/i.test(answer))
        return Response.json(
          {
            error:
              "La réponse contient encore « [À compléter…] » : complétez-la ou retirez ce passage.",
          },
          { status: 400 },
        );
      const mailed =
        body.notify === false ? false : await mailAnswer(q, answer, folder);
      await updateQuestion(qid, {
        status: "answered",
        answer,
        answeredAt: new Date().toISOString(),
        answeredBy: user.email ?? "",
        shared: shared ?? false,
        mailed,
      });
      return Response.json({ ok: true, mailed });
    }
    if (body.action === "archive") {
      await updateQuestion(qid, {
        status: "archived",
        answeredAt: new Date().toISOString(),
        answeredBy: user.email ?? "",
      });
      return Response.json({ ok: true });
    }
    if (body.action === "reopen") {
      await updateQuestion(qid, { status: "pending" });
      return Response.json({ ok: true });
    }
    if (body.action === "share" && shared !== undefined) {
      await updateQuestion(qid, { shared });
      return Response.json({ ok: true });
    }
    return Response.json({ error: "Action inconnue." }, { status: 400 });
  } catch (e) {
    return storageError(e);
  }
}
