"use client";

import { useCallback, useEffect, useState } from "react";
import { doc, setDoc } from "firebase/firestore";
import { createCollectionStore, db } from "@/lib/firebase";
import { authFetch } from "@/lib/rapport";

// Banque d'images : métadonnées dans "image_bank", contenu (base64) dans "image_blobs", dossiers dans "image_folders".
// Les images sont servies publiquement par /api/images/<id>, utilisable dans les emails.

export interface ImageMeta {
  id: string;
  name: string;
  /** Description lue par l'IA pour choisir les images (contenu, usage, ambiance). */
  description: string;
  tags: string[];
  mime: string;
  width: number;
  height: number;
  size: number;
  uploadedBy: string;
  uploadedByName: string;
  createdAt: string;
  updatedAt: string;
  /** Dossier (« Salons/2026 ») ; vide ou absent : racine. */
  folder?: string;
  /** Original pleine qualité, gardé sur o2switch (téléchargé à la place de la version compressée). */
  original?: { size: number; chunks: number; mime: string; name: string; width: number; height: number };
}

/** Dossier créé à la main (garde les dossiers vides). Le chemin complet sert d'identité. */
export interface ImageFolder {
  id: string;
  path: string;
  createdAt: string;
  createdBy: string;
}

const store = createCollectionStore<ImageMeta>("image_bank");
const folderStore = createCollectionStore<ImageFolder>("image_folders");

/** Limite d'un document Firestore (1 Mo) moins la marge du base64. */
const MAX_BYTES = 700_000;
const MAX_SIDE = 1600;

export const PUBLIC_APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? "https://crm.netforce-defense.com";

export function imageUrl(id: string): string {
  return `${PUBLIC_APP_URL}/api/images/${id}`;
}

/** URL relative pour l'affichage dans le CRM (fonctionne aussi en local). */
export const imageSrc = (id: string) => `/api/images/${id}`;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Image illisible."));
    };
    img.src = url;
  });
}

function hasAlpha(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const data = ctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < data.length; i += 4 * 16) if (data[i] < 250) return true;
  return false;
}

const blobOf = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("Compression impossible."))), type, quality));

/** Redimensionne (1600 px max) et compresse sous ~700 Ko : PNG si transparence, sinon JPEG (le mieux supporté par les clients mail). */
export async function compressImage(file: File): Promise<{ blob: Blob; width: number; height: number; naturalWidth: number; naturalHeight: number }> {
  const img = await loadImage(file);
  const nat = { naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight };
  let scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  for (let attempt = 0; attempt < 6; attempt++) {
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0, width, height);
    if (hasAlpha(ctx, width, height)) {
      const png = await blobOf(canvas, "image/png");
      if (png.size <= MAX_BYTES) return { blob: png, width, height, ...nat };
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
    }
    for (const q of [0.86, 0.75, 0.62]) {
      const jpg = await blobOf(canvas, "image/jpeg", q);
      if (jpg.size <= MAX_BYTES) return { blob: jpg, width, height, ...nat };
    }
    scale *= 0.75;
  }
  throw new Error("Image trop lourde, même compressée.");
}

const toBase64 = (blob: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1] ?? "");
    r.onerror = () => rej(new Error("Lecture impossible."));
    r.readAsDataURL(blob);
  });

