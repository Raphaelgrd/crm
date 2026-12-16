import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { listFolders, listShares, storageError } from "@/lib/server/dataroom";
import { listEvents } from "@/lib/server/dataroomEvents";
import { listQuestions } from "@/lib/server/dataroomQa";

export const runtime = "nodejs";

// Notifications calculées par le serveur (la cloche de l'en-tête) : ce que les invités ont fait dans les Data Rooms
// ces 7 derniers jours, et les accès qui expirent bientôt. Réservé aux admins (comme la Data Room) ;
// les autres reçoivent une liste vide. Les relances, tâches, rendez-vous et prêts sont calculés dans le navigateur.
const DAY = 86_400_000;

export async function GET(req: NextRequest) {
  try {
    const user = await verifyCrmUser(req);
    if (!user) return unauthorized();
    if (!user.isAdmin) return Response.json({ items: [] });
    const now = Date.now();
    const since = new Date(now - 7 * DAY).toISOString();
    const [folders, shares] = await Promise.all([listFolders(), listShares()]);
    const items: { id: string; kind: "dataroom" | "expiring" | "question"; at: string; title: string; detail: string; room: string }[] = [];
    for (const f of folders) {
      const events = (await listEvents(f.id)).filter((e) => e.at >= since && (e.type === "open" || e.type === "download" || e.type === "download_all"));
      // Une notification par invité et par jour : « a ouvert la Data Room · a téléchargé 2 documents ».
      const groups = new Map<string, typeof events>();
      for (const e of events) {
        const k = `${e.email.toLowerCase()}|${e.at.slice(0, 10)}`;
        groups.set(k, [...(groups.get(k) ?? []), e]);
      }
      for (const [k, list] of groups) {
        const opens = list.filter((e) => e.type === "open").length;
        const dl = list.filter((e) => e.type === "download");
        const all = list.some((e) => e.type === "download_all");
        const parts = [
          opens ? `a ouvert la Data Room${opens > 1 ? ` (${opens} fois)` : ""}` : "",
          dl.length ? `a téléchargé ${dl.length > 1 ? `${dl.length} documents` : `« ${dl[0].fileName ?? "un document"} »`}` : "",
          all ? "a tout téléchargé" : "",
        ].filter(Boolean);
        items.push({ id: `dr|${f.id}|${k}|${list.length}`, kind: "dataroom", at: list[0].at, title: list[0].email, detail: `${parts.join(", ")} · ${f.name}`, room: f.name });
      }
      // Questions d'investisseurs en attente de réponse (quel que soit leur âge : il faut y répondre).
      for (const q of (await listQuestions(f.id)).filter((x) => x.status === "pending")) {
        items.push({ id: `q|${q.id}`, kind: "question", at: q.askedAt, title: q.email, detail: `a posé une question : « ${q.text.slice(0, 90)}${q.text.length > 90 ? "…" : ""} » · ${f.name}`, room: f.name });
      }
      // Accès invités qui expirent dans les 7 jours.
      for (const s of shares.filter((x) => x.folderId === f.id && !x.revoked)) {
        const left = Date.parse(s.expiresAt) - now;
        if (left > 0 && left <= 7 * DAY) {
          const d = Math.ceil(left / DAY);
          items.push({ id: `exp|${s.id}|${s.expiresAt}`, kind: "expiring", at: new Date(now).toISOString(), title: s.email, detail: `Accès à « ${f.name} » : expire dans ${d} jour${d > 1 ? "s" : ""}`, room: f.name });
        }
      }
    }
    items.sort((a, b) => b.at.localeCompare(a.at));
    return Response.json({ items: items.slice(0, 40) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return storageError(e);
  }
}
