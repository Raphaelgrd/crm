import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { createTeamsMeeting, organizeAccounts } from "@/lib/server/outlook";

// Planifier une réunion Teams depuis le CRM : elle part avec l'enregistrement + la transcription activés d'office.
// Réservé aux admins (Gérard, Laurent) : la réunion est créée depuis leur boîte Microsoft.
export const runtime = "nodejs";
export const maxDuration = 60;

const forbidden = () =>
  Response.json({ error: "Réservé aux admins." }, { status: 403 });

export async function GET(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return forbidden();
  const accounts = await organizeAccounts();
  return Response.json(
    {
      mailboxes: accounts.map((a) => ({
        email: a.email,
        error: a.lastError ?? null,
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin) return forbidden();

  const b = (await req.json().catch(() => ({}))) as {
    subject?: unknown;
    start?: unknown;
    durationMin?: unknown;
    attendees?: unknown;
    mailbox?: unknown;
  };

  const subject =
    typeof b.subject === "string" && b.subject.trim()
      ? b.subject.trim().slice(0, 200)
      : "Réunion Netforce";

  const start = typeof b.start === "string" ? new Date(b.start) : null;
  if (!start || isNaN(start.getTime()))
    return Response.json({ error: "Date de début invalide." }, { status: 400 });
  if (start.getTime() < Date.now() - 60_000)
    return Response.json(
      { error: "La date de la réunion est déjà passée." },
      { status: 400 },
    );

  const durationMin = Math.min(Math.max(Number(b.durationMin) || 30, 15), 480);
  const end = new Date(start.getTime() + durationMin * 60_000);

  const attendees = Array.isArray(b.attendees)
    ? b.attendees
        .filter(
          (x): x is string => typeof x === "string" && /.+@.+\..+/.test(x),
        )
        .map((x) => x.trim().toLowerCase())
        .slice(0, 50)
    : [];

  const accounts = await organizeAccounts();
  const wanted = typeof b.mailbox === "string" ? b.mailbox.toLowerCase() : "";
  const acc =
    (wanted && accounts.find((a) => a.email === wanted)) ||
    accounts.find((a) => !a.lastError) ||
    accounts[0];
  if (!acc)
    return Response.json(
      {
        error:
          "Aucune boîte n'est branchée pour créer des réunions. Va dans Réglages → Boîtes mail et reconnecte ta boîte avec l'autorisation « créer des réunions Teams ».",
      },
      { status: 400 },
    );

  try {
    const r = await createTeamsMeeting(acc, {
      subject,
      startISO: start.toISOString(),
      endISO: end.toISOString(),
      attendees,
    });
    return Response.json({ ok: true, ...r });
  } catch (e) {
    return Response.json(
      {
        error:
          e instanceof Error
            ? e.message
            : "Échec de la création de la réunion.",
      },
      { status: 500 },
    );
  }
}
