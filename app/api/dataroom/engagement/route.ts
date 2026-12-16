import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { listFolders, listShares, storageError } from "@/lib/server/dataroom";
import { listEvents } from "@/lib/server/dataroomEvents";
import type { Engagement } from "@/lib/dataroomHeat";
import { likelyAutomatic, timeSpent } from "@/lib/dataroomActivity";

export const runtime = "nodejs";

// Activité Data Room par invité (toutes les Data Rooms) : ouvertures, documents lus, temps, téléchargements, dernière visite.
// ?email=… pour une seule personne (fiche contact). Réservé aux admins, comme la Data Room.
export async function GET(req: NextRequest) {
  try {
    const user = await verifyCrmUser(req);
    if (!user) return unauthorized();
    if (!user.isAdmin) return Response.json({ error: "Réservé aux admins." }, { status: 403 });
    const only = (req.nextUrl.searchParams.get("email") ?? "").trim().toLowerCase();
    const [folders, shares] = await Promise.all([listFolders(), listShares()]);
    const now = Date.now();
    const people = new Map<string, Engagement>();
    const get = (email: string) => {
      const k = email.toLowerCase();
      if (!people.has(k)) people.set(k, { email: k, opens: 0, docs: 0, downloads: 0, seconds: 0, last: "", rooms: [] });
      return people.get(k)!;
    };
    for (const f of folders) {
      const fShares = shares.filter((s) => s.folderId === f.id && (!only || s.email.toLowerCase() === only));
      const events = (await listEvents(f.id)).filter((e) => !only || e.email.toLowerCase() === only);
      const emails = new Set([...fShares.map((s) => s.email.toLowerCase()), ...events.map((e) => e.email.toLowerCase())]);
      for (const email of emails) {
        const mine = events.filter((e) => e.email.toLowerCase() === email);
        const myShares = fShares.filter((s) => s.email.toLowerCase() === email);
        // Ouvertures d'avant le journal (9 décembre 2026) : comptées depuis le lien d'accès.
        const legacyOpens = myShares.reduce((n, s) => n + Math.max(0, (s.opens ?? 0) - mine.filter((e) => e.shareId === s.id && e.type === "open").length), 0);
        const legacyLast = myShares.map((s) => s.lastOpenedAt ?? "").sort().at(-1) ?? "";
        const views = mine.filter((e) => e.type === "view");
        const room = {
          folderId: f.id,
          folderName: f.name,
          active: myShares.some((s) => !s.revoked && Date.parse(s.expiresAt) > now),
          expiresAt: myShares.map((s) => s.expiresAt).sort().at(-1) ?? "",
          // Les vérifications automatiques des messageries (antivirus) ne comptent pas comme des visites.
          opens: mine.filter((e) => e.type === "open" && !likelyAutomatic(e, mine)).length + legacyOpens,
          docs: new Set(views.map((e) => e.fileId)).size,
          views: views.length,
          downloads: mine.filter((e) => e.type === "download" || e.type === "download_all").length,
          seconds: timeSpent(mine, mine),
          first: mine.length ? mine[mine.length - 1].at : "",
          last: [mine[0]?.at ?? "", legacyLast].sort().at(-1) ?? "",
        };
        const p = get(email);
        p.rooms.push(room);
        p.opens += room.opens;
        p.docs += room.docs;
        p.downloads += room.downloads;
        p.seconds += room.seconds;
        if (room.last > p.last) p.last = room.last;
      }
    }
    return Response.json({ people: Object.fromEntries(people) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return storageError(e);
  }
}
