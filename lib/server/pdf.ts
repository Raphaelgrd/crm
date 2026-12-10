// Transformation d'une page du CRM (analyse 360°, proposition commerciale…) en vrai fichier PDF,
// sans passer par la fenêtre d'impression du navigateur.
// Chromium sans écran (@sparticuz/chromium sur Vercel) rend le HTML envoyé par la page avec ses règles
// d'impression (@page, @media print) : même mise en page qu'à l'impression, texte sélectionnable.
import fs from "node:fs";
import path from "node:path";
import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";

const FONT_DIR = path.join(process.cwd(), "lib/server/pdf-fonts");
const PUBLIC_DIR = path.join(process.cwd(), "public");

let fontCss: string | null = null;
/**
 * Polices intégrées au PDF : Liberation Sans (mêmes dimensions qu'Arial) déclarée sous les noms utilisés
 * par les pages (Arial, Helvetica…), et DejaVu Sans pour les symboles (⚠, flèches…).
 * Le serveur n'a pas ces polices installées : sans cela, le rendu changerait.
 */
function fonts() {
  if (fontCss) return fontCss;
  const data = (f: string) => `url(data:font/ttf;base64,${fs.readFileSync(path.join(FONT_DIR, f)).toString("base64")}) format("truetype")`;
  const faces = [
    { file: "LiberationSans-Regular.ttf", weight: 400, style: "normal" },
    { file: "LiberationSans-Bold.ttf", weight: 700, style: "normal" },
    { file: "LiberationSans-Italic.ttf", weight: 400, style: "italic" },
    { file: "LiberationSans-BoldItalic.ttf", weight: 700, style: "italic" },
  ].map((f) => ({ ...f, src: data(f.file) }));
  const symbols = data("DejaVuSans.ttf");
  const css: string[] = [];
  for (const family of ["Arial", "Helvetica", "Helvetica Neue", "PdfSans"]) {
    for (const f of faces) css.push(`@font-face{font-family:"${family}";src:${f.src};font-weight:${f.weight};font-style:${f.style};}`);
    css.push(`@font-face{font-family:"${family}";src:${symbols};unicode-range:U+2000-2BFF,U+2E00-2E7F;}`);
  }
  css.push(`html,body{margin:0;background:#fff;font-family:"PdfSans",sans-serif;}`);
  fontCss = css.join("\n");
  return fontCss;
}

/** Images de la page servies depuis /public (logo…) : intégrées au HTML, aucun accès réseau pendant le rendu. */
function inlineImages(html: string) {
  return html.replace(/(<img\b[^>]*\bsrc=")(\/[A-Za-z0-9_\-/]+\.(svg|png|jpe?g|webp))(")/g, (m, a: string, src: string, ext: string, z: string) => {
    const file = path.join(PUBLIC_DIR, src);
    if (!file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file)) return m;
    const mime = ext === "svg" ? "image/svg+xml" : ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
    return `${a}data:${mime};base64,${fs.readFileSync(file).toString("base64")}${z}`;
  });
}

async function executablePath() {
  // En local (tests), un Chromium déjà installé peut servir.
  if (process.env.PDF_CHROMIUM_PATH) return process.env.PDF_CHROMIUM_PATH;
  return chromium.executablePath();
}

/** PDF (A4, règles d'impression de la page) à partir d'un morceau de HTML de la page. */
export async function htmlToPdf(fragment: string, title: string): Promise<Uint8Array> {
  const doc = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${title.replace(/[<>&"]/g, "")}</title><style>${fonts()}</style></head><body>${inlineImages(fragment)}</body></html>`;
  const browser = await puppeteer.launch({
    executablePath: await executablePath(),
    args: process.env.PDF_CHROMIUM_PATH ? ["--no-sandbox", "--headless=new"] : chromium.args,
    headless: true,
    defaultViewport: { width: 1240, height: 1754 },
  });
  try {
    const page = await browser.newPage();
    // Le HTML vient de la page : aucun script exécuté, aucune requête réseau.
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on("request", (r) => (r.url().startsWith("data:") ? r.continue() : r.abort()));
    await page.setContent(doc, { waitUntil: "load", timeout: 30_000 });
    await page.evaluateHandle("document.fonts.ready").catch(() => null);
    return await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true, timeout: 60_000 });
  } finally {
    await browser.close().catch(() => null);
  }
}
