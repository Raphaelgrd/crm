"use client";

import { authFetch } from "@/lib/rapport";

/**
 * Télécharge en PDF un morceau de la page (sélecteur CSS), mis en page par le serveur avec les règles
 * d'impression de la page : un clic, le fichier arrive, sans fenêtre d'impression.
 */
export async function downloadPdf(selector: string, filename: string): Promise<void> {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error("Document introuvable dans la page.");
  const r = await authFetch("/api/pdf", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ html: el.outerHTML, filename }),
  });
  if (!r.ok) {
    const j = (await r.json().catch(() => ({}))) as { error?: string };
    throw new Error(j.error ?? `Erreur ${r.status}`);
  }
  const blob = await r.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = (r.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] ?? `${filename}.pdf`);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
