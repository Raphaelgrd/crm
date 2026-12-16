"use client";

import { askConfirm, notify } from "@/lib/ui/dialogs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Activity, ArrowLeft, ChevronRight, Download, ExternalLink, File as FileIcon, FileText, FileUp, FolderLock, FolderOpen, FolderPlus, Home, Loader2, Pencil, Plus, Search, Share2, Trash2, X } from "lucide-react";
import JSZip from "jszip";
import { FolderMeta, StoredFile, formatSize, useDataRoom } from "@/lib/dataroom";
import { authFetch } from "@/lib/rapport";
import { GuestShareModal, type RoomFile, type ShareScope } from "@/components/dataroom/GuestShareModal";
import { FilePreview, usePreviewPrefetch } from "@/components/dataroom/FilePreview";
import { AccessPanel } from "@/components/dataroom/AccessPanel";
import { DataRoomJournal, DataRoomJournalModal } from "@/components/dataroom/DataRoomJournal";
import { DataRoomQuestions } from "@/components/dataroom/DataRoomQuestions";
import { fileState, folderState, toggleFile, toggleFolder, useScopeEdit } from "@/components/dataroom/scopeSelection";

const ACCENT_GRADIENTS = [
  "from-red-400 to-rose-500",
  "from-violet-500 to-purple-500",
  "from-red-400 to-rose-500",
  "from-blue-400 to-indigo-500",
  "from-green-400 to-emerald-500",
  "from-orange-400 to-amber-500",
  "from-pink-400 to-fuchsia-500",
  "from-teal-400 to-cyan-500",
];


