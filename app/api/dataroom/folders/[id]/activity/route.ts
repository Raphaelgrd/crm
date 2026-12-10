import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { listFolders, listShares, storageError } from "@/lib/server/dataroom";
import { listEvents, type DataRoomEvent } from "@/lib/server/dataroomEvents";

export const runtime = "nodejs";

// Journal d'activité d'une Data Room (admins) : ce que chaque invité a ouvert, consulté et téléchargé.
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await verifyCrmUser(req);
    if (!user) return unauthorized();
    if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
    const id = (await params).id;
    if (!(await listFolders()).some((f) => f.id === id)) return Response.json({ error: "Data Room introuvable." }, { status: 404 });
    const [events, allShares] = await Promise.all([listEvents(id), listShares()]);
    const shares = allShares.filter((s) => s.folderId === id);
    // Ouvertures d'avant le journal (mis en place le 9 décembre 2026) : chaque lien ne gardait que le nombre
    // d'ouvertures, la première et la dernière. On les rend visibles ; ce qu'il a consulté alors n'a pas été noté.
    const legacy: (DataRoomEvent & { legacy: true })[] = [];
    const undated: Record<string, number> = {};
    for (const s of shares) {
      const mine = events.filter((e) => e.shareId === s.id && e.type === "open");
      const before = Math.max(0, (s.opens ?? 0) - mine.length);
      if (!before) continue;
      const firstLogged = mine.length ? mine.reduce((m, e) => (e.at < m ? e.at : m), mine[0].at) : "9999";
      const dates = [...new Set([s.activatedAt, s.lastOpenedAt].filter((d): d is string => !!d && d < firstLogged))].sort().slice(0, before);
      dates.forEach((at, i) => legacy.push({ id: `legacy-${s.id}-${i}`, shareId: s.id, folderId: id, email: s.email, type: "open", at, legacy: true }));
      if (before > dates.length) undated[s.id] = before - dates.length;
    }
    const all = [...events, ...legacy].sort((a, b) => b.at.localeCompare(a.at));
    return Response.json(
      {
        events: all.slice(0, 5000),
        shares: shares.map((s) => ({ id: s.id, email: s.email, createdAt: s.createdAt, expiresAt: s.expiresAt, revoked: !!s.revoked, undatedOpens: undated[s.id] ?? 0 })),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return storageError(e);
  }
}
