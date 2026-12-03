"use client";

import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

export type ThemeChoice = "auto" | "light" | "dark";
const KEY = "poupabem-theme";
const ORDER: ThemeChoice[] = ["auto", "light", "dark"];
const LABEL: Record<ThemeChoice, string> = { auto: "Tema automático (igual ao celular)", light: "Tema claro", dark: "Tema escuro" };
/** Cor da barra de status do celular em cada tema. */
const BAR = { light: "#16845a", dark: "#1a1c1b" };

const prefersDark = () => window.matchMedia("(prefers-color-scheme: dark)").matches;

function apply(choice: ThemeChoice) {
  const theme = choice === "auto" ? (prefersDark() ? "dark" : "light") : choice;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BAR[theme]);
}

function readChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark") return v;
  } catch { /* sem armazenamento */ }
  return "auto";
}

/** Script que roda antes da página aparecer, para não piscar o tema claro. */
export const themeInitScript = `(function(){try{var c=localStorage.getItem("${KEY}");var d=c==="dark"||(c!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light";var m=document.querySelector('meta[name="theme-color"]');if(m)m.setAttribute("content",d?"${BAR.dark}":"${BAR.light}")}catch(e){}})()`;

/** Botão que alterna entre automático, claro e escuro. */
export default function ThemeToggle({ className = "icon-button" }: { className?: string }) {
  // null até ler a escolha salva (o script do <head> já aplicou o tema certo).
  const [choice, setChoice] = useState<ThemeChoice | null>(null);

  useEffect(() => { setChoice(readChoice()); }, []);

  useEffect(() => {
    if (!choice) return;
    apply(choice);
    if (choice !== "auto") return;
    // No automático, acompanha quando o celular troca de tema.
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => apply("auto");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [choice]);

  function next() {
    const n = ORDER[(ORDER.indexOf(choice ?? "auto") + 1) % ORDER.length];
    setChoice(n);
    try { if (n === "auto") localStorage.removeItem(KEY); else localStorage.setItem(KEY, n); } catch { /* sem armazenamento */ }
  }

  const shown = choice ?? "auto";
  const Icon = shown === "auto" ? Monitor : shown === "light" ? Sun : Moon;
  return (
    <button type="button" className={className} onClick={next} aria-label={`${LABEL[shown]}. Tocar para trocar.`} title={LABEL[shown]}>
      <Icon size={17} />
    </button>
  );
}
