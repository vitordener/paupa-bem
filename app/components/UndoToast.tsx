"use client";

import { useEffect, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";

/** Aviso no rodapé depois de excluir, com "Desfazer" por alguns segundos. */
export default function UndoToast({ message, seconds, onUndo, onDismiss }: {
  message: string;
  seconds: number;
  onUndo: () => Promise<void>;
  onDismiss: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Sempre a versão mais nova do onDismiss, sem reiniciar o tempo a cada renderização da página.
  const dismiss = useRef(onDismiss);
  useEffect(() => { dismiss.current = onDismiss; });

  // Some sozinho (menos enquanto está desfazendo ou mostrando um erro).
  useEffect(() => {
    if (busy || error) return;
    const timer = window.setTimeout(() => dismiss.current(), seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [busy, error, seconds]);

  async function undo() {
    setBusy(true);
    setError("");
    try {
      await onUndo();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Não foi possível desfazer agora.");
      setBusy(false);
    }
  }

  return (
    <div className={`undo-toast${error ? " has-error" : ""}`} role="status" aria-live="polite">
      <span className="undo-text">{error || message}</span>
      {!error && (
        <button type="button" className="undo-button" onClick={undo} disabled={busy}>
          <RotateCcw size={14} /> {busy ? "Desfazendo..." : "Desfazer"}
        </button>
      )}
      <button type="button" className="undo-close" aria-label="Fechar aviso" onClick={onDismiss} disabled={busy}><X size={15} /></button>
      {!busy && !error && <span className="undo-bar" style={{ animationDuration: `${seconds}s` }} aria-hidden="true" />}
    </div>
  );
}
