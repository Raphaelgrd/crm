import { redirect } from "next/navigation";

// L'ancien dossier distributeur est remplacé par l'analyse de marché 360° : les anciens liens y mènent.
export default async function DossierPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const params = new URLSearchParams({ pays: one(q.pays), lang: one(q.lang) === "fr" ? "fr" : "en" });
  if (one(q.pour)) params.set("pour", one(q.pour));
  redirect(`/analyse-360?${params.toString()}`);
}
