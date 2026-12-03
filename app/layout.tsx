import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "PoupaBem — Sua vida financeira mais leve",
  description: "Organize suas receitas, despesas e objetivos financeiros.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
