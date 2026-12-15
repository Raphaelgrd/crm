"use client";

import { useCallback, useEffect, useState } from "react";
import { doc, setDoc } from "firebase/firestore";
import { createCollectionStore, db } from "@/lib/firebase";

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
export async function compressImage(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const img = await loadImage(file);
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
      if (png.size <= MAX_BYTES) return { blob: png, width, height };
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
    }
    for (const q of [0.86, 0.75, 0.62]) {
      const jpg = await blobOf(canvas, "image/jpeg", q);
      if (jpg.size <= MAX_BYTES) return { blob: jpg, width, height };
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
      const { blob, width, height } = await compressImage(file);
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

async function blobOfImage(img: ImageMeta): Promise<Blob> {
  const r = await fetch(imageSrc(img.id));
  if (!r.ok) throw new Error(`« ${img.name} » illisible.`);
  return r.blob();
}

export async function downloadImage(img: ImageMeta) {
  save(await blobOfImage(img), fileNameOf(img));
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
    let name = (rel ? `${rel}/` : "") + fileNameOf(img);
    for (let k = 2; used.has(name); k++) name = name.replace(/(\.[a-z]+)$/, ` (${k})$1`);
    used.add(name);
    zip.file(name, await blobOfImage(img));
    onProgress?.(++done);
  }
  save(await zip.generateAsync({ type: "blob" }), `${zipName.replace(/[\\/:*?"<>|]+/g, " ").trim() || "images"}.zip`);
}
