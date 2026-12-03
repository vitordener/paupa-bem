import type { MetadataRoute } from "next";

/** Manifesto do app instalável (tela inicial do celular). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "PoupaBem",
    short_name: "PoupaBem",
    description: "Organize suas receitas, despesas, contas e metas.",
    lang: "pt-BR",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f6f8f7",
    theme_color: "#16845a",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