function fileIcon(mime: string) {
  if (mime === "application/pdf" || mime.startsWith("text/")) return FileText;
  return FileIcon;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("fr-FR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

// Recursively read all files from a DataTransferItem folder entry
async function getAllFilesFromEntry(
  entry: FileSystemEntry,
  parentPath: string = "",
): Promise<Array<{ file: File; relativePath: string }>> {
  if (entry.isFile) {
    return new Promise((resolve) => {
      (entry as FileSystemFileEntry).file((f) => {
        const rel = parentPath ? `${parentPath}/${f.name}` : f.name;
        resolve([{ file: f, relativePath: rel }]);
      });
    });
  }
  if (entry.isDirectory) {
    const dir = entry as FileSystemDirectoryEntry;
    const children = await readAllDirEntries(dir);
    const childPath = parentPath ? `${parentPath}/${entry.name}` : entry.name;
    const results: Array<{ file: File; relativePath: string }> = [];
    for (const child of children) {
      results.push(...(await getAllFilesFromEntry(child, childPath)));
    }
    return results;
  }
  return [];
}

async function readAllDirEntries(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = dir.createReader();
  const all: FileSystemEntry[] = [];
  await new Promise<void>((resolve) => {
    function readBatch() {
      reader.readEntries((batch) => {
        if (batch.length === 0) { resolve(); return; }
        all.push(...batch);
        readBatch();
      });
    }
    readBatch();
  });
  return all;
}

/** Interrupteur Public (vert, toute l'équipe) / Privé (rouge, admins et invités). */
function VisibilitySwitch({ isPrivate, editable, onChange }: { isPrivate: boolean; editable: boolean; onChange: (priv: boolean) => void }) {
  // Affichage immédiat au clic, le serveur confirme ensuite.
  const [pending, setPending] = useState<boolean | null>(null);
  useEffect(() => setPending(null), [isPrivate]);
  const priv = pending ?? isPrivate;
  const label = priv ? "Privé" : "Public";
  const hint = priv ? "Admins et invités uniquement" : "Visible par toute l'équipe";
  if (!editable) {
    return (
      <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${priv ? "text-red-600 dark:text-red-400" : "text-green-600 dark:text-green-400"}`} title={hint}>
        <span className={`h-2 w-2 rounded-full ${priv ? "bg-red-500" : "bg-green-500"}`} aria-hidden="true" />
        {label}
      </span>
    );
  }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={!priv}
      aria-label={`${label} : ${hint}. Cliquer pour rendre ${priv ? "public" : "privé"}`}
      title={hint}
      onClick={() => {
        setPending(!priv);
        onChange(!priv);
      }}
      className="group/switch inline-flex items-center gap-2 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
    >
      <span className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${priv ? "bg-red-500" : "bg-green-500"}`}>
        <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${priv ? "translate-x-0.5" : "translate-x-[22px]"}`} />
      </span>
      <span className="text-left leading-tight">
        <span className={`block text-xs font-semibold ${priv ? "text-red-600 dark:text-red-400" : "text-green-600 dark:text-green-400"}`}>{label}</span>
        <span className="text-muted-foreground block text-[10px]">{hint}</span>
      </span>
    </button>
  );
}

export default function DataRoomPage() {
  const {
    files,
    folders,
    folderMetas,
    isAdmin,
    loading,
    uploadFiles,
    importFolder,
    deleteFile,
    downloadFile,
    maxUpload,
    renameFile,
    moveFile,
    openFile,
    createFolder,
    deleteFolder,
    renameFolder,
    setFolderVisibility,
    loadError,
    totalSize,
    storage,
    busy,
    localCount,
    migrateLocal,
    localList,
    fileBlob,
    prefetchBlob,
  } = useDataRoom();
  const [migrating, setMigrating] = useState(false);

  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  // currentPath: "" = root, "Kit Marketing FR" = inside Data Room, "Kit Marketing FR/Brochures" = subfolder
  // ?dossier=<nom de la Data Room> : ouverte directement (lien depuis une notification).
  const [currentPath, setCurrentPath] = useState(() => (typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("dossier") ?? "")));
  const [search, setSearch] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<StoredFile | null>(null);
  const [preview, setPreview] = useState<StoredFile | null>(null);
  const openPreview = (f: StoredFile) => setPreview(f);
  // Survol d'un fichier : son aperçu se prépare en avance (lecteur + fichier).
  const hoverPrefetch = usePreviewPrefetch<StoredFile>(useCallback((f: StoredFile) => !f.local && prefetchBlob(f.id), [prefetchBlob]));
  const closePreview = useCallback(() => setPreview(null), []);
  const loadPreview = useCallback(async () => {
    const blob = preview ? await fileBlob(preview.id) : null;
    if (!blob) throw new Error("fichier introuvable");
    return blob;
  }, [preview, fileBlob]);
  // Vidéos : lien de lecture en continu (signé par le serveur, valable 1 h).
  const streamPreview = useCallback(async () => {
    if (!preview) throw new Error("fichier introuvable");
    const r = await authFetch(`/api/dataroom/${preview.id}/stream`, { method: "POST" });
    const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!r.ok || !j.url) throw new Error(j.error ?? `Erreur ${r.status}`);
    return j.url;
  }, [preview]);
  const [editingFile, setEditingFile] = useState<StoredFile | null>(null);
  const [editName, setEditName] = useState("");
  const [editFolder, setEditFolder] = useState("");
  const [guestShareFolder, setGuestShareFolder] = useState<FolderMeta | null>(null);
  const [accessRefresh, setAccessRefresh] = useState(0);
  const [guestShareScope, setGuestShareScope] = useState<ShareScope | undefined>(undefined);
  const [renameFolderTarget, setRenameFolderTarget] = useState<string | null>(null);
  const [renameFolderName, setRenameFolderName] = useState("");

  const downloadFolder = async (folderName: string) => {
    const zip = new JSZip();
    const folderFiles = files.filter(
      (f) => f.folder === folderName || f.folder.startsWith(folderName + "/"),
    );
    try {
      // Les très gros fichiers ne tiennent pas dans un zip préparé par le navigateur : à télécharger un par un.
      const huge = folderFiles.filter((f) => f.size > 1024 ** 3);
      if (huge.length) notify(`${huge.length} fichier${huge.length > 1 ? "s" : ""} de plus de 1 Go non inclus dans le zip (à télécharger un par un) : ${huge.map((f) => f.name).join(", ")}`);
      for (const f of folderFiles.filter((x) => x.size <= 1024 ** 3)) {
        const blob = await fileBlob(f.id);
        if (blob) {
          const subPath = f.folder.startsWith(folderName + "/")
            ? f.folder.slice(folderName.length + 1) + "/" + f.name
            : f.name;
          zip.file(subPath, blob);
        }
      }
    } catch (e) {
      notify(e instanceof Error ? e.message : "Téléchargement impossible.", "error");
      return;
    }
    const blob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${folderName}.zip`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  // Attach webkitdirectory to folder input (not in TS typings)
  useEffect(() => {
    if (folderInput.current) {
      folderInput.current.setAttribute("webkitdirectory", "");
    }
  }, []);


  const isAtRoot = currentPath === "";
  const pathSegments = currentPath ? currentPath.split("/") : [];
  const currentRoomMeta = folderMetas.find((f) => f.name === pathSegments[0]);
  // Fichiers en ligne de la Data Room ouverte, avec leur chemin relatif (pour les partages partiels).
  const roomFiles: RoomFile[] = useMemo(() => {
    const room = pathSegments[0];
    if (!room) return [];
    return files
      .filter((f) => !f.local && (f.folder === room || f.folder.startsWith(room + "/")))
      .map((f) => ({ id: f.id, name: f.name, path: f.folder === room ? "" : f.folder.slice(room.length + 1) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, pathSegments[0]]);
  const relToRoom = (path: string) => path.split("/").slice(1).join("/");
  // Accès limité d'un invité réglé en direct : cases à cocher sur les dossiers et fichiers de la grille.
  const scopeEdit = useScopeEdit(() => setAccessRefresh((n) => n + 1));
  const [journalOpen, setJournalOpen] = useState(false);
  const selecting = isAdmin && !!scopeEdit.editing;
  const stopScopeEdit = scopeEdit.stop;
  useEffect(() => {
    // Changement de Data Room : on arrête le réglage en cours (il est enregistré).
    stopScopeEdit();
  }, [pathSegments[0], stopScopeEdit]); // eslint-disable-line react-hooks/exhaustive-deps
  const shareScoped = (scope: ShareScope) => {
    if (!currentRoomMeta) return;
    setGuestShareScope(scope);
    setGuestShareFolder(currentRoomMeta);
  };

  // Files at exactly the current path
  const filesAtPath = useMemo(() => {
    const q = search.trim().toLowerCase();
    return files.filter(
      (f) => f.folder === currentPath && (!q || f.name.toLowerCase().includes(q)),
    );
  }, [files, currentPath, search]);

  // Immediate subfolders at current path (only inside a Data Room)
  const subfolders = useMemo(() => {
    if (isAtRoot) return [];
    const prefix = currentPath + "/";
    const set = new Set<string>();
    for (const f of files) {
      if (f.folder.startsWith(prefix)) {
        const rest = f.folder.slice(prefix.length);
        const first = rest.split("/")[0];
        if (first) set.add(first);
      }
    }
    return Array.from(set).sort();
  }, [files, currentPath, isAtRoot]);

  // Count all files under a given path prefix (recursive)
  const countUnder = (prefix: string) =>
    files.filter((f) => f.folder === prefix || f.folder.startsWith(prefix + "/")).length;

  // Total file counts per top-level Data Room (for root cards)
  const dataRoomCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const meta of folderMetas) {
      map.set(meta.name, countUnder(meta.name));
    }
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files, folderMetas]);

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    try {
      await dropItems(e);
    } catch (err) {
      notify(`Import impossible : ${err instanceof Error ? err.message : err}`, "error");
    }
  };

  const dropItems = async (e: React.DragEvent) => {
    const dtItems = Array.from(e.dataTransfer.items);
    const hasFolder = dtItems.some((item) => {
      const entry = item.webkitGetAsEntry?.();
      return entry?.isDirectory;
    });

    if (hasFolder) {
      const collected: Array<{ file: File; relativePath: string }> = [];
      for (const item of dtItems) {
        const entry = item.webkitGetAsEntry?.();
        if (entry) collected.push(...(await getAllFilesFromEntry(entry, "")));
      }
      if (collected.length > 0) await importFolder(collected, currentPath);
    } else if (e.dataTransfer.files.length > 0) {
      await uploadFiles(e.dataTransfer.files, currentPath);
    }
  };

  const navigate = (path: string) => {
    setSearch("");
    setCurrentPath(path);
    setConfirmDelete(null);
  };

  return (
    <div
      className="flex h-full flex-col"
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
      onDrop={(e) => void handleDrop(e)}
    >
      {/* Header */}
      <div className="border-border bg-background/95 border-b px-4 py-5 backdrop-blur-sm sm:px-6 lg:px-8">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
          <div className="min-w-0">
            {/* Breadcrumb */}
            <div className="flex items-center gap-1 text-sm flex-wrap">
              <button
                type="button"
                onClick={() => navigate("")}
                className={`flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-colors ${isAtRoot ? "text-foreground pointer-events-none" : "text-muted-foreground hover:text-foreground hover:bg-muted"}`}
              >
                <Home className="h-3.5 w-3.5" aria-hidden="true" />
                Data Room
              </button>
              {pathSegments.map((seg, i) => {
                const segPath = pathSegments.slice(0, i + 1).join("/");
                const isLast = i === pathSegments.length - 1;
                return (
                  <span key={segPath} className="flex items-center gap-1">
                    <ChevronRight className="h-3.5 w-3.5 text-gray-400 shrink-0" aria-hidden="true" />
                    <button
                      type="button"
                      onClick={() => !isLast && navigate(segPath)}
                      className={`rounded px-1.5 py-0.5 font-medium transition-colors truncate max-w-[160px] ${isLast ? "text-foreground pointer-events-none" : "text-muted-foreground hover:text-foreground hover:bg-muted"}`}
                    >
                      {seg}
                    </button>
                  </span>
                );
              })}
            </div>
            <div className="mt-1 flex min-w-0 items-center gap-2">
              {!isAtRoot && (
                <button
                  type="button"
                  onClick={() => navigate(pathSegments.slice(0, -1).join("/"))}
                  className="border-border bg-card text-foreground hover:bg-muted shrink-0 rounded-lg border p-1.5 transition-colors"
                  aria-label={pathSegments.length > 1 ? `Retour à ${pathSegments[pathSegments.length - 2]}` : "Retour à la liste des Data Rooms"}
                  title={pathSegments.length > 1 ? `Retour à ${pathSegments[pathSegments.length - 2]}` : "Retour aux Data Rooms"}
                >
                  <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                </button>
              )}
              <h1 className="text-foreground truncate text-2xl font-bold">
                {isAtRoot ? "Data Room" : pathSegments[pathSegments.length - 1]}
              </h1>
            </div>
            <p className="text-muted-foreground mt-0.5 text-sm">
              {isAtRoot
                ? "Gérez vos espaces documentaires sécurisés"
                : `${filesAtPath.length + subfolders.length} élément${filesAtPath.length + subfolders.length !== 1 ? "s" : ""}`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:justify-end">
            {isAtRoot ? (
              isAdmin && (
                <>
                  <button
                    type="button"
                    onClick={() => folderInput.current?.click()}
                    className="border-border bg-card text-foreground hover:bg-muted inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors"
                    title="Importer un dossier entier comme nouvelle Data Room"
                  >
                    <FolderPlus className="h-4 w-4" aria-hidden="true" />
                    Importer un dossier
                  </button>
                  <button
                    type="button"
                    onClick={() => { setNewFolderName(""); setNewFolderOpen(true); }}
                    className="bg-primary text-primary-foreground inline-flex cursor-pointer items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold shadow-sm transition-opacity hover:opacity-90"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    Nouvelle Data Room
                  </button>
                </>
              )
            ) : (
              <>
                {isAdmin && currentRoomMeta && (
                  <button
                    type="button"
                    onClick={() => setJournalOpen(true)}
                    className="border-border bg-card text-foreground hover:bg-muted inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors"
                    title="Qui a ouvert, consulté et téléchargé quoi"
                  >
                    <Activity className="h-4 w-4" aria-hidden="true" />
                    Activité des invités
                  </button>
                )}
                {isAdmin && currentRoomMeta && (
                  <button
                    type="button"
                    onClick={() => {
                      setGuestShareScope(undefined);
                      setGuestShareFolder(currentRoomMeta);
                    }}
                    className="border-border bg-card text-foreground hover:bg-muted inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors"
                    title="Donner un accès temporaire à une personne extérieure"
                  >
                    <Share2 className="h-4 w-4" aria-hidden="true" />
                    Partager
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => folderInput.current?.click()}
                  className="border-border bg-card text-foreground hover:bg-muted inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors"
                  title="Importer un dossier entier"
                >
                  <FolderPlus className="h-4 w-4" aria-hidden="true" />
                  Dossier
                </button>
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  className="bg-primary text-primary-foreground inline-flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition-opacity hover:opacity-90"
                >
                  <FileUp className="h-4 w-4" aria-hidden="true" />
                  Fichiers
                </button>
              </>
            )}
            <input ref={fileInput} type="file" multiple className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void uploadFiles(e.target.files, currentPath)
                    .catch((err) => notify(`Envoi impossible : ${err instanceof Error ? err.message : err}`, "error"))
                    .finally(() => {
                      if (fileInput.current) fileInput.current.value = "";
                    });
                }
              }}
            />
            <input ref={folderInput} type="file" multiple className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void importFolder(
                    Array.from(e.target.files).map((f) => ({
                      file: f,
                      relativePath: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name,
                    })),
                    currentPath,
                  )
                    .catch((err) => notify(`Import impossible : ${err instanceof Error ? err.message : err}`, "error"))
                    .finally(() => {
                      if (folderInput.current) folderInput.current.value = "";
                    });
                }
              }}
            />
          </div>
        </div>

        {!isAtRoot && (
          <div className="relative mt-4 sm:max-w-xs">
            <Search className="text-muted-foreground absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2" aria-hidden="true" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un fichier…"
              className="border-border bg-card text-foreground focus:border-primary/50 focus:ring-primary/20 w-full rounded-lg border py-2 pr-3 pl-9 text-sm focus:ring-2 focus:outline-none"
            />
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-6 lg:p-8">
        {dragOver && (
          <div className="border-primary bg-primary/5 pointer-events-none fixed inset-x-8 top-40 bottom-8 z-40 flex items-center justify-center rounded-2xl border-2 border-dashed">
            <p className="text-primary text-lg font-semibold">Dépose ici — dossiers et fichiers acceptés</p>
          </div>
        )}

        {loadError && (
          <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300">
            Impossible de charger les fichiers : {loadError}
          </div>
        )}
        {localCount > 0 && (
          <div className="mb-5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                {localCount} fichier{localCount > 1 ? "s sont" : " est"} encore seulement sur cet ordinateur : l&apos;équipe ne {localCount > 1 ? "les" : "le"} voit pas.
              </span>
              <button
                type="button"
                disabled={migrating || !!busy}
                onClick={async () => {
                  setMigrating(true);
                  try {
                    const n = await migrateLocal();
                    if (n) notify(`${n} fichier${n > 1 ? "s" : ""} mis en ligne.`, "success");
                  } finally {
                    setMigrating(false);
                  }
                }}
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {migrating ? "Mise en ligne…" : "Mettre en ligne pour l'équipe"}
              </button>
            </div>
            <ul className="mt-2 divide-y divide-amber-200/70 border-t border-amber-200/70 dark:divide-amber-800/60 dark:border-amber-800/60">
              {localList.map((f) => (
                <li key={f.id} className="flex items-center justify-between gap-3 py-1.5">
                  <span className="min-w-0 truncate">
                    <span className="font-medium">{f.name}</span>
                    <span className="opacity-70">
                      {" "}
                      · {f.folder || "Racine"} · {f.size >= 1024 ** 3 ? `${(f.size / 1024 ** 3).toFixed(1)} Go` : f.size >= 1024 ** 2 ? `${Math.round(f.size / 1024 ** 2)} Mo` : `${Math.max(1, Math.round(f.size / 1024))} Ko`}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={migrating || !!busy}
                    onClick={async () => {
                      const ok = await askConfirm(`« ${f.name} » n'a jamais été mis en ligne : il sera supprimé de ce navigateur. Ton fichier d'origine sur ton ordinateur n'est pas touché.`, {
                        title: "Retirer ce fichier de cet ordinateur ?",
                        confirmLabel: "Supprimer",
                        danger: true,
                      });
                      if (ok) {
                        await deleteFile(f.id);
                        notify(`« ${f.name} » supprimé.`, "success");
                      }
                    }}
                    className="shrink-0 rounded-md px-2 py-1 text-xs font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50 dark:text-amber-200 dark:hover:bg-amber-900/40"
                  >
                    Supprimer
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {busy && (
          <div className="mb-5 flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
            <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
            Envoi en ligne : {busy.done} / {busy.total} fichier{busy.total > 1 ? "s" : ""}
            {busy.pct !== undefined ? ` (${busy.pct} %)` : ""}… ne ferme pas la page.
          </div>
        )}
        {isAtRoot && totalSize > 0 && (
          <p className="text-muted-foreground mb-4 text-xs">
            Espace utilisé : {formatSize(totalSize)}
            {storage === "o2switch" ? " · stockage o2switch (l'espace libre est indiqué dans Paramètres)" : storage === "firestore" ? " sur 1 Go gratuits (Firebase)" : ""}
            {` · jusqu'à ${maxUpload >= 1024 ** 3 ? `${Math.round(maxUpload / 1024 ** 3)} Go` : `${Math.round(maxUpload / 1024 ** 2)} Mo`} par fichier`}
          </p>
        )}

        {/* Root — Data Room cards */}
        {isAtRoot && (
          loading ? (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="bg-muted/50 animate-pulse rounded-xl h-44" />
              ))}
            </div>
          ) : folderMetas.length === 0 ? (
            <div className="border-border rounded-xl border border-dashed py-20 text-center">
              <FolderLock className="mx-auto h-12 w-12 text-gray-300" aria-hidden="true" />
              <p className="text-foreground mt-3 text-sm font-semibold">Aucune Data Room</p>
              {isAdmin ? (
                <button
                  onClick={() => setNewFolderOpen(true)}
                  className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors"
                >
                  <Plus className="h-4 w-4" />
                  Nouvelle Data Room
                </button>
              ) : (
                <p className="text-muted-foreground mt-1 text-sm">Aucun espace documentaire partagé avec vous.</p>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {folderMetas.map((meta, index) => {
                const count = dataRoomCounts.get(meta.name) ?? 0;
                const isPrivate = meta.visibility === "private";
                const accent = ACCENT_GRADIENTS[index % ACCENT_GRADIENTS.length];
                return (
                  <div
                    key={meta.name}
                    className="group bg-card border-border relative overflow-hidden rounded-xl border shadow-sm cursor-pointer hover:shadow-md transition-shadow"
                    onClick={() => navigate(meta.name)}
                  >
                    <div className={`h-1.5 w-full bg-gradient-to-r ${accent}`} />
                    <div className="p-5">
                      <div className="flex items-start justify-between">
                        <div className="rounded-xl bg-orange-50 p-2.5 dark:bg-orange-950/30">
                          <FolderLock className="h-7 w-7 text-orange-500" aria-hidden="true" />
                        </div>
                        <div className="flex gap-1 opacity-0 transition-opacity group-hover:opacity-100" onClick={(e) => e.stopPropagation()}>
                          <button type="button" onClick={() => void downloadFolder(meta.name)} className="rounded-lg p-1.5 hover:bg-muted transition-colors" title="Télécharger tout (zip)">
                            <Download className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                          </button>
                          {isAdmin && (
                            <>
                              <button type="button" onClick={() => { setRenameFolderName(meta.name); setRenameFolderTarget(meta.name); }} className="rounded-lg p-1.5 hover:bg-muted transition-colors" title="Renommer">
                                <Pencil className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                              </button>
                              {confirmDelete === `folder:${meta.name}` ? (
                                <button type="button" onClick={() => { setConfirmDelete(null); void deleteFolder(meta.name); }} className="rounded-lg bg-red-500 px-2 py-1 text-[10px] font-semibold text-white hover:bg-red-600">Confirmer ?</button>
                              ) : (
                                <button type="button" onClick={() => setConfirmDelete(`folder:${meta.name}`)} className="rounded-lg p-1.5 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors" aria-label={`Supprimer ${meta.name}`} title={`Supprimer ${meta.name}`}>
                                  <Trash2 className="h-3.5 w-3.5 text-muted-foreground hover:text-red-500" aria-hidden="true" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                      <h3 className="text-foreground mt-3 font-semibold leading-snug">{meta.name}</h3>
                      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          {count} document{count !== 1 ? "s" : ""}
                        </span>
                        <span>Créé le {formatDate(meta.createdAt)}</span>
                      </div>
                      <div className="border-border mt-4 flex items-center justify-between gap-3 border-t pt-3" onClick={(e) => e.stopPropagation()}>
                        <VisibilitySwitch
                          isPrivate={isPrivate}
                          editable={isAdmin}
                          onChange={(priv) => void setFolderVisibility(meta.name, priv ? "private" : "public")}
                        />
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => setGuestShareFolder(meta)}
                            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs font-medium"
                          >
                            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Partager
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )
        )}

        {/* Inside a Data Room — subfolders + files (+ panneau des accès pour les admins) */}
        {!isAtRoot && (
          <>
          <div className={isAdmin && currentRoomMeta ? "grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]" : ""}>
          <div className="min-w-0 space-y-6">
            {selecting && (
              <div className="border-primary/40 bg-primary/5 sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 shadow-sm backdrop-blur">
                <p className="text-foreground text-sm">
                  <strong>Accès limité de {scopeEdit.editing!.email}</strong> : coche les dossiers et fichiers qu&apos;il peut voir. C&apos;est
                  enregistré tout de suite.
                  <span className="text-muted-foreground ml-2 text-xs">
                    {scopeEdit.sel.paths.length + scopeEdit.sel.fileIds.length} sélectionné{scopeEdit.sel.paths.length + scopeEdit.sel.fileIds.length > 1 ? "s" : ""}
                    {scopeEdit.state === "saving" ? " · enregistrement…" : scopeEdit.state === "saved" ? " · ✓ enregistré" : scopeEdit.state === "error" ? ` · non enregistré : ${scopeEdit.error}` : ""}
                  </span>
                </p>
                <button type="button" onClick={scopeEdit.stop} className="bg-primary text-primary-foreground rounded-lg px-3 py-1.5 text-xs font-semibold hover:opacity-90">
                  Terminé
                </button>
              </div>
            )}
            {/* Subfolders */}
            {subfolders.length > 0 && (
              <div>
                <p className="text-muted-foreground mb-3 text-xs font-semibold uppercase tracking-wide">Sous-dossiers</p>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-3">
                  {subfolders.map((name) => {
                    const subPath = `${currentPath}/${name}`;
                    const count = countUnder(subPath);
                    return (
                      <div
                        key={name}
                        className={
                          "group bg-card flex cursor-pointer items-center gap-3 rounded-xl border p-3 shadow-sm transition-shadow hover:shadow-md " +
                          (selecting && folderState(relToRoom(subPath), scopeEdit.sel).checked ? "border-primary ring-primary/30 ring-2" : "border-border")
                        }
                        onClick={() => navigate(subPath)}
                      >
                        {selecting && (() => {
                          const st = folderState(relToRoom(subPath), scopeEdit.sel);
                          return (
                            <input
                              type="checkbox"
                              checked={st.checked}
                              disabled={st.inherited}
                              onClick={(e) => e.stopPropagation()}
                              onChange={() => scopeEdit.change(toggleFolder(relToRoom(subPath), scopeEdit.sel, roomFiles))}
                              className="h-4 w-4 shrink-0 accent-blue-600"
                              aria-label={`Accès de ${scopeEdit.editing!.email} au dossier ${name}`}
                              title={st.inherited ? "Inclus : le dossier parent est coché" : "Peut voir ce dossier (et tout son contenu)"}
                            />
                          );
                        })()}
                        <div className="shrink-0 rounded-lg bg-blue-50 p-2 dark:bg-blue-950/30">
                          <FolderOpen className="h-5 w-5 text-blue-500" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-foreground line-clamp-2 text-sm font-semibold break-words" title={name}>{name}</p>
                          <p className="text-muted-foreground text-xs">{count} fichier{count !== 1 ? "s" : ""}</p>
                        </div>
                        {isAdmin && currentRoomMeta && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              shareScoped({ paths: [relToRoom(subPath)], fileIds: [] });
                            }}
                            className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                            aria-label={`Partager le dossier ${name}`}
                            title="Partager ce dossier avec une personne extérieure"
                          >
                            <Share2 className="h-4 w-4" aria-hidden="true" />
                            Partager
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Files */}
            {subfolders.length > 0 && filesAtPath.length > 0 && (
              <p className="text-muted-foreground text-xs font-semibold uppercase tracking-wide">Fichiers</p>
            )}

            {!loading && filesAtPath.length === 0 && subfolders.length === 0 ? (
              <div className="border-border rounded-xl border border-dashed py-16 text-center">
                <FileUp className="mx-auto h-10 w-10 text-gray-300" aria-hidden="true" />
                <p className="text-foreground mt-3 text-sm font-semibold">
                  {search ? "Aucun fichier ne correspond à la recherche" : "Ce dossier est vide"}
                </p>
                {!search && (
                  <p className="text-muted-foreground mt-1 text-sm">
                    Dépose des fichiers ou dossiers ici, ou utilise les boutons ci-dessus.
                  </p>
                )}
              </div>
            ) : filesAtPath.length > 0 ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-4">
                {filesAtPath.map((f) => {
                  const Icon = fileIcon(f.mime);
                  return (
                    <div
                      key={f.id}
                      {...hoverPrefetch(f)}
                      className={
                        "group bg-card relative overflow-hidden rounded-xl border shadow-(--shadow-card) " +
                        (selecting && !f.local && fileState({ id: f.id, path: relToRoom(f.folder) }, scopeEdit.sel).checked ? "border-primary ring-primary/30 ring-2" : "border-border")
                      }
                    >
                      {selecting && !f.local && (() => {
                        const st = fileState({ id: f.id, path: relToRoom(f.folder) }, scopeEdit.sel);
                        return (
                          <label
                            className="bg-card/95 absolute top-2 left-2 z-10 flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border shadow-sm"
                            title={st.inherited ? "Inclus : son dossier est coché" : "Peut voir ce fichier"}
                          >
                            <input
                              type="checkbox"
                              checked={st.checked}
                              disabled={st.inherited}
                              onChange={() => scopeEdit.change(toggleFile(f.id, scopeEdit.sel))}
                              className="h-4 w-4 accent-blue-600"
                              aria-label={`Accès de ${scopeEdit.editing!.email} au fichier ${f.name}`}
                            />
                          </label>
                        );
                      })()}
                      <div
                        className="bg-muted flex h-28 cursor-pointer items-center justify-center overflow-hidden"
                        onClick={() => openPreview(f)}
                      >
                        {f.url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={f.url} alt={f.name} className="h-full w-full object-cover" />
                        ) : (
                          <Icon className="h-10 w-10 text-gray-300" aria-hidden="true" />
                        )}
                      </div>
                      <div className="p-3">
                        <p className="text-foreground line-clamp-2 cursor-pointer text-sm font-semibold break-words hover:underline" title={f.name} onClick={() => openPreview(f)}>{f.name}</p>
                        <p className="text-muted-foreground mt-0.5 text-xs">{formatSize(f.size)} — {formatDate(f.createdAt)}</p>
                        {f.local && <p className="mt-0.5 text-[10px] font-medium text-amber-600">Sur cet ordinateur uniquement</p>}
                      </div>
                      {/* Actions du fichier, avec leur nom : visibles au survol (ou au clavier), par-dessus l'aperçu. */}
                      <div
                        className="pointer-events-none absolute inset-0 z-[5] flex cursor-pointer flex-wrap content-center items-center justify-center gap-1.5 bg-white/90 p-2 opacity-0 backdrop-blur-[2px] transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 dark:bg-gray-900/85"
                        onClick={() => openPreview(f)}
                      >
                        {(() => {
                          const act = "inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-1 text-[11px] font-semibold text-gray-700 shadow-sm hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700";
                          const stop = (fn: () => void) => (e: React.MouseEvent) => {
                            e.stopPropagation();
                            fn();
                          };
                          return (
                            <>
                              <button type="button" onClick={stop(() => void openFile(f.id))} className={act} title="Ouvrir le fichier dans un nouvel onglet">
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Ouvrir
                              </button>
                              {isAdmin && currentRoomMeta && !f.local && (
                                <button type="button" onClick={stop(() => shareScoped({ paths: [], fileIds: [f.id] }))} className={act} aria-label={`Partager ${f.name}`} title="Partager ce fichier avec une personne extérieure">
                                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" /> Partager
                                </button>
                              )}
                              <button type="button" onClick={stop(() => { setEditingFile(f); setEditName(f.name); setEditFolder(f.folder); })} className={act} title="Renommer ou déplacer le fichier">
                                <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Renommer
                              </button>
                              <button type="button" onClick={stop(() => void downloadFile(f.id))} className={act} title="Télécharger le fichier sur cet ordinateur">
                                <Download className="h-3.5 w-3.5" aria-hidden="true" /> Télécharger
                              </button>
                              {confirmDelete === f.id ? (
                                <button type="button" onClick={stop(() => { setConfirmDelete(null); void deleteFile(f.id); })} className="inline-flex items-center gap-1 rounded-md bg-red-500 px-2 py-1 text-[11px] font-semibold text-white shadow-sm hover:bg-red-600">
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Confirmer la suppression
                                </button>
                              ) : (
                                <button type="button" onClick={stop(() => setConfirmDelete(f.id))} className={act + " hover:text-red-600"} title="Supprimer le fichier (il part à la corbeille)">
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Supprimer
                                </button>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
          {isAdmin && currentRoomMeta && (
            <AccessPanel
              folder={currentRoomMeta}
              files={roomFiles}
              onAdd={() => {
                setGuestShareScope(undefined);
                setGuestShareFolder(currentRoomMeta);
              }}
              refreshKey={accessRefresh}
              scopeEdit={scopeEdit}
            />
          )}
          </div>
          {/* Journal sous la grille : le panneau des accès (collant) ne peut pas descendre dessus. */}
          {isAdmin && currentRoomMeta && (
            <div className="mt-6">
              <DataRoomQuestions folder={currentRoomMeta} refreshKey={accessRefresh} />
            </div>
          )}
          {isAdmin && currentRoomMeta && (
            <div id="journal-invites" className="mt-6 scroll-mt-4">
              <DataRoomJournal folder={currentRoomMeta} totalFiles={roomFiles.length} refreshKey={accessRefresh} />
            </div>
          )}
          </>
        )}
      </div>

      {journalOpen && isAdmin && currentRoomMeta && (
        <DataRoomJournalModal folder={currentRoomMeta} totalFiles={roomFiles.length} onClose={() => setJournalOpen(false)} />
      )}

      {/* Aperçu du fichier avant téléchargement */}
      {preview && (
        <FilePreview
          key={preview.id}
          name={preview.name}
          mime={preview.mime}
          load={loadPreview}
          streamUrl={preview.local ? undefined : streamPreview}
          onDownload={() => void downloadFile(preview.id)}
          onClose={closePreview}
        />
      )}

      {/* Modale renommer Data Room */}
      {renameFolderTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setRenameFolderTarget(null)}>
          <div className="bg-card w-full max-w-sm rounded-xl p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-foreground mb-4 text-lg font-bold">Renommer la Data Room</h2>
            <form onSubmit={(e) => { e.preventDefault(); void renameFolder(renameFolderTarget, renameFolderName).then(() => setRenameFolderTarget(null)); }}>
              <input autoFocus value={renameFolderName} onChange={(e) => setRenameFolderName(e.target.value)} placeholder="Nouveau nom" className="border-border bg-card text-foreground focus:border-primary/50 focus:ring-primary/20 w-full rounded-lg border px-3 py-2 text-sm focus:ring-2 focus:outline-none" />
              <div className="mt-4 flex justify-end gap-3">
                <button type="button" onClick={() => setRenameFolderTarget(null)} className="border-border bg-card text-foreground hover:bg-muted rounded-lg border px-4 py-2 text-sm font-semibold transition-colors">Annuler</button>
                <button type="submit" className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm font-semibold transition-opacity hover:opacity-90">Renommer</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modale nouvelle Data Room */}
      {newFolderOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setNewFolderOpen(false)}>
          <div className="bg-card w-full max-w-sm rounded-xl p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-foreground mb-4 text-lg font-bold">Nouvelle Data Room</h2>
            <form onSubmit={(e) => { e.preventDefault(); void createFolder(newFolderName).then(() => setNewFolderOpen(false)); }}>
              <input autoFocus value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} placeholder="Nom de la Data Room" className="border-border bg-card text-foreground focus:border-primary/50 focus:ring-primary/20 w-full rounded-lg border px-3 py-2 text-sm focus:ring-2 focus:outline-none" />
              <div className="mt-4 flex justify-end gap-3">
                <button type="button" onClick={() => setNewFolderOpen(false)} className="border-border bg-card text-foreground hover:bg-muted rounded-lg border px-4 py-2 text-sm font-semibold transition-colors">Annuler</button>
                <button type="submit" className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm font-semibold transition-opacity hover:opacity-90">Créer</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modale renommer / déplacer */}
      {editingFile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setEditingFile(null)}>
          <div className="bg-card w-full max-w-sm rounded-xl p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h2 className="text-foreground mb-4 text-lg font-bold">Modifier le fichier</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = editingFile;
                setEditingFile(null);
                void (async () => {
                  if (editName.trim() && editName !== f.name) await renameFile(f.id, editName);
                  if (editFolder !== f.folder) await moveFile(f.id, editFolder);
                })();
              }}
              className="space-y-3"
            >
              <div>
                <label className="text-foreground mb-1 block text-xs font-medium">Nom</label>
                <input autoFocus value={editName} onChange={(e) => setEditName(e.target.value)} className="border-border bg-card text-foreground focus:border-primary/50 w-full rounded-lg border px-3 py-2 text-sm focus:outline-none" />
              </div>
              <div>
                <label className="text-foreground mb-1 block text-xs font-medium">Dossier</label>
                <select value={editFolder} onChange={(e) => setEditFolder(e.target.value)} className="border-border bg-card text-foreground focus:border-primary/50 w-full rounded-lg border px-3 py-2 text-sm focus:outline-none">
                  <option value="">Racine</option>
                  {folders.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setEditingFile(null)} className="border-border bg-card text-foreground hover:bg-muted rounded-lg border px-4 py-2 text-sm font-semibold transition-colors">Annuler</button>
                <button type="submit" className="bg-primary text-primary-foreground rounded-lg px-4 py-2 text-sm font-semibold transition-opacity hover:opacity-90">Enregistrer</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {guestShareFolder && (
        <GuestShareModal
          folderId={guestShareFolder.id}
          folderName={guestShareFolder.name}
          files={roomFiles}
          initialScope={guestShareScope}
          onClose={() => {
            setGuestShareFolder(null);
            setAccessRefresh((n) => n + 1);
          }}
        />
      )}

      {/* Lightbox image */}
      {lightbox?.url && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-8" onClick={() => setLightbox(null)}>
          <button type="button" onClick={() => setLightbox(null)} className="absolute top-4 right-4 rounded-full bg-white/10 p-2 text-white hover:bg-white/20" aria-label="Fermer l'aperçu" title="Fermer l'aperçu"><X className="h-5 w-5" aria-hidden="true" /></button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={lightbox.url} alt={lightbox.name} className="max-h-full max-w-full rounded-lg object-contain" onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </div>
  );
}
