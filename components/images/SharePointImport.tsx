"use client";

import { createPortal } from "react-dom";
import { useCallback, useEffect, useState } from "react";
import { ChevronRight, Cloud, File as FileIcon, Film, Folder, Globe2, HardDrive, Image as ImageIcon, Loader2, X } from "lucide-react";
import { authFetch } from "@/lib/rapport";
import type { ImportItem } from "@/lib/imageBank";

// Fenêtre « Importer depuis SharePoint » de la banque d'images : on parcourt les sites et OneDrive
// (avec le compte Microsoft connecté dans le CRM) et on importe un dossier entier ou des fichiers choisis.

interface Entry {
  node: string;
  name: string;
  kind: "site" | "drive" | "folder" | "file";
  size?: number;
  mime?: string;
  childCount?: number;
}
interface Browse {
  configured: boolean;
  connected: boolean;
  account?: string;
  entries?: Entry[];
  error?: string;
}

const MEDIA = /\.(jpe?g|png|gif|webp|bmp|heic|heif|mp4|m4v|mov|webm)$/i;
const isMedia = (e: Entry) => e.kind === "file" && (MEDIA.test(e.name) || /^(image|video)\//.test(e.mime ?? ""));
const isVid = (e: Entry) => /\.(mp4|m4v|mov|webm)$/i.test(e.name) || (e.mime ?? "").startsWith("video/");
const size = (n = 0) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} Go` : n >= 1024 ** 2 ? `${Math.round(n / 1024 ** 2)} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);

async function browse(node: string): Promise<Browse> {
  const r = await authFetch(`/api/sharepoint?node=${encodeURIComponent(node)}`, { cache: "no-store" });
  const j = (await r.json().catch(() => ({}))) as Browse & { error?: string };
  if (!r.ok && !j.error) j.error = `Erreur ${r.status}`;
  return j;
}

async function fetchFile(e: Entry): Promise<File> {
  const r = await authFetch(`/api/sharepoint/file?node=${encodeURIComponent(e.node)}`, { cache: "no-store" });
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `« ${e.name} » illisible (${r.status}).`);
  const blob = await r.blob();
  return new File([blob], e.name, { type: e.mime || blob.type });
}

