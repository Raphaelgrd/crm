import { NextRequest } from "next/server";
import { sectionGuard } from "@/lib/server/permissions";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import {
  AutomationError,
  createAutomation,
  sendsEmail,
  validateAutomation,
} from "@/lib/server/automations";

export const runtime = "nodejs";

/** Crée une automatisation (écran Automatisations). */
export async function POST(req: NextRequest) {
  const crmUser = await verifyCrmUser(req);
  if (!crmUser) return unauthorized();
  const blocked = await sectionGuard(crmUser, ["/automatisation"]);
  if (blocked) return blocked;
  try {
    const input = await validateAutomation(
      (await req.json()) as Record<string, unknown>,
    );
    if (sendsEmail(input) && !crmUser.isAdmin)
      return Response.json(
        {
          error:
            "Une automatisation qui envoie un mail (au nom de Laurent) est réservée aux admins.",
        },
        { status: 403 },
      );
    return Response.json({ automation: await createAutomation(input) });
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
