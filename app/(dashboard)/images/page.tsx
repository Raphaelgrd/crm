"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckSquare, ChevronRight, Download, Folder, FolderPlus, Home, Images, Pencil, Sparkles, Trash2, X } from "lucide-react";
import { baseName, describeImages, downloadZip, folderOf, moveImages, seedDefaultFolders, useImageBank, useImageFolders, type ImageMeta } from "@/lib/imageBank";
import { ImageDetail, ImageGrid, UploadZone, useImageFilter } from "@/components/images/ImageBank";
import { useCrmUser } from "@/lib/rapport";
import { askConfirm, notify } from "@/lib/ui/dialogs";
import { useAiAllowed } from "@/lib/ui/useAiAllowed";

const DRAG = "application/x-nf-images";
const pretty = (p: string) => p.replace(/\//g, " › ");

export default function ImagesPage() {
  const { images, loading } = useImageBank();
  const folders = useImageFolders(images);
  const { user } = useCrmUser();
  const f = useImageFilter(images);
  const [openId, setOpenId] = useState<string | null>(null);
  const [current, setCurrent] = useState("");
  const [creating, setCreating] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ path: string; name: string } | null>(null);
  const [checked, setChecked] = useState<Set<string> | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [zipping, setZipping] = useState<{ done: number; total: number } | null>(null);
  const [naming, setNaming] = useState<{ done: number; total: number } | null>(null);
  const ai = useAiAllowed();
  // L'IA regarde les images et leur donne un vrai titre, une description et des tags.
  const nameWithAi = async (ids: string[], label: string) => {
    if (!ids.length || naming) return;
    const yes = await askConfirm(
      `L'IA va regarder ${ids.length} image${ids.length > 1 ? "s" : ""} (${label}) et remplacer leur titre et leur description ; les tags existants sont gardés et complétés. Continuer ?`,
    );
    if (!yes) return;
    setNaming({ done: 0, total: ids.length });
    const { ok, failed } = await describeImages(ids, (done, total) => setNaming({ done, total }));
    setNaming(null);
    if (!failed.length) notify(`${ok} image${ok > 1 ? "s titrées et taguées" : " titrée et taguée"}.`, "success");
    else if (!ok) notify(`Aucune image traitée : ${failed[0].error}`, "error");
    else notify(`${ok} image${ok > 1 ? "s" : ""} traitée${ok > 1 ? "s" : ""}, ${failed.length} en échec (${failed[0].error}). Relance pour réessayer.`, "error");
  };
  // Première ouverture : dossiers conseillés créés et images existantes rangées d'après leur nom.
  useEffect(() => {
    if (!loading && user) void seedDefaultFolders(user.uid).then((done) => done && notify("Dossiers de la banque créés, et les images existantes rangées.", "success"));
  }, [loading, user, images.length]);
  const open = images.find((i) => i.id === openId) ?? null;
  const missing = images.filter((i) => !i.description).length;
  const nVid = images.filter((i) => i.kind === "video").length;
  const nImg = images.length - nVid;

  // Recherche ou tag : toute la banque ; sinon, le dossier ouvert.
  const searching = !!(f.query.trim() || f.tag);
  const shown = useMemo(() => (searching ? f.filtered : f.filtered.filter((i) => folderOf(i) === current)), [searching, f.filtered, current]);
  const subfolders = searching ? [] : folders.childrenOf(current);
  const crumbs = current ? current.split("/").map((_, i, a) => a.slice(0, i + 1).join("/")) : [];

  const go = (path: string) => {
    setCurrent(path);
    setChecked(null);
  };

  const dropTarget = (path: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      setDropOn(path);
    },
    onDragLeave: () => setDropOn((d) => (d === path ? null : d)),
    onDrop: async (e: React.DragEvent) => {
      const raw = e.dataTransfer.getData(DRAG);
      setDropOn(null);
      if (!raw) return;
      e.preventDefault();
      const ids = (JSON.parse(raw) as string[]).filter((id) => images.some((i) => i.id === id && folderOf(i) !== path));
      if (!ids.length) return;
      await moveImages(ids, path);
      setChecked(null);
      notify(`${ids.length} image${ids.length > 1 ? "s rangées" : " rangée"} dans « ${path ? baseName(path) : "Banque d'images"} ».`, "success");
    },
  });

  const zip = async (imgs: ImageMeta[], name: string, base: string) => {
    if (!imgs.length) return notify("Aucune image à télécharger.", "info");
    setZipping({ done: 0, total: imgs.length });
    try {
      await downloadZip(imgs, name, base, (done) => setZipping({ done, total: imgs.length }));
    } catch (e) {
      notify(e instanceof Error ? e.message : "Téléchargement impossible.", "error");
    } finally {
      setZipping(null);
    }
  };

  const createFolder = async () => {
    try {
      const path = await folders.create(current, creating ?? "", user?.uid ?? "");
      setCreating(null);
      notify(`Dossier « ${baseName(path)} » créé.`, "success");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Création impossible.", "error");
    }
  };

  const renameFolder = async () => {
    if (!renaming) return;
    const r = renaming;
    setRenaming(null);
    try {
      const target = await folders.rename(r.path, r.name);
      if (current === r.path || current.startsWith(r.path + "/")) setCurrent(target + current.slice(r.path.length));
    } catch (e) {
      notify(e instanceof Error ? e.message : "Renommage impossible.", "error");
    }
  };

  const deleteFolder = async (path: string) => {
    if (folders.countIn(path)) return notify("Le dossier contient des images : déplace-les ou supprime-les d'abord.", "error");
    if (!(await askConfirm(`Le dossier « ${baseName(path)} » (vide) sera supprimé.`, { title: "Supprimer le dossier ?", confirmLabel: "Supprimer", danger: true }))) return;
    await folders.remove(path);
  };

  const selected = checked ? images.filter((i) => checked.has(i.id)) : [];
  const inFolder = images.filter((i) => current === "" || folderOf(i) === current || folderOf(i).startsWith(current + "/"));

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
      <header className="flex flex-col gap-1">
        <h1 className="text-foreground flex items-center gap-2 text-2xl font-bold">
          <Images className="h-6 w-6 text-violet-600" aria-hidden="true" />
          Banque d&apos;images
        </h1>
        <p className="text-muted-foreground text-sm">
          {nImg} image{nImg > 1 ? "s" : ""}
          {nVid > 0 && ` · ${nVid} vidéo${nVid > 1 ? "s" : ""}`} · les images servent aussi dans les modèles d&apos;email{ai && " et pour l'Assistant IA"}
          {ai && missing > 0 && (
            <>
              <span className="text-amber-600"> · {missing} sans description (l&apos;IA ne saura pas quand les utiliser)</span>{" "}
              <button
                type="button"
                disabled={!!naming}
                onClick={() => void nameWithAi(images.filter((i) => !i.description).map((i) => i.id), "celles sans description")}
                className="text-primary font-semibold hover:underline disabled:opacity-50"
              >
                Les décrire avec l&apos;IA
              </button>
            </>
          )}
        </p>
      </header>

      <UploadZone folder={current} onUploaded={(imgs) => imgs.length === 1 && setOpenId(imgs[0].id)} />
      {f.bar}

      {/* Fil d'Ariane + actions */}
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Dossiers" className="flex min-w-0 flex-1 flex-wrap items-center gap-1 text-sm">
          <button
            type="button"
            onClick={() => go("")}
            {...dropTarget("")}
            className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold ${dropOn === "" ? "bg-primary/10 ring-primary ring-2" : "hover:bg-muted"} ${current ? "text-muted-foreground" : "text-foreground"}`}
          >
            <Home className="h-4 w-4" aria-hidden="true" /> Toutes les images
          </button>
          {searching ? (
            <span className="text-muted-foreground px-1 text-xs">· résultats dans tous les dossiers</span>
          ) : (
            crumbs.map((c) => (
              <span key={c} className="inline-flex items-center gap-1">
                <ChevronRight className="text-muted-foreground h-4 w-4" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => go(c)}
                  {...dropTarget(c)}
                  className={`rounded-md px-2 py-1 font-semibold ${dropOn === c ? "bg-primary/10 ring-primary ring-2" : "hover:bg-muted"} ${c === current ? "text-foreground" : "text-muted-foreground"}`}
                >
                  {baseName(c)}
                </button>
              </span>
            ))
          )}
        </nav>
        <div className="flex flex-wrap items-center gap-2">
          {!searching && (
            <button type="button" onClick={() => setCreating("")} className="border-border hover:bg-muted inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold">
              <FolderPlus className="h-4 w-4" aria-hidden="true" /> Nouveau dossier
            </button>
          )}
          <button
            type="button"
            onClick={() => setChecked(checked ? null : new Set())}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${checked ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-muted"}`}
          >
            <CheckSquare className="h-4 w-4" aria-hidden="true" /> {checked ? "Fin de la sélection" : "Sélectionner"}
          </button>
          {ai && (
          <button
            type="button"
            disabled={!!naming || !(searching ? shown : inFolder).length}
            onClick={() =>
              void nameWithAi(
                (searching ? shown : inFolder).map((i) => i.id),
                searching ? "résultats de la recherche" : current ? `dossier « ${baseName(current)} » et ses sous-dossiers` : "toute la banque",
              )
            }
            className="border-border hover:bg-muted inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            title="L'IA regarde chaque image et lui donne un titre, une description et des tags"
          >
            <Sparkles className="h-4 w-4 text-violet-600" aria-hidden="true" /> Titrer et taguer avec l&apos;IA
          </button>
          )}
          {!searching && (
            <button
              type="button"
              disabled={!!zipping || !inFolder.length}
              onClick={() => void zip(inFolder, current ? baseName(current) : "Banque d'images", current)}
              className="border-border hover:bg-muted inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
            >
              <Download className="h-4 w-4" aria-hidden="true" /> {current ? "Télécharger le dossier" : "Tout télécharger"} ({inFolder.length})
            </button>
          )}
        </div>
      </div>

      {naming && (
        <div className="border-border bg-card rounded-lg border px-3 py-2 text-sm" role="status">
          <p>
            L&apos;IA regarde les images : {naming.done} / {naming.total}… Tu peux continuer à travailler, les titres apparaissent au fur et à mesure.
          </p>
          <div className="bg-muted mt-1.5 h-1.5 overflow-hidden rounded-full">
            <div className="h-full bg-violet-500 transition-all" style={{ width: `${Math.round((naming.done / Math.max(1, naming.total)) * 100)}%` }} />
          </div>
        </div>
      )}

      {zipping && (
        <p className="border-border bg-card rounded-lg border px-3 py-2 text-sm">
          Préparation du zip : {zipping.done} / {zipping.total} images…
        </p>
      )}

      {/* Barre de sélection */}
      {checked && (
        <div className="border-primary/30 bg-primary/5 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-sm">
          <span className="font-semibold">
            {checked.size} sélectionnée{checked.size > 1 ? "s" : ""}
          </span>
          <button type="button" onClick={() => setChecked(new Set(shown.map((i) => i.id)))} className="text-primary text-xs font-semibold hover:underline">
            Tout sélectionner ({shown.length})
          </button>
          {checked.size > 0 && (
            <>
              <button
                type="button"
                disabled={!!zipping}
                onClick={() => void zip(selected, current ? baseName(current) : "Images", current)}
                className="bg-primary text-primary-foreground ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60"
              >
                <Download className="h-4 w-4" aria-hidden="true" /> Télécharger ({checked.size})
              </button>
              {ai && (
              <button
                type="button"
                disabled={!!naming}
                onClick={() => void nameWithAi([...checked], "sélection")}
                className="border-border bg-card inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-60"
              >
                <Sparkles className="h-4 w-4 text-violet-600" aria-hidden="true" /> Titrer avec l&apos;IA ({checked.size})
              </button>
              )}
              <select
                aria-label="Déplacer la sélection vers"
                value="__"
                onChange={async (e) => {
                  const to = e.target.value;
                  if (to === "__") return;
                  await moveImages([...checked], to);
                  notify(`${checked.size} image${checked.size > 1 ? "s rangées" : " rangée"} dans « ${to ? baseName(to) : "Banque d'images"} ».`, "success");
                  setChecked(new Set());
                }}
                className="border-border bg-card rounded-lg border px-2 py-1.5 text-xs"
              >
                <option value="__">Déplacer vers…</option>
                <option value="">Racine (aucun dossier)</option>
                {folders.all.map((p) => (
                  <option key={p} value={p}>
                    {pretty(p)}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      )}

      {/* Nouveau dossier */}
      {creating !== null && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void createFolder();
          }}
          className="border-border bg-card flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2"
        >
          <Folder className="h-4 w-4 text-amber-500" aria-hidden="true" />
          <input
            autoFocus
            value={creating}
            onChange={(e) => setCreating(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setCreating(null)}
            placeholder={current ? `Nouveau dossier dans « ${baseName(current)} »` : "Nom du dossier (ex : Salons, Produits, Logos)"}
            className="min-w-0 flex-1 bg-transparent text-sm focus:outline-none"
          />
          <button type="submit" className="bg-primary text-primary-foreground rounded-lg px-3 py-1.5 text-xs font-semibold">
            Créer
          </button>
          <button type="button" onClick={() => setCreating(null)} className="text-muted-foreground hover:bg-muted rounded p-1" aria-label="Annuler" title="Annuler">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </form>
      )}

      {/* Dossiers */}
      {subfolders.length > 0 && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {subfolders.map((p) => (
            <div
              key={p}
              {...dropTarget(p)}
              className={`group bg-card relative flex items-center gap-3 rounded-xl border px-3 py-3 transition-colors ${dropOn === p ? "border-primary bg-primary/5 ring-primary/30 ring-4" : "border-border hover:bg-muted/60"}`}
            >
              <Folder className="h-8 w-8 shrink-0 fill-amber-100 text-amber-500" aria-hidden="true" />
              {renaming?.path === p ? (
                <input
                  autoFocus
                  aria-label="Nouveau nom du dossier"
                  value={renaming.name}
                  onChange={(e) => setRenaming({ path: p, name: e.target.value })}
                  onBlur={() => void renameFolder()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void renameFolder();
                    if (e.key === "Escape") setRenaming(null);
                  }}
                  className="border-border bg-background min-w-0 flex-1 rounded-md border px-2 py-1 text-sm"
                />
              ) : (
                <button type="button" onClick={() => go(p)} className="min-w-0 flex-1 text-left after:absolute after:inset-0">
                  <span className="text-foreground block truncate text-sm font-semibold">{baseName(p)}</span>
                  <span className="text-muted-foreground block text-xs">
                    {folders.countIn(p)} image{folders.countIn(p) > 1 ? "s" : ""}
                  </span>
                </button>
              )}
              {renaming?.path !== p && (
                <span className="bg-card/95 absolute top-1.5 right-1.5 z-10 flex gap-0.5 rounded-md opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                  <button type="button" onClick={() => setRenaming({ path: p, name: baseName(p) })} title="Renommer" aria-label={`Renommer ${baseName(p)}`} className="text-muted-foreground hover:bg-muted rounded p-1">
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <button type="button" onClick={() => void deleteFolder(p)} title="Supprimer" aria-label={`Supprimer ${baseName(p)}`} className="text-muted-foreground rounded p-1 hover:bg-rose-50 hover:text-rose-600">
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {loading ? (
        <p className="text-muted-foreground py-16 text-center text-sm">Chargement…</p>
      ) : shown.length ? (
        <>
          {!checked && !searching && folders.all.length > 0 && <p className="text-muted-foreground text-xs">Astuce : glisse une image sur un dossier pour l&apos;y ranger.</p>}
          <ImageGrid
            images={shown}
            onSelect={(img: ImageMeta) => setOpenId(img.id)}
            checked={checked ?? undefined}
            onCheck={(img) =>
              setChecked((c) => {
                const n = new Set(c ?? []);
                if (n.has(img.id)) n.delete(img.id);
                else n.add(img.id);
                return n;
              })
            }
            showFolder={searching}
            draggable
          />
        </>
      ) : (
        !subfolders.length && (
          <p className="text-muted-foreground py-16 text-center text-sm">
            {searching
              ? "Aucune image ne correspond."
              : !images.length
                ? "Aucune image pour l'instant : dépose tes premiers visuels ci-dessus."
                : current
                  ? "Ce dossier est vide : dépose des images ci-dessus, ou glisse-en ici depuis un autre dossier."
                  : "Aucune image à la racine."}
          </p>
        )
      )}

      {open && <ImageDetail key={open.id} img={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}
