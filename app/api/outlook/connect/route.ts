import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import {
  authorizeUrl,
  outlookConfigured,
  signState,
} from "@/lib/server/outlook";

// Lance la connexion Microsoft d'une boîte Outlook : renvoie l'adresse de la page de connexion Microsoft.
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  if (!user.isAdmin)
    return Response.json({ error: "Réservé aux admins." }, { status: 403 });
  if (!outlookConfigured())
    return Response.json(
      {
        error:
          "Ajoute d'abord MS_CLIENT_ID et MS_CLIENT_SECRET sur Vercel (voir les étapes ci-dessous).",
      },
      { status: 503 },
    );
  // { send: true } : boîte d'envoi (Laurent) — Microsoft demande aussi l'autorisation d'envoyer des mails.
  // { files: true } : lecture des fichiers SharePoint / OneDrive (import dans la banque d'images) ; back : page de retour.
  const b = (await req.json().catch(() => ({}))) as {
    send?: unknown;
    files?: unknown;
    meetings?: unknown;
    organize?: unknown;
    back?: unknown;
  };
  const send = b.send === true;
  const files = b.files === true;
  const meetings = b.meetings === true;
  // { organize: true } : créer des réunions Teams (enregistrement auto) et des événements d'agenda.
  const organize = b.organize === true;
  const back =
    typeof b.back === "string" && /^\/[a-z0-9-]{1,40}$/.test(b.back)
      ? b.back
      : undefined;
  const state = signState({
    uid: user.uid,
    email: user.email ?? "",
    send,
    files,
    meetings,
    organize,
    back,
  });
  return Response.json({
    url: authorizeUrl(`${req.nextUrl.origin}/api/outlook/callback`, state, {
      send,
      files,
      meetings,
      organize,
    }),
  });
}
