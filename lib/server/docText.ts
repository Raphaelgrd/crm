// Texte des documents de la Data Room, pour que l'IA prépare les réponses aux questions des investisseurs.
// Formats lus : PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), texte (.txt, .md, .csv).
// Le texte extrait est gardé dans dataroom_text (serveur seulement) : un document n'est lu qu'une fois.
import JSZip from "jszip";
import { readChunk, type FileMeta } from "./dataroom";
import { store } from "./store";

const COL = "dataroom_text";
/** Au-delà, le document n'est pas lu (trop lourd pour une fonction Vercel). */
const MAX_BYTES = 40 * 1024 * 1024;
/** Texte gardé par document (un document Firestore fait au plus 1 Mo). */
const MAX_CHARS = 300_000;

const ext = (name: string) => (name.split(".").pop() ?? "").toLowerCase();

export function readableFormat(f: Pick<FileMeta, "name" | "mime">): boolean {
  return (
    ["pdf", "docx", "xlsx", "pptx", "txt", "md", "csv"].includes(ext(f.name)) ||
    f.mime === "application/pdf"
  );
}

async function bytesOf(meta: FileMeta): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const n = meta.chunkSize
    ? Math.ceil(meta.size / meta.chunkSize)
    : meta.chunks;
  for (let i = 0; i < n; i++) {
    const c = await readChunk(meta, i);
    if (!c) throw new Error(`morceau ${i} introuvable`);
    parts.push(c);
    total += c.length;
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out.slice(0, meta.size);
}

const xmlText = (xml: string) =>
  xml
    .replace(/<[^>]+>/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) =>
      String.fromCodePoint(parseInt(h, 16)),
    )
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");

/** Excel : chaque ligne de chaque feuille, cellules séparées par « | » (valeurs calculées, pas les formules). */
async function xlsxText(buf: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const shared: string[] = [];
  const ss = await zip.file("xl/sharedStrings.xml")?.async("string");
  if (ss)
    for (const si of ss.match(/<si>[\s\S]*?<\/si>/g) ?? [])
      shared.push(
        xmlText((si.match(/<t[^>]*>[\s\S]*?<\/t>/g) ?? []).join("")).trim(),
      );
  const wb = (await zip.file("xl/workbook.xml")?.async("string")) ?? "";
  const names = [...wb.matchAll(/<sheet [^>]*name="([^"]*)"/g)].map((m) =>
    xmlText(m[1]),
  );
  const sheets = Object.keys(zip.files)
    .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/.test(p))
    .sort(
      (a, b) =>
        Number(a.match(/(\d+)\.xml/)![1]) - Number(b.match(/(\d+)\.xml/)![1]),
    );
  const out: string[] = [];
  for (const [i, path] of sheets.entries()) {
    const xml = (await zip.file(path)!.async("string")) ?? "";
    out.push(`## Feuille ${names[i] ?? i + 1}`);
    for (const row of xml.match(/<row[^>]*>[\s\S]*?<\/row>/g) ?? []) {
      const cells: string[] = [];
      for (const c of row.match(/<c [^>]*?(?:\/>|>[\s\S]*?<\/c>)/g) ?? []) {
        const type = c.match(/ t="([^"]+)"/)?.[1];
        const v = c.match(/<v>([\s\S]*?)<\/v>/)?.[1];
        const inline = c.match(/<is>([\s\S]*?)<\/is>/)?.[1];
        let val =
          type === "s" && v !== undefined
            ? (shared[Number(v)] ?? "")
            : inline
              ? xmlText(inline)
              : v !== undefined
                ? xmlText(v)
                : "";
        if (/^-?\d+\.\d{4,}$/.test(val))
          val = String(Math.round(Number(val) * 100) / 100);
        if (val.trim()) cells.push(val.trim());
      }
      if (cells.length) out.push(cells.join(" | "));
    }
  }
  return out.join("\n");
}

/** PowerPoint : le texte de chaque diapositive, dans l'ordre. */
async function pptxText(buf: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(buf);
  const slides = Object.keys(zip.files)
    .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
    .sort(
      (a, b) =>
        Number(a.match(/(\d+)\.xml/)![1]) - Number(b.match(/(\d+)\.xml/)![1]),
    );
  const out: string[] = [];
  for (const [i, path] of slides.entries()) {
    const xml = await zip.file(path)!.async("string");
    const paras = (xml.match(/<a:p>[\s\S]*?<\/a:p>/g) ?? [])
      .map((p) =>
        xmlText((p.match(/<a:t>[\s\S]*?<\/a:t>/g) ?? []).join("")).trim(),
      )
      .filter(Boolean);
    if (paras.length) out.push(`## Diapositive ${i + 1}\n${paras.join("\n")}`);
  }
  return out.join("\n\n");
}

export async function extractText(
  name: string,
  mime: string,
  buf: Uint8Array,
): Promise<string> {
  const e = ext(name);
  if (e === "pdf" || mime === "application/pdf") {
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: buf });
    try {
      const r = await parser.getText();
      // Les numéros de page aident l'IA à citer précisément.
      return r.pages?.length
        ? r.pages
            .map(
              (p: { num: number; text: string }) =>
                `## Page ${p.num}\n${p.text}`,
            )
            .join("\n\n")
        : r.text;
    } finally {
      await parser.destroy();
    }
  }
  if (e === "docx") {
    const mammoth = await import("mammoth");
    return (await mammoth.default.extractRawText({ buffer: Buffer.from(buf) }))
      .value;
  }
  if (e === "xlsx") return xlsxText(buf);
  if (e === "pptx") return pptxText(buf);
  if (["txt", "md", "csv"].includes(e)) return new TextDecoder().decode(buf);
  return "";
}

/** Texte d'un document de la Data Room (lu une fois puis gardé). Chaîne vide si le format n'est pas lisible. */
export async function documentText(meta: FileMeta): Promise<string> {
  if (!readableFormat(meta) || meta.size > MAX_BYTES) return "";
  const s = await store();
  const key = `${meta.size}|${meta.createdAt}`;
  const cached = (await s.get(COL, meta.id).catch(() => null)) as {
    key?: string;
    text?: string;
  } | null;
  if (cached?.key === key && typeof cached.text === "string")
    return cached.text;
  let text = "";
  try {
    text = (await extractText(meta.name, meta.mime, await bytesOf(meta)))
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, MAX_CHARS);
  } catch (e) {
    console.warn(
      `[docText] ${meta.name} illisible :`,
      e instanceof Error ? e.message : e,
    );
  }
  await s
    .set(COL, meta.id, { id: meta.id, key, text, at: new Date().toISOString() })
    .catch(() => {});
  return text;
}
