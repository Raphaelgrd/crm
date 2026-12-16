import { NextRequest } from "next/server";
import { sectionGuard, aiGuard } from "@/lib/server/permissions";
import { unauthorized, verifyCrmUser } from "@/lib/server/auth";
import { LlmError, chatCompletion } from "@/lib/server/llm";
import { store } from "@/lib/server/store";

// L'IA regarde les images de la banque et leur donne un vrai titre, une description et des tags.

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_IDS = 6;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);

const SYSTEM = `Tu ranges la banque d'images de Netforce, start-up française qui fabrique le G.I.E (Gant à Impulsion Électrique), un gant tactique non létal pour forces de l'ordre, sécurité et défense. Deux modèles : Impact et Flex, en beige ou noir.
On te montre UNE image (ou l'aperçu d'une vidéo). Réponds UNIQUEMENT avec un objet JSON :
{"name":"","description":"","tags":[]}
Règles :
- "name" : titre court et précis en français, 3 à 8 mots, majuscule au premier mot seulement, sans extension de fichier ni date inventée. Décris ce qu'on voit vraiment : « Gant Impact noir porté, vue de profil », « Stand Netforce au salon Milipol », « Logo Netforce blanc sur fond transparent ».
- "description" : une ou deux phrases factuelles (contenu, cadrage, fond, usage possible : site, réseaux sociaux, presse, plaquette).
- "tags" : 4 à 8 mots-clés en minuscules, en français, sans « # ». Réutilise en priorité les tags déjà employés dans la banque (liste fournie) quand ils conviennent, pour garder un vocabulaire cohérent. Pense à : le sujet (gant, logo, équipe, stand, usine, packaging…), le modèle (impact, flex) et la couleur (noir, beige) si on les reconnaît, le contexte (salon, terrain, studio, démonstration), le format (portrait, paysage, détourée) et l'usage (réseaux sociaux, presse, site web).
- N'invente pas de nom de personne, de lieu ou d'événement : utilise ceux qui sont lisibles sur l'image ou donnés dans le nom de fichier / le dossier, sinon reste générique (« une personne », « un salon »).
- Si le nom de fichier ou le dossier donne une information fiable (nom d'un salon, d'une année, d'un produit), sers-t'en.`;

type Meta = { id: string; name?: string; description?: string; tags?: string[]; folder?: string; kind?: string; width?: number; height?: number };

function parse(content: string): { name: string; description: string; tags: string[] } {
  const start = content.indexOf("{");
  const end = content.lastIndexOf("}");
  if (start < 0 || end <= start) throw new LlmError("Réponse illisible.");
  const j = JSON.parse(content.slice(start, end + 1)) as Record<string, unknown>;
  const name = typeof j.name === "string" ? j.name.replace(/\.(jpe?g|png|webp|gif|mp4|mov)$/i, "").trim().slice(0, 90) : "";
  const description = typeof j.description === "string" ? j.description.trim().slice(0, 400) : "";
  const tags = Array.isArray(j.tags)
    ? [...new Set(j.tags.map((t) => String(t).replace(/^#/, "").trim().toLowerCase()).filter((t) => t && t.length <= 30))].slice(0, 8)
    : [];
  if (!name) throw new LlmError("Pas de titre proposé.");
  return { name, description, tags };
}

export async function POST(req: NextRequest) {
  const user = await verifyCrmUser(req);
  if (!user) return unauthorized();
  const noAi = aiGuard(user);
  if (noAi) return noAi;
  const denied = await sectionGuard(user, ["/images"]);
  if (denied) return denied;

  const body = (await req.json().catch(() => ({}))) as { ids?: unknown };
  const ids = (Array.isArray(body.ids) ? body.ids : [])
    .filter((x): x is string => typeof x === "string" && /^img_[a-z0-9]{8,30}$/.test(x))
    .slice(0, MAX_IDS);
  if (!ids.length) return Response.json({ error: "Aucune image." }, { status: 400 });

  const s = await store();
  // Vocabulaire déjà employé : l'IA le réutilise pour que les tags restent cohérents d'une image à l'autre.
  const all = (await s.list("image_bank")) as Meta[];
  const counts = new Map<string, number>();
  for (const m of all) for (const t of m.tags ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
  const vocab = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 80).map(([t]) => t);

  const results = await Promise.all(
    ids.map(async (id) => {
      try {
        const meta = all.find((m) => m.id === id);
        if (!meta) return { id, error: "Image introuvable." };
        const blob = (await s.get("image_blobs", id)) as { mime?: string; data?: string } | null;
        if (!blob?.data || !ALLOWED.has(blob.mime ?? "")) return { id, error: "Format non lisible par l'IA." };
        const hint = [
          `Nom de fichier actuel : ${meta.name || "(aucun)"}`,
          meta.folder ? `Dossier : ${meta.folder}` : "",
          meta.kind === "video" ? "C'est l'aperçu d'une VIDÉO : le titre doit le dire (« Vidéo : … »)." : "",
          meta.width && meta.height ? `Format : ${meta.width}×${meta.height}` : "",
          vocab.length ? `Tags déjà utilisés dans la banque : ${vocab.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        const { content } = await chatCompletion({
          messages: [
            { role: "system", content: SYSTEM },
            { role: "user", content: hint },
          ],
          images: [`data:${blob.mime};base64,${blob.data}`],
          maxTokens: 500,
          temperature: 0.2,
          meta: { email: user.email, feature: "banque-images-titres" },
        });
        const out = parse(content);
        // Les tags ajoutés à la main sont gardés.
        const tags = [...new Set([...(meta.tags ?? []), ...out.tags])].slice(0, 12);
        const patch = { name: out.name, description: out.description || meta.description || "", tags, updatedAt: new Date().toISOString() };
        await s.update("image_bank", id, patch);
        return { id, name: patch.name, description: patch.description, tags };
      } catch (e) {
        return { id, error: e instanceof LlmError ? e.message : "Analyse impossible." };
      }
    }),
  );
  return Response.json({ results });
}
