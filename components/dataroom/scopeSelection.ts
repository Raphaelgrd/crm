"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/rapport";

// Sélection « accès limité » d'un invité, partagée entre le panneau de droite (liste à cocher) et la grille
// de la Data Room (cases sur les dossiers et les fichiers). Chemins relatifs à la Data Room ("" = racine).
// Cocher un dossier donne tout son contenu, sous-dossiers compris : ce qu'il contient est alors coché d'office.

export interface Selection {
  paths: string[];
  fileIds: string[];
}
export interface SelectableFile {
  id: string;
  /** Dossier du fichier, relatif à la Data Room. */
  path: string;
}

const under = (path: string, dir: string) => path === dir || path.startsWith(dir + "/");
const parentOf = (path: string) => path.split("/").slice(0, -1).join("/");
/** Dossier coché qui couvre ce chemin (lui-même ou un parent). */
export const coveredBy = (path: string, paths: string[]) => paths.find((p) => under(path, p));

/** État d'une case de dossier : cochée, et cochée d'office (un dossier parent est coché). */
export function folderState(path: string, sel: Selection) {
  const parent = parentOf(path);
  const inherited = !!parent && !!coveredBy(parent, sel.paths);
  return { checked: inherited || sel.paths.includes(path), inherited };
}

/** État d'une case de fichier. */
export function fileState(f: SelectableFile, sel: Selection) {
  const inherited = !!f.path && !!coveredBy(f.path, sel.paths);
  return { checked: inherited || sel.fileIds.includes(f.id), inherited };
}

export function toggleFolder(path: string, sel: Selection, files: SelectableFile[]): Selection {
  if (sel.paths.includes(path)) return { ...sel, paths: sel.paths.filter((p) => p !== path) };
  // Le dossier couvre ses sous-dossiers et ses fichiers : on les retire de la sélection (ils restent visibles).
  return {
    paths: [...sel.paths.filter((p) => !p.startsWith(path + "/")), path],
    fileIds: sel.fileIds.filter((id) => {
      const f = files.find((x) => x.id === id);
      return !f || !under(f.path, path);
    }),
  };
}

export function toggleFile(id: string, sel: Selection): Selection {
  return { ...sel, fileIds: sel.fileIds.includes(id) ? sel.fileIds.filter((x) => x !== id) : [...sel.fileIds, id] };
}

export type SaveState = "idle" | "saving" | "saved" | "error";

export interface ScopeEdit {
  /** Invité dont on règle l'accès limité (null : aucun). */
  editing: { shareId: string; email: string } | null;
  sel: Selection;
  state: SaveState;
  error: string;
  start: (share: { id: string; email: string; paths?: string[]; fileIds?: string[] }) => void;
  stop: () => void;
  change: (sel: Selection) => void;
  /** Enregistre tout de suite (ex. « Accès à tout » : sélection vide). */
  saveNow: (shareId: string, sel: Selection) => Promise<boolean>;
}

/**
 * Réglage en direct de l'accès limité : chaque changement est enregistré 0,6 s après le dernier clic.
 * Une sélection vide n'est jamais enregistrée (elle voudrait dire « accès à tout »).
 */
export function useScopeEdit(onSaved: () => void): ScopeEdit {
  const [editing, setEditing] = useState<ScopeEdit["editing"]>(null);
  const [sel, setSel] = useState<Selection>({ paths: [], fileIds: [] });
  const [state, setState] = useState<SaveState>("idle");
  const [error, setError] = useState("");
  const latest = useRef<{ shareId: string; sel: Selection } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedCb = useRef(onSaved);
  savedCb.current = onSaved;
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  const saveNow = useCallback(async (shareId: string, s: Selection) => {
    setState("saving");
    setError("");
    try {
      const r = await authFetch(`/api/dataroom/shares/${shareId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope: s }),
      });
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `Erreur ${r.status}`);
      setState("saved");
      savedCb.current();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState("error");
      return false;
    }
  }, []);

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const l = latest.current;
    if (l && (l.sel.paths.length || l.sel.fileIds.length)) void saveNow(l.shareId, l.sel);
  }, [saveNow]);

  const start: ScopeEdit["start"] = useCallback(
    (share) => {
      flush();
      const s = { paths: share.paths ?? [], fileIds: share.fileIds ?? [] };
      latest.current = { shareId: share.id, sel: s };
      setEditing({ shareId: share.id, email: share.email });
      setSel(s);
      setState("idle");
      setError("");
    },
    [flush],
  );

  const change: ScopeEdit["change"] = useCallback(
    (s) => {
      if (!latest.current) return;
      setSel(s);
      latest.current = { ...latest.current, sel: s };
      if (timer.current) clearTimeout(timer.current);
      if (!s.paths.length && !s.fileIds.length) {
        setState("idle");
        return;
      }
      setState("saving");
      timer.current = setTimeout(flush, 600);
    },
    [flush],
  );

  const stop = useCallback(() => {
    flush();
    latest.current = null;
    setEditing(null);
  }, [flush]);

  return { editing, sel, state, error, start, stop, change, saveNow };
}
