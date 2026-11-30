import { NextRequest } from "next/server";
import { getAuth } from "firebase-admin/auth";
import { rapportAdminApp } from "@/lib/server/admin";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { store } from "@/lib/server/store";
import { normalizeNumber, whatsappConfig } from "@/lib/server/whatsapp";

// Paramètres → WhatsApp (admins) : réglages de l'API et numéros autorisés (un numéro = un membre de l'équipe).
export const runtime = "nodejs";

async function admin(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return { error: unauthorized() };
  if (!user.isAdmin) return { error: Response.json({ error: "Réservé aux admins." }, { status: 403 }) };
  return { user };
}

export async function GET(req: NextRequest) {
  const a = await admin(req);
  if (a.error) return a.error;
  const s = await store();
  const [links, chats] = await Promise.all([s.list("whatsappUsers"), s.list("whatsappChats")]);
  const last = new Map(chats.map((c) => [String(c.id), Number(c.at ?? 0)]));
  const users = links
    .map((l) => ({ number: String(l.id), email: String(l.email ?? ""), addedBy: String(l.addedBy ?? ""), lastAt: last.get(String(l.id)) || null }))
    .sort((x, y) => x.email.localeCompare(y.email));
  return Response.json({ config: whatsappConfig(), users, webhook: `${req.nextUrl.origin}/api/whatsapp` });
}

export async function POST(req: NextRequest) {
  const a = await admin(req);
  if (a.error) return a.error;
  const body = (await req.json().catch(() => ({}))) as { number?: string; email?: string };
  const number = normalizeNumber(body.number ?? "");
  const email = String(body.email ?? "").trim().toLowerCase();
  if (!number) return Response.json({ error: "Numéro invalide : écris-le au format international (ex. +33 6 12 34 56 78)." }, { status: 400 });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return Response.json({ error: "Choisis un membre de l'équipe." }, { status: 400 });
  // Le numéro doit appartenir à un compte de l'équipe existant.
  const app = rapportAdminApp();
  if (app) {
    try {
      await getAuth(app).getUserByEmail(email);
    } catch {
      return Response.json({ error: "Aucun compte de l'équipe avec cet email." }, { status: 400 });
    }
  }
  await (await store()).set("whatsappUsers", number, { email, addedBy: a.user.email, at: new Date().toISOString() });
  return Response.json({ ok: true, number });
}

export async function DELETE(req: NextRequest) {
  const a = await admin(req);
  if (a.error) return a.error;
  const number = normalizeNumber(req.nextUrl.searchParams.get("number") ?? "");
  if (!number) return Response.json({ error: "Numéro invalide." }, { status: 400 });
  await (await store()).remove("whatsappUsers", number);
  return Response.json({ ok: true });
}
