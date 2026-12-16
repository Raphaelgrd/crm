import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { isOwnerEmail } from "@/lib/owners";
import { listFolders, storageError } from "@/lib/server/dataroom";
import { listQuestions } from "@/lib/server/dataroomQa";

export const runtime = "nodejs";

// Questions posées par les invités d'une Data Room, avec le brouillon de l'IA (admins, comme le journal).
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await verifyCrmUser(req);
    if (!user) return unauthorized();
    if (!user.isAdmin)
      return Response.json({ error: "Réservé aux admins." }, { status: 403 });
    const id = (await params).id;
    if (!(await listFolders()).some((f) => f.id === id))
      return Response.json(
        { error: "Data Room introuvable." },
        { status: 404 },
      );
    return Response.json(
      {
        // Brouillons de l'IA : visibles seulement par Gérard et Laurent.
        questions: (await listQuestions(id)).map((q) =>
          isOwnerEmail(user.email)
            ? q
            : { ...q, draft: undefined, draftSources: undefined, draftError: undefined, draftAt: undefined },
        ),
        aiAllowed: isOwnerEmail(user.email),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return storageError(e);
  }
}
