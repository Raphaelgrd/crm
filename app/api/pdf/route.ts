import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { htmlToPdf } from "@/lib/server/pdf";

// POST { html, filename } → fichier PDF prêt à télécharger (« Télécharger en PDF » des documents du CRM).
// Réservé aux utilisateurs connectés du CRM. Le HTML est rendu sans script ni accès réseau.
export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_HTML = 3_000_000;

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const body = (await req.json().catch(() => null)) as { html?: unknown; filename?: unknown } | null;
  const html = typeof body?.html === "string" ? body.html : "";
  if (!html.trim()) return Response.json({ error: "Rien à mettre en PDF." }, { status: 400 });
  if (html.length > MAX_HTML) return Response.json({ error: "Document trop volumineux pour le PDF." }, { status: 413 });
  // Nom de fichier sans accents ni caractères spéciaux (certains navigateurs les perdent).
  const base =
    String(body?.filename ?? "document")
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/\.pdf$/i, "")
      .replace(/[^A-Za-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 100) || "document";
  try {
    const pdf = await htmlToPdf(html, base);
    return new Response(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${base}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error("PDF", e);
    return Response.json({ error: "Le PDF n'a pas pu être créé. Réessaie, ou utilise l'impression du navigateur." }, { status: 500 });
  }
}
