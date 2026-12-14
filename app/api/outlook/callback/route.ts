import { NextRequest } from "next/server";
import { connectFromCode, readState } from "@/lib/server/outlook";

// Retour de la page de connexion Microsoft : enregistre la boîte puis revient sur Paramètres.
export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const back = (q: string) => Response.redirect(`${req.nextUrl.origin}/settings?${q}#boites-mail`, 303);
  const fail = (m: string) => back(`outlook_erreur=${encodeURIComponent(m.slice(0, 200))}`);
  if (p.get("error")) return fail(p.get("error") === "access_denied" ? "Connexion annulée." : `Microsoft : ${p.get("error_description") ?? p.get("error")}`);
  const code = p.get("code") ?? "";
  if (!code) return fail("Réponse de Microsoft incomplète.");
  try {
    const s = readState(p.get("state") ?? "");
    const acc = await connectFromCode(code, `${req.nextUrl.origin}/api/outlook/callback`, s.email, !!s.send);
    return back(`outlook_ok=${encodeURIComponent(acc.email)}`);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Connexion impossible.");
  }
}
