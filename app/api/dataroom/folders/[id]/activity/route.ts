import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { listFolders, listShares, storageError } from "@/lib/server/dataroom";
import { listEvents } from "@/lib/server/dataroomEvents";

export const runtime = "nodejs";

// Journal d'activité d'une Data Room (admins) : ce que chaque invité a ouvert, consulté et téléchargé.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await verifyCrmUser(req);
    if (!user) return unauthorized();
    if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
    const id = (await params).id;
    if (!(await listFolders()).some((f) => f.id === id)) return Response.json({ error: "Data Room introuvable." }, { status: 404 });
    const [events, shares] = await Promise.all([listEvents(id), listShares()]);
    return Response.json(
      {
        events: events.slice(0, 5000),
        shares: shares
          .filter((s) => s.folderId === id)
          .map((s) => ({ id: s.id, email: s.email, createdAt: s.createdAt, expiresAt: s.expiresAt, revoked: !!s.revoked })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return storageError(e);
  }
}