const makeId = () => `img_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

export function prettyName(fileName: string) {
  return fileName.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim();
}

export function useImageBank() {
  const [images, setImages] = useState<ImageMeta[]>(store.get());
  const [loading, setLoading] = useState(!store.ready());

  useEffect(
    () =>
      store.subscribe(() => {
        setImages([...store.get()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
        setLoading(false);
      }),
    [],
  );

  const upload = useCallback(
    async (file: File, by: { uid: string; name: string }, extra: Partial<Pick<ImageMeta, "description" | "tags" | "folder">> = {}) => {
      if (!file.type.startsWith("image/")) throw new Error(`${file.name} n'est pas une image.`);
      const { blob, width, height, naturalWidth, naturalHeight } = await compressImage(file);
      const id = makeId();
      const t = new Date().toISOString();
      await setDoc(doc(db, "image_blobs", id), { id, mime: blob.type, data: await toBase64(blob) });
      const meta: ImageMeta = {
        id,
        name: prettyName(file.name),
        description: extra.description ?? "",
        tags: extra.tags ?? [],
        mime: blob.type,
        width,
        height,
        size: blob.size,
        uploadedBy: by.uid,
        uploadedByName: by.name,
        createdAt: t,
        updatedAt: t,
        ...(extra.folder ? { folder: extra.folder } : {}),
      };
      await store.set(meta);
      // Original pleine qualité, s'il diffère de la version compressée (sinon la version compressée est l'original).
      if (file.size > blob.size || file.type !== blob.type || naturalWidth !== width) {
        try {
          meta.original = await uploadOriginal(id, file, naturalWidth, naturalHeight);
        } catch (e) {
          console.warn("[banque d'images] original non gardé :", e instanceof Error ? e.message : e);
        }
      }
      return meta;
    },
    [],
  );

  const update = useCallback(async (id: string, patch: Partial<Pick<ImageMeta, "name" | "description" | "tags" | "folder">>) => {
    await store.update(id, { ...patch, updatedAt: new Date().toISOString() });
  }, []);

  const remove = useCallback(async (id: string) => {
    // L'image part à la corbeille ; son contenu (image_blobs) n'est effacé qu'à la suppression définitive.
    await store.remove(id);
  }, []);

  return { images, loading, upload, update, remove };
}

// --- Dossiers ---

export const folderOf = (img: Pick<ImageMeta, "folder">) => img.folder ?? "";
export const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const inside = (path: string, folder: string) => path === folder || path.startsWith(folder + "/");
const folderId = (path: string) => `fold_${Array.from(new TextEncoder().encode(path)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 120)}`;

/** Nom de dossier valide (pas de « / », pas vide, 60 caractères max). */
export function cleanFolderName(name: string): string {
  const n = name.replace(/[\\/]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!n) throw new Error("Donne un nom au dossier.");
  return n;
}

export function useImageFolders(images: ImageMeta[]) {
  const [docs, setDocs] = useState<ImageFolder[]>(folderStore.get());
  useEffect(() => folderStore.subscribe(() => setDocs([...folderStore.get()])), []);

  /** Tous les dossiers : créés à la main, ou portés par une image (avec leurs parents). */
  const all = (() => {
    const set = new Set<string>();
    const add = (p: string) => {
      for (let cur = p; cur; cur = parentOf(cur)) set.add(cur);
    };
    docs.forEach((d) => add(d.path));
    images.forEach((i) => add(folderOf(i)));
    return [...set].sort((a, b) => a.localeCompare(b, "fr"));
  })();

  const childrenOf = (parent: string) => all.filter((p) => parentOf(p) === parent);
  const countIn = (folder: string) => images.filter((i) => inside(folderOf(i), folder)).length;

  const create = useCallback(async (parent: string, name: string, by: string) => {
    const path = parent ? `${parent}/${cleanFolderName(name)}` : cleanFolderName(name);
    await folderStore.set({ id: folderId(path), path, createdAt: new Date().toISOString(), createdBy: by });
    return path;
  }, []);

  /** Renomme un dossier : ses images et ses sous-dossiers suivent. */
  const rename = useCallback(
    async (path: string, newName: string) => {
      const target = parentOf(path) ? `${parentOf(path)}/${cleanFolderName(newName)}` : cleanFolderName(newName);
      if (target === path) return path;
      const t = new Date().toISOString();
      for (const img of store.get().filter((i) => inside(folderOf(i), path))) {
        await store.update(img.id, { folder: target + folderOf(img).slice(path.length), updatedAt: t });
      }
      for (const d of folderStore.get().filter((x) => inside(x.path, path))) {
        const np = target + d.path.slice(path.length);
        await folderStore.set({ ...d, id: folderId(np), path: np });
        await folderStore.remove(d.id);
      }
      if (!folderStore.get().some((d) => d.path === target)) await folderStore.set({ id: folderId(target), path: target, createdAt: t, createdBy: "" });
      return target;
    },
    [],
  );

  /** Supprime un dossier vide (images et sous-dossiers compris). */
  const remove = useCallback(async (path: string) => {
    if (store.get().some((i) => inside(folderOf(i), path))) throw new Error("Le dossier contient des images : déplace-les ou supprime-les d'abord.");
    for (const d of folderStore.get().filter((x) => inside(x.path, path))) await folderStore.remove(d.id);
  }, []);

  return { all, childrenOf, countIn, create, rename, remove };
}

/** Déplace des images dans un dossier ("" : racine). */
export async function moveImages(ids: string[], folder: string) {
  const t = new Date().toISOString();
  for (const id of ids) await store.update(id, { folder, updatedAt: t });
}

