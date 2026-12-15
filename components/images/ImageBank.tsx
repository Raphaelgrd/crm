"use client";

import { useEffect, useMemo, useState } from "react";
import { SharePointImport } from "./SharePointImport";
import { Check, Cloud, Copy, Download, Folder, ImagePlus, Loader2, Play, Search, Trash2, X } from "lucide-react";
import { downloadImage, isVideo, originalUrl, expandImports, filesFromDrop, filesFromPicker, folderOf, imageSrc, imageUrl, moveImages, prettyName, useImageBank, useImageFolders, type ImageMeta, type ImportItem } from "@/lib/imageBank";
import { notify } from "@/lib/ui/dialogs";
import { useCrmUser } from "@/lib/rapport";

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

export function filterImages(images: ImageMeta[], query: string, tag: string) {
  const q = norm(query.trim());
  return images.filter(
    (i) => (!tag || i.tags.includes(tag)) && (!q || norm(`${i.name} ${i.description} ${i.tags.join(" ")}`).includes(q)),
  );
}

export function allTags(images: ImageMeta[]) {
  const count = new Map<string, number>();
  for (const i of images) for (const t of i.tags) count.set(t, (count.get(t) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
}

/** Zone de dépôt + boutons : importe des images, des dossiers entiers ou des zips (sous-dossiers gardés). */
export function UploadZone({ onUploaded, compact = false, folder = "" }: { onUploaded?: (imgs: ImageMeta[]) => void; compact?: boolean; folder?: string }) {
  const { images, upload } = useImageBank();
  const { user, name, isAdmin } = useCrmUser();
  const [spOpen, setSpOpen] = useState(false);
  const [busy, setBusy] = useState<{ done: number; total: number; label?: string } | null>(null);
  const [error, setError] = useState("");
  const [over, setOver] = useState(false);

  const handle = async (raw: ImportItem[]) => {
    if (!raw.length) return;
    setError("");
    setBusy({ done: 0, total: raw.length, label: "Lecture" });
    let expanded: { images: ImportItem[]; skipped: number };
    try {
      expanded = await expandImports(raw);
    } catch (e) {
      setBusy(null);
      setError(`Lecture impossible : ${e instanceof Error ? e.message : "fichier abîmé"}`);
      return;
    }
    // Déjà dans la banque (même nom, même dossier, même poids) : pas de doublon.
    const known = new Set(images.map((i) => `${folderOf(i)}|${i.name}|${i.sourceSize ?? i.original?.size ?? i.size}`));
    const todo = expanded.images.filter((it) => {
      const dest = [folder, it.dir].filter(Boolean).join("/");
      return !known.has(`${dest}|${prettyName(it.file.name)}|${it.file.size}`);
    });
    const dupes = expanded.images.length - todo.length;
    setBusy({ done: 0, total: todo.length });
    const added: ImageMeta[] = [];
    const failed: string[] = [];
    for (const it of todo) {
      try {
        added.push(await upload(it.file, { uid: user?.uid ?? "", name }, { folder: [folder, it.dir].filter(Boolean).join("/") }));
      } catch (e) {
        failed.push(`${it.file.name} (${e instanceof Error ? e.message : "échec"})`);
      }
      setBusy((b) => (b ? { ...b, done: b.done + 1 } : b));
    }
    setBusy(null);
    if (failed.length) setError(`Non importées : ${failed.slice(0, 5).join(", ")}${failed.length > 5 ? ` et ${failed.length - 5} autres` : ""}`);
    if (raw.length > 1 || expanded.skipped || dupes) {
      const parts = [`${added.length} image${added.length > 1 ? "s" : ""} importée${added.length > 1 ? "s" : ""}`];
      if (dupes) parts.push(`${dupes} déjà dans la banque`);
      if (expanded.skipped) parts.push(`${expanded.skipped} fichier${expanded.skipped > 1 ? "s" : ""} ignoré${expanded.skipped > 1 ? "s" : ""} (pas des images)`);
      notify(parts.join(" · "), added.length ? "success" : "info");
    }
    if (added.length) onUploaded?.(added);
  };

  const pickFolder = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    (input as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true;
    input.style.display = "none";
    input.onchange = () => {
      if (input.files) void handle(filesFromPicker(input.files));
      input.remove();
    };
    // Rattaché à la page : certains navigateurs n'ouvrent pas le choix de fichiers pour un champ détaché.
    document.body.appendChild(input);
    input.click();
  };

  return (
    <div>
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (e.dataTransfer.types.includes("application/x-nf-images")) return;
          void filesFromDrop(e.dataTransfer).then(handle, () => setError("Lecture du dossier impossible."));
        }}
        className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed text-center transition-colors ${compact ? "px-4 py-4" : "px-6 py-8"} ${over ? "border-primary bg-primary/5" : "border-border hover:bg-muted/50"}`}
      >
        {busy ? (
          <Loader2 className="text-primary h-6 w-6 animate-spin" aria-hidden="true" />
        ) : (
          <ImagePlus className="text-muted-foreground h-6 w-6" aria-hidden="true" />
        )}
        <span className="text-foreground text-sm font-semibold">
          {busy
            ? busy.label
              ? "Lecture des fichiers…"
              : `Import ${busy.done}/${busy.total}…`
            : folder
              ? `Dépose ici des images, des vidéos, un dossier ou un zip (dans « ${folder.split("/").pop()} »)`
              : "Dépose ici des images, des vidéos, un dossier entier ou un zip"}
        </span>
        {!compact && !busy && (
          <span className="text-muted-foreground text-xs">Les sous-dossiers sont gardés · JPG, PNG, WebP, MP4, MOV · original pleine qualité gardé</span>
        )}
        <input
          type="file"
          accept="image/*,video/*,.zip,application/zip"
          multiple
          className="sr-only"
          onChange={(e) => {
            if (e.target.files) void handle([...e.target.files].map((file) => ({ file, dir: "" })));
            e.target.value = "";
          }}
        />
      </label>
      {!compact && (
        <p className="text-muted-foreground mt-1.5 text-center text-xs">
          ou{" "}
          <button type="button" onClick={pickFolder} disabled={!!busy} className="text-primary font-semibold hover:underline disabled:opacity-50">
            importer un dossier entier depuis l&apos;ordinateur
          </button>
          {isAdmin && (
            <>
              {" "}ou{" "}
              <button type="button" onClick={() => setSpOpen(true)} disabled={!!busy} className="inline-flex items-center gap-1 font-semibold text-sky-700 hover:underline disabled:opacity-50">
                <Cloud className="h-3.5 w-3.5" aria-hidden="true" /> importer depuis SharePoint
              </button>
            </>
          )}
        </p>
      )}
      {spOpen && <SharePointImport onClose={() => setSpOpen(false)} onImport={handle} />}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}

export function ImageGrid({
  images,
  onSelect,
  selectedId,
  checked,
  onCheck,
  showFolder = false,
  draggable = false,
}: {
  images: ImageMeta[];
  onSelect: (img: ImageMeta) => void;
  selectedId?: string;
  /** Sélection multiple : cases à cocher sur les vignettes. */
  checked?: Set<string>;
  onCheck?: (img: ImageMeta) => void;
  /** Résultats de recherche : affiche le dossier de chaque image. */
  showFolder?: boolean;
  /** Glisser une image sur un dossier pour l'y ranger. */
  draggable?: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {images.map((img) => (
        <button
          key={img.id}
          type="button"
          draggable={draggable}
          onDragStart={(e) => {
            const ids = checked?.has(img.id) ? [...checked] : [img.id];
            e.dataTransfer.setData("application/x-nf-images", JSON.stringify(ids));
            e.dataTransfer.effectAllowed = "move";
          }}
          onClick={() => (checked && onCheck ? onCheck(img) : onSelect(img))}
          aria-pressed={checked ? checked.has(img.id) : undefined}
          className={`group bg-card overflow-hidden rounded-xl border text-left transition-all hover:-translate-y-0.5 hover:shadow-md ${selectedId === img.id || checked?.has(img.id) ? "border-primary ring-primary/30 ring-4" : "border-border"}`}
        >
          <div className="bg-muted relative aspect-[4/3] overflow-hidden">
            {checked && (
              <span className={`absolute top-2 right-2 z-10 flex h-5 w-5 items-center justify-center rounded border-2 ${checked.has(img.id) ? "border-primary bg-primary text-white" : "border-white bg-black/20"}`}>
                {checked.has(img.id) && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
              </span>
            )}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={imageSrc(img.id)} alt={img.description || img.name} loading="lazy" className="h-full w-full object-cover transition-transform group-hover:scale-105" />
            {isVideo(img) && (
              <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white">
                <Play className="h-3 w-3 fill-white" aria-hidden="true" /> {img.duration ? `${Math.floor(img.duration / 60)}:${String(img.duration % 60).padStart(2, "0")}` : "Vidéo"}
              </span>
            )}
            {!img.description && (
              <span className="absolute top-2 left-2 rounded bg-amber-500/90 px-1.5 py-0.5 text-[10px] font-bold text-white">
                Sans description
              </span>
            )}
          </div>
          <div className="px-3 py-2">
            <p className="text-foreground truncate text-xs font-semibold">{img.name}</p>
            <p className="text-muted-foreground truncate text-[11px]">
              {showFolder && folderOf(img) ? `${folderOf(img).replace(/\//g, " › ")} · ` : ""}
              {img.tags.length ? img.tags.map((t) => `#${t}`).join(" ") : `${img.width}×${img.height}`}
            </p>
          </div>
        </button>
      ))}
    </div>
  );
}

