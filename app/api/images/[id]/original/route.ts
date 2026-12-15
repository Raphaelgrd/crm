import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { store } from "@/lib/server/store";
import { sectionGuard } from "@/lib/server/permissions";
import { storageError } from "@/lib/server/dataroom";
import { directFileUrl, remoteFilesConfigured, remotePut, remoteStat } from "@/lib/server/remoteFiles";

// Original pleine qualité d'une image de la banque, gardé sur o2switch (la banque sert une version compressée aux emails).
// PUT ?i=<n>  : un morceau (3 Mo max), envoyé par le CRM à o2switch.
// POST        : { size, chunks, mime, name, width, height } fin de l'envoi, vérifié puis noté sur l'image.
// GET         : lien de téléchargement signé (1 h). Réservé à l'équipe.
export const runtime = "nodejs";

const ORIGINAL_CHUNK = 3 * 1024 * 1024; // même valeur que lib/imageBank.ts
const MAX_ORIGINAL = 2 * 1024 ** 3; // vidéos comprises
type Ctx = { params: Promise<{ id: string }> };

async function context(req: NextRequest, ctx: Ctx) {
  const user = await verifyCrmUser(req);
  if (!user) return { error: unauthorized() };
  const blocked = await sectionGuard(user, ["/images", "/templates"]);
  if (blocked) return { error: blocked };
  const { id } = await ctx.params;
  if (!/^img_[a-z0-9]{8,30}$/.test(id)) return { error: Response.json({ error: "Image introuvable." }, { status: 404 }) };
  if (!remoteFilesConfigured()) return { error: Response.json({ error: "Stockage o2switch non configuré : originaux non gardés." }, { status: 503 }) };
  const meta = await (await store()).get("image_bank", id);
  if (!meta) return { error: Response.json({ error: "Image introuvable." }, { status: 404 }) };
  return { id, meta, remoteId: `f_${id}` };
}

export async function PUT(req: NextRequest, ctx: Ctx) {
  try {
    const c = await context(req, ctx);
    if ("error" in c) return c.error;
    const i = Number(req.nextUrl.searchParams.get("i"));
    if (!Number.isInteger(i) || i < 0 || i >= Math.ceil(MAX_ORIGINAL / ORIGINAL_CHUNK)) return Response.json({ error: "Morceau invalide." }, { status: 400 });
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (!bytes.length || bytes.length > ORIGINAL_CHUNK) return Response.json({ error: "Morceau vide ou trop gros." }, { status: 413 });
    await remotePut(c.remoteId, i, bytes);
    return Response.json({ ok: true });
  } catch (e) {
    return storageError(e);
  }
}

export async function POST(req: NextRequest, ctx: Ctx) {
  try {
    const c = await context(req, ctx);
    if ("error" in c) return c.error;
    const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const size = Number(b.size);
    const chunks = Number(b.chunks);
    if (!Number.isInteger(size) || size <= 0 || size > MAX_ORIGINAL || chunks !== Math.ceil(size / ORIGINAL_CHUNK)) return Response.json({ error: "Original invalide." }, { status: 400 });
    const st = await remoteStat(c.remoteId);
    if (st.count !== chunks || st.bytes !== size) return Response.json({ error: `Original incomplet (${st.count}/${chunks} morceaux).` }, { status: 409 });
    const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
    const num = (v: unknown) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);
    const original = { size, chunks, mime: str(b.mime, 100) || "application/octet-stream", name: str(b.name, 255) || "image", width: num(b.width), height: num(b.height) };
    await (await store()).update("image_bank", c.id, { original });
    return Response.json({ original });
  } catch (e) {
    return storageError(e);
  }
}

export async function GET(req: NextRequest, ctx: Ctx) {
  try {
    const c = await context(req, ctx);
    if ("error" in c) return c.error;
    const o = c.meta.original as { size: number; chunks: number; mime: string; name: string } | undefined;
    if (!o) return Response.json({ error: "Pas d'original pour cette image." }, { status: 404 });
    const d = req.nextUrl.searchParams.get("d") === "inline" ? "inline" : "attachment";
    // Nom affiché dans la banque, avec l'extension du fichier d'origine.
    const ext = o.name.match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? "jpg";
    const name = `${String(c.meta.name ?? "").replace(/[\\/:*?"<>|]+/g, " ").trim() || "image"}.${ext.toLowerCase()}`;
    return Response.json({ url: directFileUrl({ id: c.remoteId, chunks: o.chunks, name, size: o.size, mime: o.mime }, d) }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return storageError(e);
  }
}
