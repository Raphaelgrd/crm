"use client";

/** Copie le texte visible d'un élément de la page (pour le coller dans un e-mail, un document…). */
export async function copyElementText(selector: string): Promise<boolean> {
  const el = document.querySelector<HTMLElement>(selector);
  const text = el?.innerText.replace(/\n{3,}/g, "\n\n").trim() ?? "";
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Ancien navigateur ou accès refusé au presse-papiers : méthode de secours.
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}