function SearchBar({ query, setQuery, tag, setTag, tags }: { query: string; setQuery: (v: string) => void; tag: string; setTag: (v: string) => void; tags: string[] }) {
  return (
    <div className="space-y-2">
      <div className="border-border bg-card flex items-center gap-2 rounded-lg border px-3 py-2">
        <Search className="text-muted-foreground h-4 w-4" aria-hidden="true" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Chercher par nom, description ou tag…"
          className="min-w-0 flex-1 bg-transparent text-sm focus:outline-none"
        />
      </div>
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {tags.slice(0, 20).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTag(tag === t ? "" : t)}
              className={`rounded-full border px-2.5 py-0.5 text-xs ${tag === t ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:bg-muted"}`}
            >
              #{t}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function useImageFilter(images: ImageMeta[]) {
  const [query, setQuery] = useState("");
  const [tag, setTag] = useState("");
  const tags = useMemo(() => allTags(images), [images]);
  const filtered = useMemo(() => filterImages(images, query, tag), [images, query, tag]);
  return { query, setQuery, tag, setTag, tags, filtered, bar: <SearchBar query={query} setQuery={setQuery} tag={tag} setTag={setTag} tags={tags} /> };
}

/** Fenêtre de choix d'une image (éditeur de modèles d'email). */
export function ImageBankPicker({ onClose, onPick }: { onClose: () => void; onPick: (img: ImageMeta) => void }) {
  const { images: all, loading } = useImageBank();
  // Un email n'affiche pas de vidéo : seulement les images.
  const images = useMemo(() => all.filter((i) => !isVideo(i)), [all]);
  const f = useImageFilter(images);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-card flex max-h-[85vh] w-full max-w-4xl flex-col rounded-xl shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="border-border flex items-center justify-between border-b px-6 py-4">
          <h2 className="text-foreground text-lg font-bold">Banque d&apos;images</h2>
          <button type="button" onClick={onClose} className="hover:bg-muted rounded p-1" aria-label="Fermer" title="Fermer">
            <X className="h-5 w-5 text-gray-400" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
          <UploadZone compact onUploaded={(imgs) => imgs.length === 1 && onPick(imgs[0])} />
          {f.bar}
          {loading ? (
            <p className="text-muted-foreground py-10 text-center text-sm">Chargement…</p>
          ) : f.filtered.length ? (
            <ImageGrid images={f.filtered} onSelect={onPick} />
          ) : (
            <p className="text-muted-foreground py-10 text-center text-sm">Aucune image.</p>
          )}
        </div>
      </div>
    </div>
  );
}

