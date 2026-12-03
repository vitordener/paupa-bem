import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./dark.css";
import PwaSetup from "@/app/components/PwaSetup";
import { themeInitScript } from "@/app/components/ThemeToggle";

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
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        {/* Aplica o tema salvo antes de desenhar a página. */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body>
        {children}
        <PwaSetup />
      </body>
    </html>
  );
}
