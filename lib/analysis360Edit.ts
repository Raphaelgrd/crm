// Modification d'une analyse 360° : à la main dans la page (texte modifiable comme dans un traitement de texte)
// ou par l'assistant Claude, qui renvoie une liste de changements { path, value }.
// Un chemin est une suite de clés séparées par des points : « competitors.2.price », « scores.market.score ».
import { cleanAnalysis, type Analysis360 } from "@/lib/analysis360";

export interface Patch {
  path: string;
  value: unknown;
}

const BLOCKED = new Set(["__proto__", "prototype", "constructor"]);

const keyOf = (k: string): string | number => (/^\d+$/.test(k) ? Number(k) : k);

export function getPath(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const k of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

/** Copie de `obj` avec `value` au chemin donné (les objets et listes manquants sont créés). */
export function setPath<T>(obj: T, path: string, value: unknown): T {
  const keys = path.split(".").filter(Boolean);
  if (!keys.length || keys.some((k) => BLOCKED.has(k))) return obj;
  const root = JSON.parse(JSON.stringify(obj ?? {})) as Record<string, unknown>;
  let cur: Record<string, unknown> | unknown[] = root;
  keys.forEach((k, i) => {
    const key = keyOf(k);
    const last = i === keys.length - 1;
    const c = cur as Record<string | number, unknown>;
    if (last) {
      c[key] = value;
      return;
    }
    if (c[key] === null || typeof c[key] !== "object") c[key] = typeof keyOf(keys[i + 1]) === "number" ? [] : {};
    cur = c[key] as Record<string, unknown>;
  });
  return root as T;
}

/**
 * Valeur saisie dans la page → valeur du bon type : les effectifs et les notes sont des nombres
 * (« 12 500 » → 12500 ; vide ou « non publié » → null pour un effectif).
 */
export function typedValue(path: string, text: string): unknown {
  const t = text.replace(/ /g, " ").trim();
  if (/\.headcount$/.test(path)) {
    const digits = t.replace(/[^\d]/g, "");
    return digits ? Number(digits) : null;
  }
  if (/^scores\.\w+\.score$/.test(path)) {
    const v = Number(t.replace(",", ".").replace(/[^\d.]/g, ""));
    return Number.isFinite(v) ? v : 0;
  }
  return t;
}

/** Applique les changements puis remet l'analyse au propre (longueurs, types, notes entre 0 et 5). */
export function applyPatches(a: Analysis360, patches: Patch[]): Analysis360 {
  let next: Analysis360 = a;
  for (const p of patches) next = setPath(next, p.path, p.value);
  return cleanAnalysis(next);
}

/** Chemins des valeurs simples qui diffèrent entre deux versions (pour surligner ce qui a changé). */
export function changedPaths(before: unknown, after: unknown, prefix = ""): string[] {
  if (before === after) return [];
  const bo = before !== null && typeof before === "object";
  const ao = after !== null && typeof after === "object";
  if (!bo || !ao || Array.isArray(before) !== Array.isArray(after)) return [prefix];
  const keys = new Set([...Object.keys(before as object), ...Object.keys(after as object)]);
  const out: string[] = [];
  for (const k of keys) {
    out.push(...changedPaths((before as Record<string, unknown>)[k], (after as Record<string, unknown>)[k], prefix ? `${prefix}.${k}` : k));
  }
  return out;
}

/** Nettoie la liste de changements renvoyée par Claude. */
export function cleanPatches(v: unknown): Patch[] {
  return (Array.isArray(v) ? v : [])
    .slice(0, 200)
    .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
    .filter((x) => typeof x.path === "string" && /^[A-Za-z0-9_.]{1,120}$/.test(x.path) && "value" in x)
    .map((x) => ({ path: String(x.path), value: x.value }));
}