/** Panneau de détail : nom, description pour l'IA, tags, lien public, suppression. */
export function ImageDetail({ img, onClose }: { img: ImageMeta; onClose: () => void }) {
  const { images, update, remove } = useImageBank();
  const folders = useImageFolders(images);
  const { user, isAdmin } = useCrmUser();
  const [downloading, setDownloading] = useState(false);
  const [name, setName] = useState(img.name);
  const [description, setDescription] = useState(img.description);
  const [tagInput, setTagInput] = useState(img.tags.join(", "));
  const [copied, setCopied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const canDelete = isAdmin || img.uploadedBy === user?.uid;

  const save = (patch: Parameters<typeof update>[1]) => void update(img.id, patch);
  const parseTags = (s: string) =>
    [...new Set(s.split(/[,#\s]+/).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 15);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <aside className="bg-card border-border flex h-full w-full max-w-md flex-col border-l shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="border-border flex items-center justify-between border-b px-5 py-3">
          <span className="text-muted-foreground text-xs">
            {img.original
              ? `Original ${img.original.width}×${img.original.height} · ${img.original.size >= 1024 ** 2 ? `${(img.original.size / 1024 ** 2).toFixed(1).replace(".", ",")} Mo` : `${Math.round(img.original.size / 1024)} Ko`}`
              : `${img.width}×${img.height} · ${Math.round(img.size / 1024)} Ko`}{" "}
            · ajoutée par {img.uploadedByName || "?"}
          </span>
          <button type="button" onClick={onClose} className="hover:bg-muted rounded p-1" aria-label="Fermer" title="Fermer">
            <X className="h-5 w-5 text-gray-400" aria-hidden="true" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {isVideo(img) ? (
            <VideoPlayer img={img} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageSrc(img.id)} alt={description || name} className="bg-muted w-full rounded-lg object-contain" />
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={downloading}
              onClick={async () => {
                setDownloading(true);
                try {
                  await downloadImage(img);
                } catch (e) {
                  notify(e instanceof Error ? e.message : "Téléchargement impossible.", "error");
                } finally {
                  setDownloading(false);
                }
              }}
              className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" /> {downloading ? "Téléchargement…" : "Télécharger"}
            </button>
            <span className="text-muted-foreground text-[11px]">{img.original ? "pleine qualité" : "version de la banque (pas d'original)"}</span>
            <label className="text-muted-foreground ml-auto inline-flex items-center gap-1.5 text-xs">
              <Folder className="h-3.5 w-3.5" aria-hidden="true" />
              <select
                aria-label="Dossier de l'image"
                value={folderOf(img)}
                onChange={(e) => void moveImages([img.id], e.target.value).then(() => notify(e.target.value ? `Rangée dans « ${e.target.value} ».` : "Rangée à la racine.", "success"))}
                className="border-border bg-card text-foreground max-w-48 rounded-lg border px-2 py-1 text-xs"
              >
                <option value="">Racine (aucun dossier)</option>
                {folders.all.map((p) => (
                  <option key={p} value={p}>
                    {p.replace(/\//g, " › ")}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div>
            <label className="text-muted-foreground mb-1 block text-[11px] font-semibold uppercase">Nom</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => name.trim() && name !== img.name && save({ name: name.trim() })}
              className="border-border bg-card w-full rounded-lg border px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-muted-foreground mb-1 block text-[11px] font-semibold uppercase">Description (lue par l&apos;IA)</label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={() => description !== img.description && save({ description: description.trim() })}
              rows={3}
              placeholder="Ex : gant Impact noir porté par un policier en intervention, fond sombre, idéal en bannière"
              className="border-border bg-card w-full resize-y rounded-lg border px-3 py-2 text-sm"
            />
            <p className="text-muted-foreground mt-1 text-[11px]">Plus elle est précise, mieux l&apos;IA choisira cette image pour tes emails.</p>
          </div>
          <div>
            <label className="text-muted-foreground mb-1 block text-[11px] font-semibold uppercase">Tags</label>
            <input
              value={tagInput}
              onChange={(e) => setTagInput(e.target.value)}
              onBlur={() => save({ tags: parseTags(tagInput) })}
              placeholder="produit, impact, bannière, salon…"
              className="border-border bg-card w-full rounded-lg border px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-muted-foreground mb-1 block text-[11px] font-semibold uppercase">Lien public</label>
            <div className="flex gap-2">
              <input readOnly value={imageUrl(img.id)} className="border-border bg-muted min-w-0 flex-1 rounded-lg border px-3 py-2 text-xs" />
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(imageUrl(img.id));
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }}
                className="border-border hover:bg-muted inline-flex items-center gap-1 rounded-lg border px-3 text-xs"
              >
                {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                {copied ? "Copié" : "Copier"}
              </button>
            </div>
          </div>
        </div>
        {canDelete && (
          <div className="border-border flex justify-end border-t px-5 py-3">
            {confirm ? (
              <button
                type="button"
                onClick={async () => {
                  await remove(img.id);
                  onClose();
                }}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Confirmer : les emails qui l&apos;utilisent ne l&apos;afficheront plus
              </button>
            ) : (
              <button type="button" onClick={() => setConfirm(true)} className="text-muted-foreground inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs hover:bg-rose-50 hover:text-rose-600">
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Supprimer
              </button>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

/** Lecture d'une vidéo de la banque : lien signé vers l'original sur o2switch (lecture progressive). */
function VideoPlayer({ img }: { img: ImageMeta }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    originalUrl(img, "inline").then(
      (u) => live && setSrc(u),
      (e) => live && setError(e instanceof Error ? e.message : "Vidéo indisponible."),
    );
    return () => {
      live = false;
    };
  }, [img]);
  if (error) return <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>;
  // eslint-disable-next-line jsx-a11y/media-has-caption
  return <video controls playsInline preload="metadata" poster={imageSrc(img.id)} src={src ?? undefined} className="w-full rounded-lg bg-black" />;
}
