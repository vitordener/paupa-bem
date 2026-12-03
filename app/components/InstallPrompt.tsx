"use client";

import { useEffect, useState } from "react";
import { Share, Smartphone, X } from "lucide-react";

const DISMISS_KEY = "poupabem-install-dismissed";

/** Evento do Chrome/Android para instalar o app (não está nos tipos padrão do TypeScript). */
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

/**
 * Convite para instalar o PoupaBem na tela inicial.
 * Android/Chrome: botão "Instalar". iPhone (Safari): explica o caminho pelo botão Compartilhar.
 * Some se já estiver instalado ou se a pessoa fechar o aviso.
 */
export default function InstallPrompt() {
  const [event, setEvent] = useState<InstallEvent | null>(null);
  const [ios, setIos] = useState(false);
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    let dismissed = false;
    try { dismissed = localStorage.getItem(DISMISS_KEY) === "1"; } catch { /* sem armazenamento */ }
    if (standalone || dismissed) return;
    const ua = navigator.userAgent;
    const isIos = /iPhone|iPad|iPod/.test(ua) && /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
    setIos(isIos);
    setHidden(!isIos);
    const onPrompt = (e: Event) => { e.preventDefault(); setEvent(e as InstallEvent); setHidden(false); };
    const onInstalled = () => setHidden(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);

  function dismiss() {
    setHidden(true);
    try { localStorage.setItem(DISMISS_KEY, "1"); } catch { /* sem armazenamento */ }
  }

  async function install() {
    if (!event) return;
    await event.prompt();
    const { outcome } = await event.userChoice;
    setEvent(null);
    if (outcome === "accepted") setHidden(true);
  }

  if (hidden || (!event && !ios)) return null;
  return (
    <div className="notice install-prompt" role="region" aria-label="Instalar o app">
      <Smartphone size={17} />
      <span>
        <b>Use o PoupaBem como app.</b>{" "}
        {event ? "Ele fica na tela inicial e abre em tela cheia, pronto para lançar na hora da compra."
          : <>No iPhone, toque em <Share size={12} className="inline-icon" aria-label="Compartilhar" /> <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.</>}
      </span>
      {event && <button type="button" className="primary-button install-button" onClick={install}>Instalar</button>}
      <button type="button" className="link-button notice-close" onClick={dismiss} aria-label="Fechar aviso"><X size={15} /></button>
    </div>
  );
}
