import { Sidebar } from "@/components/Sidebar";
import { Header } from "@/components/Header";
import AutomationRunner from "@/components/automation/AutomationRunner";
import MigrationBanner from "@/components/MigrationBanner";
import AuthGate from "@/components/AuthGate";
import SyncBanner from "@/components/SyncBanner";
import SectionGuard from "@/components/SectionGuard";
import type { ReactNode } from "react";

export default function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <AuthGate>
    <div className="bg-surface-page flex h-screen overflow-hidden">
      <AutomationRunner />
      <MigrationBanner />
      <Sidebar />
      <main className="flex flex-1 flex-col overflow-hidden lg:ml-0">
        <Header />
        <SyncBanner />
        <div className="flex-1 overflow-y-auto">
          <div className="h-full">
            <SectionGuard>{children}</SectionGuard>
          </div>
        </div>
      </main>
    </div>
    </AuthGate>
  );
}