export function SharePointImport({ onClose, onImport }: { onClose: () => void; onImport: (items: ImportItem[]) => Promise<void> }) {
  const [path, setPath] = useState<{ node: string; name: string }[]>([{ node: "root", name: "SharePoint et OneDrive" }]);
  const [data, setData] = useState<Browse | null>(null);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<string | null>(null);
  const node = path[path.length - 1];

  const load = useCallback(async (n: string) => {
    setLoading(true);
    setPicked(new Set());
    try {
      setData(await browse(n));
    } catch {
      setData({ configured: true, connected: true, error: "SharePoint injoignable." });
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => void load(node.node), [node.node, load]);

  const connect = async () => {
    const r = await authFetch("/api/outlook/connect", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ files: true, back: "/images" }) });
    const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
    if (j.url) window.location.href = j.url;
    else setData((d) => ({ ...(d ?? { configured: false, connected: false }), error: j.error ?? "Connexion impossible." }));
  };

  /** Tous les fichiers image / vidéo d'un dossier et de ses sous-dossiers, avec leur chemin. */
  const collect = async (start: Entry, base: string): Promise<{ e: Entry; dir: string }[]> => {
    const out: { e: Entry; dir: string }[] = [];
    const walk = async (n: string, dir: string, depth: number) => {
      if (depth > 8) return;
      const b = await browse(n);
      if (b.error) throw new Error(b.error);
      for (const e of b.entries ?? []) {
        if (e.kind === "folder") await walk(e.node, `${dir}/${e.name}`, depth + 1);
        else if (isMedia(e)) out.push({ e, dir });
      }
      setProgress(`Recherche des fichiers… ${out.length} trouvé${out.length > 1 ? "s" : ""}`);
    };
    await walk(start.node, base, 0);
    return out;
  };

  /** Télécharge depuis SharePoint par paquets de 8 et les importe au fur et à mesure (mémoire maîtrisée). */
  const run = async (list: { e: Entry; dir: string }[]) => {
    if (!list.length) {
      setProgress("Aucune image ni vidéo ici.");
      return;
    }
    for (let i = 0; i < list.length; i += 8) {
      const batch = list.slice(i, i + 8);
      setProgress(`Import depuis SharePoint : ${Math.min(i + batch.length, list.length)} / ${list.length}…`);
      const items: ImportItem[] = [];
      for (const { e, dir } of batch) {
        try {
          items.push({ file: await fetchFile(e), dir });
        } catch {
          /* fichier illisible : on continue */
        }
      }
      await onImport(items);
    }
    setProgress(null);
    onClose();
  };

  const importFolder = async (e: Entry | null) => {
    try {
      const start = e ?? { node: node.node, name: node.name, kind: "folder" as const };
      setProgress("Recherche des fichiers…");
      await run(await collect(start, start.name));
    } catch (err) {
      setProgress(err instanceof Error ? err.message : "Import impossible.");
    }
  };

  const entries = data?.entries ?? [];
  const inFolder = node.node.startsWith("item:") || node.node.startsWith("drive:");
  const media = entries.filter(isMedia);
  const others = entries.filter((e) => e.kind === "file" && !isMedia(e)).length;

  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4" onClick={() => !progress && onClose()}>
      <div className="bg-card flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="border-border flex items-center justify-between border-b px-5 py-3">
          <h2 className="text-foreground flex items-center gap-2 text-base font-bold">
            <Cloud className="h-5 w-5 text-sky-600" aria-hidden="true" /> Importer depuis SharePoint
          </h2>
          <button type="button" onClick={onClose} disabled={!!progress} className="hover:bg-muted rounded p-1 disabled:opacity-40" aria-label="Fermer" title="Fermer">
            <X className="h-5 w-5 text-gray-400" aria-hidden="true" />
          </button>
        </div>

        {data && !data.connected ? (
          <div className="space-y-3 p-5 text-sm">
            {!data.configured ? (
              <p className="text-foreground">
                L&apos;application Microsoft du CRM n&apos;est pas encore configurée. Suis les étapes de <b>Paramètres → Boîtes mail Outlook</b> (en ajoutant l&apos;autorisation <b>Files.Read.All</b>), puis reviens ici.
              </p>
            ) : (
              <>
                <p className="text-foreground">Connecte ton compte Microsoft une fois, en acceptant la lecture des fichiers : le CRM pourra alors parcourir SharePoint et OneDrive (lecture seule, rien n&apos;est modifié).</p>
                <button type="button" onClick={() => void connect()} className="rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800">
                  Connecter SharePoint
                </button>
              </>
            )}
            {data.error && <p className="text-red-600">{data.error}</p>}
          </div>
        ) : (
          <>
            <nav aria-label="Emplacement SharePoint" className="border-border flex flex-wrap items-center gap-1 border-b px-5 py-2 text-xs">
              {path.map((p, i) => (
                <span key={p.node} className="inline-flex items-center gap-1">
                  {i > 0 && <ChevronRight className="text-muted-foreground h-3.5 w-3.5" aria-hidden="true" />}
                  <button type="button" disabled={!!progress} onClick={() => setPath(path.slice(0, i + 1))} className={`rounded px-1.5 py-0.5 font-semibold ${i === path.length - 1 ? "text-foreground" : "text-muted-foreground hover:bg-muted"}`}>
                    {p.name}
                  </button>
                </span>
              ))}
              {data?.account && <span className="text-muted-foreground ml-auto">via {data.account}</span>}
            </nav>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
              {loading ? (
                <p className="text-muted-foreground flex items-center justify-center gap-2 py-10 text-sm">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Chargement…
                </p>
              ) : data?.error ? (
                <p className="px-3 py-6 text-sm text-red-600">{data.error}</p>
              ) : (
                <ul>
                  {entries
                    .filter((e) => e.kind !== "file" || isMedia(e))
                    .map((e) => {
                      const Icon = e.kind === "site" ? Globe2 : e.kind === "drive" ? HardDrive : e.kind === "folder" ? Folder : isVid(e) ? Film : ImageIcon;
                      return (
                        <li key={e.node} className="hover:bg-muted/60 flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm">
                          {e.kind === "file" && (
                            <input
                              type="checkbox"
                              aria-label={`Choisir ${e.name}`}
                              checked={picked.has(e.node)}
                              onChange={() =>
                                setPicked((s) => {
                                  const n = new Set(s);
                                  if (n.has(e.node)) n.delete(e.node);
                                  else n.add(e.node);
                                  return n;
                                })
                              }
                            />
                          )}
                          <Icon className={`h-4 w-4 shrink-0 ${e.kind === "folder" ? "fill-amber-100 text-amber-500" : "text-muted-foreground"}`} aria-hidden="true" />
                          {e.kind === "file" ? (
                            <span className="text-foreground min-w-0 flex-1 truncate">{e.name}</span>
                          ) : (
                            <button type="button" disabled={!!progress} onClick={() => setPath([...path, { node: e.node, name: e.name }])} className="text-foreground min-w-0 flex-1 truncate text-left font-medium hover:underline">
                              {e.name}
                            </button>
                          )}
                          <span className="text-muted-foreground shrink-0 text-xs">{e.kind === "file" ? size(e.size) : e.kind === "folder" ? `${e.childCount ?? 0} élément${(e.childCount ?? 0) > 1 ? "s" : ""}` : ""}</span>
                          {e.kind === "folder" && (
                            <button type="button" disabled={!!progress} onClick={() => void importFolder(e)} className="shrink-0 rounded-md border border-sky-200 px-2 py-0.5 text-xs font-semibold text-sky-800 hover:bg-sky-50 disabled:opacity-50">
                              Importer ce dossier
                            </button>
                          )}
                        </li>
                      );
                    })}
                  {!entries.length && <li className="text-muted-foreground px-3 py-6 text-center text-sm">Dossier vide.</li>}
                  {others > 0 && (
                    <li className="text-muted-foreground flex items-center gap-2 px-3 py-2 text-xs">
                      <FileIcon className="h-3.5 w-3.5" aria-hidden="true" /> {others} autre{others > 1 ? "s" : ""} fichier{others > 1 ? "s" : ""} (PDF, documents…) non affiché{others > 1 ? "s" : ""}
                    </li>
                  )}
                </ul>
              )}
            </div>
            <div className="border-border flex flex-wrap items-center gap-2 border-t px-5 py-3">
              <span className="text-muted-foreground min-w-0 flex-1 text-xs">{progress ?? (inFolder ? `${media.length} image${media.length > 1 ? "s" : ""} ou vidéo${media.length > 1 ? "s" : ""} dans ce dossier` : "Ouvre un site, puis un dossier.")}</span>
              {picked.size > 0 && (
                <button
                  type="button"
                  disabled={!!progress}
                  onClick={() => void run(entries.filter((e) => picked.has(e.node)).map((e) => ({ e, dir: "" })))}
                  className="rounded-lg border border-sky-300 px-3 py-1.5 text-xs font-semibold text-sky-800 hover:bg-sky-50 disabled:opacity-50"
                >
                  Importer la sélection ({picked.size})
                </button>
              )}
              {inFolder && (
                <button type="button" disabled={!!progress} onClick={() => void importFolder(null)} className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50">
                  {progress ? <Loader2 className="inline h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null} Importer tout ce dossier
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
