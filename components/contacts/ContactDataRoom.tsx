"use client";

import { useEffect, useState } from "react";
import { FolderLock } from "lucide-react";
import { authFetch, useCrmUser } from "@/lib/rapport";
import { HEAT_LABEL, durationText, heatOf, type Engagement } from "@/lib/dataroomHeat";
import { GuestActivityModal } from "@/components/dataroom/DataRoomJournal";

// Fiche contact → « Data Room » : ce que la personne a fait dans les Data Rooms où elle est invitée
// (intérêt chaud / tiède / froid, dernière visite, documents lus, temps, téléchargements), avec le détail en un clic.

const dt = (iso: string) => (iso ? new Date(iso).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

export function ContactDataRoom({ email, name }: { email: string; name: string }) {
  const { isAdmin } = useCrmUser();
  const [e, setE] = useState<Engagement | null | undefined>(undefined);
  const [detail, setDetail] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    if (!isAdmin || !email.includes("@")) return;
    let alive = true;
    void authFetch(`/api/dataroom/engagement?email=${encodeURIComponent(email)}`, { cache: "no-store" })
      .then(async (r) => (r.ok ? ((await r.json()) as { people?: Record<string, Engagement> }).people?.[email.toLowerCase()] : null))
      .then((x) => alive && setE(x ?? null))
      .catch(() => alive && setE(null));
    return () => {
      alive = false;
    };
  }, [isAdmin, email]);

  // Rien à montrer : pas admin, pas encore chargé, ou jamais invité.
  if (!isAdmin || !e) return null;
  const heat = HEAT_LABEL[heatOf(e)];
  return (
    <div>
      <p className="text-muted-foreground mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase">
        <FolderLock className="h-3.5 w-3.5" aria-hidden="true" /> Data Room
        <span className={`ml-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold normal-case ${heat.cls}`} title={heat.hint}>
          <span className={`h-1.5 w-1.5 rounded-full ${heat.dot}`} aria-hidden="true" /> {heat.label}
        </span>
      </p>
      <ul className="border-border divide-border divide-y overflow-hidden rounded-xl border">
        {e.rooms.map((r) => (
          <li key={r.folderId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
            <span className="text-foreground min-w-0 flex-1 truncate text-sm font-semibold">
              {r.folderName}
              {!r.active && <span className="text-muted-foreground ml-1 text-xs font-normal">(accès terminé)</span>}
            </span>
            <span className="text-muted-foreground text-xs">
              {r.last ? `Dernière visite ${dt(r.last)}` : "Jamais ouverte"} · {r.opens} ouverture{r.opens > 1 ? "s" : ""} · {r.docs} doc{r.docs > 1 ? "s" : ""} lu{r.docs > 1 ? "s" : ""} ({durationText(r.seconds)}) · {r.downloads} téléchargement{r.downloads > 1 ? "s" : ""}
            </span>
            <button type="button" onClick={() => setDetail({ id: r.folderId, name: r.folderName })} className="text-primary text-xs font-semibold hover:underline">
              Voir le détail
            </button>
          </li>
        ))}
      </ul>
      {detail && <GuestActivityModal folder={detail} email={email} name={name} totalFiles={0} onClose={() => setDetail(null)} />}
    </div>
  );
}
