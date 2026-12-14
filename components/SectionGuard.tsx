"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Lock } from "lucide-react";
import { usePermissions } from "@/lib/ui/usePermissions";

/** Bloque une page dont la section n'est pas ouverte à la personne (Paramètres → Rôles et permissions). */
export default function SectionGuard({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { loading, can } = usePermissions();
  if (loading) return null;
  if (can(pathname)) return <>{children}</>;
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="border-border bg-card max-w-md rounded-2xl border p-6 text-center shadow-(--shadow-card)">
        <Lock className="text-muted-foreground mx-auto h-8 w-8" aria-hidden="true" />
        <h1 className="text-foreground mt-3 text-lg font-bold">Section non ouverte pour toi</h1>
        <p className="text-muted-foreground mt-1 text-sm">Demande à un admin de te l&apos;ouvrir (Paramètres → Rôles et permissions).</p>
        <Link href="/dashboard" className="bg-primary text-primary-foreground mt-4 inline-block rounded-lg px-4 py-2 text-sm font-semibold">
          Retour au tableau de bord
        </Link>
      </div>
    </div>
  );
}
