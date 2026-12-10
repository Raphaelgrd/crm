import "./globals.css";
import type { ReactNode } from "react";
import { DialogHost } from "@/lib/ui/dialogs";

export const metadata = {
  title: "Netforce",
  description: "Netforce CRM — Gestion de contacts et activité commerciale",
  appleWebApp: {
    capable: true,
    title: "Netforce",
    statusBarStyle: "black-translucent",
  },
};

// Couleur de la barre du navigateur sur téléphone (export « viewport » : Next refuse themeColor dans metadata).
export const viewport = { themeColor: "#1C1917" };

export default function RootLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <html lang="fr">
      <body className="antialiased">
        {children}
        <DialogHost />
      </body>
    </html>
  );
}
