"use client";

import { notify } from "@/lib/ui/dialogs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Download, Eye, FileText, Folder, FolderLock, Loader2, MessageCircleQuestion } from "lucide-react";
import { GuestQuestions, type GuestQuestionsHandle } from "@/components/dataroom/GuestQuestions";
import JSZip from "jszip";
import { FilePreview, needsWholeFile, usePreviewPrefetch } from "@/components/dataroom/FilePreview";
import { BlobMemory, PREFETCH_MAX_BYTES, fetchChunks } from "@/lib/chunkFetch";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

interface SharedFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  chunks: number;
  /** Gros fichier : lu et téléchargé par un lien direct (o2switch), pas par morceaux. */
  direct?: boolean;
  path: string;
  createdAt: string;
}

interface ShareData {
  folder: string;
  email: string;
  expiresAt: string;
  /** Seulement certains dossiers ou fichiers de la Data Room. */
  partial?: boolean;
  files: SharedFile[];
  /** Ouverture notée dans le journal : la page y ajoute la durée de la visite. */
  visitId?: string | null;
}

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

/** Espace invité : uniquement la Data Room partagée, en consultation et téléchargement. */
export default function GuestDataRoom({ token }: { token: string }) {
  const [data, setData] = useState<ShareData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<SharedFile | null>(null);
  const [visitId, setVisitId] = useState<string | null>(null);
  const questions = useRef<GuestQuestionsHandle>(null);
  /** Dernier document ouvert : la question porte dessus par défaut. */
  const [lastViewed, setLastViewed] = useState<string | undefined>(undefined);

  useEffect(() => {
    fetch(`/api/partage/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(async (r) => {
        const d = (await r.json()) as ShareData & { error?: string };
        if (!r.ok) throw new Error(d.error || "Lien invalide.");
        setData(d);
        if (d.visitId) setVisitId(d.visitId);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Lien invalide."));
  }, [token]);

  // Les droits peuvent changer pendant la visite (accès limité, élargi ou retiré) : la liste est relue toutes les 30 s.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      fetch(`/api/partage/${encodeURIComponent(token)}?refresh=1`, { cache: "no-store" })
        .then(async (r) => {
          const d = (await r.json()) as ShareData & { error?: string };
          if (!r.ok) {
            setError(d.error || "Accès indisponible.");
            setPreview(null);
            return;
          }
          setData(d);
          // Document retiré du partage : son aperçu se ferme.
          setPreview((cur) => (cur && !d.files.some((f) => f.id === cur.id) ? null : cur));
        })
        .catch(() => {});
    }, 30_000);
    return () => clearInterval(id);
  }, [token]);

  const groups = useMemo(() => {
    const map = new Map<string, SharedFile[]>();
    for (const f of data?.files ?? []) map.set(f.path, [...(map.get(f.path) ?? []), f]);
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b, "fr"));
  }, [data]);

  // Journal d'activité : documents ouverts (avec le temps passé) et téléchargements, visibles par Netforce.
  const track = useCallback(
    async (body: Record<string, unknown>): Promise<string | null> => {
      try {
        const r = await fetch(`/api/partage/${encodeURIComponent(token)}/events`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          keepalive: true,
        });
        return r.ok ? (((await r.json()) as { eventId?: string | null }).eventId ?? null) : null;
      } catch {
        return null;
      }
    },
    [token],
  );
  const viewing = useRef<{ fileId: string; start: number; eventId: Promise<string | null> } | null>(null);
  /** Envoie le temps passé sur le document ouvert (aussi quand l'onglet se ferme : sendBeacon). */
  const flushTime = useCallback(
    (beacon = false) => {
      const v = viewing.current;
      if (!v) return;
      const seconds = Math.round((Date.now() - v.start) / 1000);
      void v.eventId.then((eventId) => {
        if (!eventId) return;
        const body = JSON.stringify({ type: "time", eventId, seconds });
        const url = `/api/partage/${encodeURIComponent(token)}/events`;
        if (beacon && navigator.sendBeacon) navigator.sendBeacon(url, body);
        else void fetch(url, { method: "POST", body, keepalive: true }).catch(() => {});
      });
    },
    [token],
  );
  useEffect(() => {
    if (!preview) return;
    setLastViewed(preview.id);
    viewing.current = { fileId: preview.id, start: Date.now(), eventId: track({ type: "view", fileId: preview.id }) };
    const tick = setInterval(() => flushTime(), 30_000);
    const hide = () => document.visibilityState === "hidden" && flushTime(true);
    const leave = () => flushTime(true);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", leave);
    return () => {
      clearInterval(tick);
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", leave);
      flushTime();
      viewing.current = null;
    };
  }, [preview, track, flushTime]);

  // Durée de la visite : temps passé page affichée (onglet visible), envoyé toutes les 15 s et en quittant la page.
  useEffect(() => {
    if (!visitId) return;
    let total = 0;
    let since = document.visibilityState === "visible" ? Date.now() : 0;
    const url = `/api/partage/${encodeURIComponent(token)}/events`;
    const send = (beacon = false) => {
      const seconds = Math.round((total + (since ? Date.now() - since : 0)) / 1000);
      const body = JSON.stringify({ type: "time", eventId: visitId, seconds });
      if (beacon && navigator.sendBeacon) navigator.sendBeacon(url, body);
      else void fetch(url, { method: "POST", body, keepalive: true }).catch(() => {});
    };
    const onVis = () => {
      if (document.visibilityState === "visible") since = Date.now();
      else {
        if (since) total += Date.now() - since;
        since = 0;
        send(true);
      }
    };
    const leave = () => send(true);
    const tick = setInterval(() => since && send(), 15_000);
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", leave);
    return () => {
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", leave);
    };
  }, [visitId, token]);

  const memory = useRef(new BlobMemory());
  /** Lien signé (1 h) vers un gros fichier du partage. */
  const directUrl = useCallback(
    async (f: SharedFile, d: "attachment" | "inline") => {
      const r = await fetch(`/api/partage/${encodeURIComponent(token)}/url/${f.id}?d=${d}`, { cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!r.ok || !j.url) throw new Error(j.error ?? "Téléchargement impossible.");
      return j.url;
    },
    [token],
  );
  /** Téléchargement : gros fichier → vrai téléchargement du navigateur ; sinon le fichier reconstitué. */
  const download = useCallback(
    async (f: SharedFile) => {
      if (f.direct) {
        const a = document.createElement("a");
        a.href = await directUrl(f, "attachment");
        a.rel = "noopener";
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
      save(await blobOf(f), f.name);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [directUrl],
  );
  const blobOf = useCallback(
    (f: SharedFile): Promise<Blob> =>
      memory.current.get(f.id, f.size, async () => {
        if (f.direct) {
          const r = await fetch(await directUrl(f, "inline"));
          if (!r.ok) throw new Error("Téléchargement impossible.");
          return (await r.blob()).slice(0, f.size, f.mime);
        }
        const parts = await fetchChunks(f.chunks, async (i) => {
          const r = await fetch(`/api/partage/${encodeURIComponent(token)}/files/${f.id}/${i}`, { cache: "no-store" });
          if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error || "Téléchargement impossible.");
          return r.arrayBuffer();
        });
        return new Blob(parts, { type: f.mime }).slice(0, f.size, f.mime);
      }),
    [token],
  );
  /** Survol d'un fichier : téléchargement en avance pour que l'aperçu s'ouvre aussitôt. */
  const prefetch = useCallback(
    (f: SharedFile) => {
      if (f.size <= PREFETCH_MAX_BYTES && needsWholeFile(f.name, f.mime)) void blobOf(f).catch(() => {});
    },
    [blobOf],
  );
  const hoverPrefetch = usePreviewPrefetch<SharedFile>(prefetch);

  const loadPreview = useCallback(async () => {
    if (!preview) throw new Error("fichier introuvable");
    return blobOf(preview);
  }, [preview, blobOf]);
  const closePreview = useCallback(() => setPreview(null), []);
  const streamPreview = useCallback(async () => {
    if (!preview) throw new Error("fichier introuvable");
    return `/api/partage/${encodeURIComponent(token)}/stream/${preview.id}`;
  }, [preview, token]);

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Erreur, réessayez.", "error");
    } finally {
      setBusy(null);
    }
  }

  const save = (blob: Blob, name: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const downloadAll = () =>
    run("zip", async () => {
      if (!data) return;
      void track({ type: "download_all" });
      const zip = new JSZip();
      // Les très gros fichiers ne tiennent pas dans un zip préparé par le navigateur : à télécharger un par un.
      const huge = data.files.filter((f) => f.size > 1024 ** 3);
      for (const f of data.files.filter((x) => x.size <= 1024 ** 3)) zip.file(f.path ? `${f.path}/${f.name}` : f.name, await blobOf(f));
      save(await zip.generateAsync({ type: "blob" }), `${data.folder}.zip`);
      if (huge.length) notify(`Non inclus dans le zip (plus de 1 Go, à télécharger un par un) : ${huge.map((f) => f.name).join(", ")}`);
    });

  return (
    <div className="bg-surface-page min-h-screen">
      <header className="bg-sidebar px-6 py-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/netforce-logo.svg" alt="Netforce" className="h-7 w-auto" />
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        {error ? (
          <div className="bg-card border-border rounded-2xl border p-8 text-center shadow-sm">
            <FolderLock className="mx-auto mb-3 h-10 w-10 text-gray-300" aria-hidden="true" />
            <p className="text-foreground font-semibold">Accès indisponible</p>
            <p className="text-muted-foreground mt-1 text-sm">{error}</p>
          </div>
        ) : !data ? (
          <div className="flex justify-center py-20">
            <Loader2 className="text-primary h-6 w-6 animate-spin" aria-hidden="true" />
          </div>
        ) : (
          <>
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-0">
                <p className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
                  {data.partial ? "Documents partagés · Data Room" : "Data Room partagée"}
                </p>
                <h1 className="text-foreground mt-1 text-2xl font-bold text-balance">{data.folder}</h1>
                <p className="text-muted-foreground mt-1 text-sm">
                  Accès invité de <strong className="text-foreground">{data.email}</strong>, valable jusqu&apos;au {fmtDate(data.expiresAt)}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => questions.current?.askAbout(lastViewed)}
                className="border-border bg-card text-foreground hover:bg-muted inline-flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold"
              >
                <MessageCircleQuestion className="h-4 w-4" aria-hidden="true" />
                Poser une question
              </button>
              {data.files.length > 0 && (
                <button
                  type="button"
                  onClick={() => void downloadAll()}
                  disabled={!!busy}
                  className="bg-primary text-primary-foreground inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold hover:opacity-90 disabled:opacity-50"
                >
                  {busy === "zip" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                  Tout télécharger
                </button>
              )}
              </div>
            </div>

            {data.files.length === 0 ? (
              <p className="bg-card border-border text-muted-foreground rounded-xl border p-6 text-center text-sm">
                Cette Data Room ne contient pas encore de documents.
              </p>
            ) : (
              <div className="space-y-6">
                {groups.map(([path, files]) => (
                  <section key={path || "racine"}>
                    {path && (
                      <h2 className="text-muted-foreground mb-2 flex items-center gap-1.5 text-sm font-semibold">
                        <Folder className="h-4 w-4" aria-hidden="true" />
                        {path}
                      </h2>
                    )}
                    <ul className="bg-card border-border divide-border divide-y overflow-hidden rounded-xl border shadow-sm">
                      {files.map((f) => (
                        <li key={f.id} {...hoverPrefetch(f)} className="flex items-center gap-3 px-4 py-3">
                          <FileText className="text-muted-foreground h-5 w-5 shrink-0" aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <button type="button" onClick={() => setPreview(f)} className="text-foreground block max-w-full truncate text-left text-sm font-medium hover:underline">
                              {f.name}
                            </button>
                            <p className="text-muted-foreground text-xs">{formatSize(f.size)}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setPreview(f)}
                            disabled={!!busy}
                            className="hover:bg-muted inline-flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium disabled:opacity-40"
                            aria-label={`Voir ${f.name}`}
                            title="Voir"
                          >
                            <Eye className="h-4 w-4" aria-hidden="true" />
                            <span className="hidden sm:inline">Voir</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void run(`dl:${f.id}`, async () => {
                                void track({ type: "download", fileId: f.id });
                                await download(f);
                              })
                            }
                            disabled={!!busy}
                            className="hover:bg-muted rounded-lg p-2 disabled:opacity-40"
                            aria-label={`Télécharger ${f.name}`}
                            title="Télécharger"
                          >
                            {busy === `dl:${f.id}` ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
            <GuestQuestions ref={questions} token={token} files={data.files} />
            <p className="text-muted-foreground mt-8 text-center text-xs">
              Documents confidentiels — merci de ne pas transférer ce lien. Les consultations et téléchargements sont enregistrés.
            </p>
          </>
        )}
      </main>
      {preview && (
        <FilePreview
          key={preview.id}
          name={preview.name}
          mime={preview.mime}
          load={loadPreview}
          streamUrl={streamPreview}
          onDownload={() =>
            void run(`dl:${preview.id}`, async () => {
              void track({ type: "download", fileId: preview.id });
              await download(preview);
            })
          }
          onClose={closePreview}
        />
      )}
    </div>
  );
}
