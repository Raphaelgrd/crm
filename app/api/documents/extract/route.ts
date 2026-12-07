export const runtime = "nodejs";

import { NextRequest } from "next/server";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";

export async function POST(req: NextRequest) {
  if (!(await verifyCrmUser(req))) return unauthorized();
  const { file, mimeType } = (await req.json()) as {
    file: string; // base64
    mimeType: string;
  };

  if (!file) {
    return Response.json({ error: "Fichier manquant." }, { status: 400 });
  }
  if (file.length > 28_000_000) {
    return Response.json({ error: "Fichier trop lourd (20 Mo max)." }, { status: 413 });
  }

  const buffer = Buffer.from(file, "base64");

  try {
    // DOCX
    if (
      mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      mimeType === "application/msword"
    ) {
      const mammoth = await import("mammoth");
      const result = await mammoth.default.extractRawText({ buffer });
      return Response.json({ text: result.value.trim() });
    }

    // PDF (pdf-parse v2 : classe PDFParse ; la bibliothèque reste hors du bundle, voir next.config.mjs)
    if (mimeType === "application/pdf") {
      const { PDFParse } = await import("pdf-parse");
      const parser = new PDFParse({ data: new Uint8Array(buffer) });
      try {
        const result = await parser.getText();
        return Response.json({ text: result.text.trim() });
      } finally {
        await parser.destroy();
      }
    }

    return Response.json({ error: "Format non supporté (DOCX ou PDF uniquement)." }, { status: 400 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erreur extraction";
    return Response.json({ error: msg }, { status: 500 });
  }
}
