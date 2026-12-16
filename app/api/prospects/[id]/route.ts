import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { sectionGuard, aiGuard } from "@/lib/server/permissions";
import { store } from "@/lib/server/store";
import {
  SIGNALS_COL,
  signalNote,
  type ProspectSignal,
} from "@/lib/server/prospectSignals";

export const runtime = "nodejs";

const ORG_TYPE: Record<string, string> = {
  "Police municipale": "Police",
  "Police / gendarmerie": "Police",
  Pénitentiaire: "Ministère / Institution",
  "Sécurité privée": "Sécurité privée",
  Collectivité: "Ministère / Institution",
};

// Traiter un signal : l'ajouter au CRM (organisation créée ou complétée), l'écarter, ou le remettre à traiter.
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const noAi = aiGuard(user);
  if (noAi) return noAi;
  const denied = await sectionGuard(user, ["/prospects"]);
  if (denied) return denied;
  const id = (await params).id;
  if (!/^s_[a-f0-9]{24}$/.test(id))
    return Response.json({ error: "Signal introuvable." }, { status: 404 });
  const s = await store();
  const sig = (await s.get(
    SIGNALS_COL,
    id,
  )) as unknown as ProspectSignal | null;
  if (!sig)
    return Response.json({ error: "Signal introuvable." }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    org?: string;
  };
  const t = new Date().toISOString();
  const who = { handledAt: t, handledBy: user.email ?? "" };

  if (body.action === "dismiss") {
    await s.update(SIGNALS_COL, id, { status: "dismissed", ...who });
    return Response.json({ ok: true });
  }
  if (body.action === "restore") {
    await s.update(SIGNALS_COL, id, { status: "new" });
    return Response.json({ ok: true });
  }
  if (body.action === "add") {
    const note = signalNote(sig);
    let orgId = sig.known?.kind === "organization" ? sig.known.id : "";
    const existing = orgId
      ? ((await s.get("organizations", orgId)) as { notes?: string } | null)
      : null;
    if (existing) {
      await s.update("organizations", orgId, {
        notes: [existing.notes ?? "", note].filter(Boolean).join("\n\n"),
        updatedAt: t,
      });
    } else {
      const name =
        String(body.org ?? "")
          .trim()
          .slice(0, 120) ||
        sig.org ||
        sig.buyer ||
        "";
      if (!name)
        return Response.json(
          { error: "Indiquez le nom de l'organisation." },
          { status: 400 },
        );
      orgId = `o_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      await s.set("organizations", orgId, {
        id: orgId,
        name,
        type: ORG_TYPE[sig.buyerType] ?? "Autre",
        country:
          sig.country === "France" || !sig.country ? "France" : sig.country,
        stage: "Nouveau",
        notes: note,
        createdAt: t,
        updatedAt: t,
      });
    }
    await s.update(SIGNALS_COL, id, {
      status: "added",
      organizationId: orgId,
      ...who,
    });
    return Response.json({
      ok: true,
      organizationId: orgId,
      created: !existing,
    });
  }
  return Response.json({ error: "Action inconnue." }, { status: 400 });
}
