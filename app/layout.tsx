import type { Metadata, Viewport } from "next";
import "./globals.css";
import PwaSetup from "@/app/components/PwaSetup";

export const metadata: Metadata = {
  title: "PoupaBem — Sua vida financeira mais leve",
  description: "Organize suas receitas, despesas e objetivos financeiros.",
  applicationName: "PoupaBem",
  appleWebApp: { capable: true, title: "PoupaBem", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: "#16845a",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR">
      <body>
        {children}
        <PwaSetup />
      </body>
    </html>
  );
}