// --- Téléchargement ---

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif", "image/webp": "webp" };
export const fileNameOf = (img: ImageMeta) => `${img.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "image"}.${EXT[img.mime] ?? "jpg"}`;

function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function compressedBlob(img: ImageMeta): Promise<Blob> {
  const r = await fetch(imageSrc(img.id));
  if (!r.ok) throw new Error(`« ${img.name} » illisible.`);
  return r.blob();
}

/** Contenu à télécharger : l'original pleine qualité s'il existe, sinon la version de la banque. */
async function blobOfImage(img: ImageMeta): Promise<{ blob: Blob; name: string }> {
  if (img.original) {
    try {
      const r = await fetch(await originalUrl(img, "inline"));
      if (r.ok) return { blob: await r.blob(), name: originalName(img) };
    } catch {
      /* original injoignable : version de la banque */
    }
  }
  return { blob: await compressedBlob(img), name: fileNameOf(img) };
}

/** Nom de l'original : nom de l'image dans la banque + extension du fichier d'origine. */
export function originalName(img: ImageMeta): string {
  const ext = img.original?.name.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() ?? EXT[img.original?.mime ?? ""] ?? "jpg";
  return `${img.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "image"}.${ext}`;
}

export async function downloadImage(img: ImageMeta) {
  if (img.original) {
    try {
      // Lien signé o2switch : le navigateur télécharge directement l'original (il n'arrive pas en mémoire).
      const a = document.createElement("a");
      a.href = await originalUrl(img, "attachment");
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    } catch {
      /* original injoignable : version de la banque */
    }
  }
  save(await compressedBlob(img), fileNameOf(img));
}

/** Plusieurs images dans un zip, rangées par dossier (chemin relatif à « base »). */
export async function downloadZip(imgs: ImageMeta[], zipName: string, base = "", onProgress?: (done: number) => void) {
  if (imgs.length === 1) return downloadImage(imgs[0]);
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const used = new Set<string>();
  let done = 0;
  for (const img of imgs) {
    const rel = base && inside(folderOf(img), base) ? folderOf(img).slice(base.length).replace(/^\//, "") : folderOf(img);
    const got = await blobOfImage(img);
    let name = (rel ? `${rel}/` : "") + got.name;
    for (let k = 2; used.has(name); k++) name = name.replace(/(\.[a-z0-9]+)$/i, ` (${k})$1`);
    used.add(name);
    zip.file(name, got.blob);
    onProgress?.(++done);
  }
  save(await zip.generateAsync({ type: "blob" }), `${zipName.replace(/[\\/:*?"<>|]+/g, " ").trim() || "images"}.zip`);
}

// --- Originaux (o2switch) ---

const ORIGINAL_CHUNK = 3 * 1024 * 1024; // même valeur que app/api/images/[id]/original

async function uploadOriginal(id: string, file: File, width: number, height: number): Promise<ImageMeta["original"]> {
  const chunks = Math.ceil(file.size / ORIGINAL_CHUNK);
  for (let i = 0; i < chunks; i++) {
    const part = file.slice(i * ORIGINAL_CHUNK, (i + 1) * ORIGINAL_CHUNK);
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      const r = await authFetch(`/api/images/${id}/original?i=${i}`, { method: "PUT", body: part, headers: { "Content-Type": "application/octet-stream" } });
      if (r.status === 503) throw new Error("stockage o2switch non configuré");
      ok = r.ok;
      if (!ok && r.status < 500) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `erreur ${r.status}`);
    }
    if (!ok) throw new Error(`morceau ${i + 1}/${chunks} refusé`);
  }
  const r = await authFetch(`/api/images/${id}/original`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ size: file.size, chunks, mime: file.type || "application/octet-stream", name: file.name, width, height }),
  });
  const j = (await r.json().catch(() => ({}))) as { original?: ImageMeta["original"]; error?: string };
  if (!r.ok || !j.original) throw new Error(j.error ?? `erreur ${r.status}`);
  return j.original;
}

async function originalUrl(img: ImageMeta, d: "attachment" | "inline"): Promise<string> {
  const r = await authFetch(`/api/images/${img.id}/original?d=${d}`, { cache: "no-store" });
  const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!r.ok || !j.url) throw new Error(j.error ?? `erreur ${r.status}`);
  return j.url;
}
