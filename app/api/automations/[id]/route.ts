import { NextRequest } from "next/server";
import { sectionGuard } from "@/lib/server/permissions";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import {
  AutomationError,
  deleteAutomation,
  getAutomation,
  patchAutomation,
  sendsEmail,
  validateAutomation,
} from "@/lib/server/automations";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

/** Modifie une automatisation : activation seule, ou contenu complet (revalidé). */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const userDenied = await sectionGuard(user, ["/automatisation"]);
  if (userDenied) return userDenied;
  try {
    const current = await getAutomation((await params).id);
    if (!current)
      return Response.json(
        { error: "Automatisation introuvable." },
        { status: 404 },
      );
    const b = (await req.json()) as Record<string, unknown>;
    const onlyToggle = Object.keys(b).every((k) => k === "active");
    const patch = onlyToggle
      ? { active: b.active === true }
      : await validateAutomation({ ...current, ...b });
    // Une automatisation qui envoie un mail (avant ou après modif) : création, modif et activation réservées aux admins.
    const willSend = sendsEmail(
      onlyToggle
        ? current
        : {
            actions:
              (patch as { actions?: typeof current.actions }).actions ??
              current.actions,
          },
    );
    if (willSend && !user.isAdmin)
      return Response.json(
        {
          error:
            "Une automatisation qui envoie un mail (au nom de Laurent) est réservée aux admins.",
        },
        { status: 403 },
      );
    await patchAutomation(current.id, patch);
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof AutomationError)
      return Response.json({ error: e.message }, { status: 400 });
    console.error("[automations]", e);
    return Response.json(
      { error: "Enregistrement impossible, réessaie." },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest, { params }: Ctx) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const userDenied = await sectionGuard(user, ["/automatisation"]);
  if (userDenied) return userDenied;
  try {
    const current = await getAutomation((await params).id);
    if (!current)
      return Response.json(
        { error: "Automatisation introuvable." },
        { status: 404 },
      );
    await deleteAutomation(current.id, user.email);
    return Response.json({ ok: true });
  } catch (e) {
    console.error("[automations]", e);
    return Response.json(
      { error: "Suppression impossible, réessaie." },
      { status: 500 },
    );
  }
}
