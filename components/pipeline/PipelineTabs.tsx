"use client";

import Link from "next/link";
import { Columns3, TrendingUp } from "lucide-react";

// Les deux pipelines réunis sous une seule entrée du menu (« Pipelines ») : levée de fonds et commercial.
export function PipelineTabs({ active }: { active: "levee" | "commercial" }) {
  const tab = (on: boolean) =>
    `inline-flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${on ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`;
  return (
    <nav aria-label="Pipelines" className="bg-muted/50 mb-3 inline-flex gap-1 rounded-xl p-1">
      <Link href="/investisseurs" aria-current={active === "levee" ? "page" : undefined} className={tab(active === "levee")}>
        <TrendingUp className="h-4 w-4" aria-hidden="true" /> Levée de fonds
      </Link>
      <Link href="/closing" aria-current={active === "commercial" ? "page" : undefined} className={tab(active === "commercial")}>
        <Columns3 className="h-4 w-4" aria-hidden="true" /> Commercial<span className="hidden sm:inline"> (closing)</span>
      </Link>
    </nav>
  );
}
