"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Paperclip, Trash2, X } from "lucide-react";
import { compressImage, ReceiptImageError } from "@/lib/receipt";

/** Foto do comprovante no formulário: a já salva, uma nova escolhida agora, ou nenhuma. */
export type ReceiptDraft =
  | { kind: "none" }
  | { kind: "saved"; path: string }
  | { kind: "new"; blob: Blob; preview: string };

export default function ReceiptField({
  value, onChange, getUrl, disabled = false, onError,
}: {
  value: ReceiptDraft;
  onChange: (d: ReceiptDraft) => void;
  getUrl: (path: string) => Promise<string>;
  disabled?: boolean;
  onError: (message: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [savedUrl, setSavedUrl] = useState<{ path: string; url: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  // Carrega a foto já salva (endereço temporário).
  const savedPath = value.kind === "saved" ? value.path : null;
  useEffect(() => {
    if (!savedPath) return;
    let alive = true;
    getUrl(savedPath)
      .then(url => { if (alive) setSavedUrl({ path: savedPath, url }); })
      .catch(() => { if (alive) setSavedUrl({ path: savedPath, url: null }); });
    return () => { alive = false; };
  }, [savedPath, getUrl]);

  // Libera a prévia da foto nova quando ela sai de cena.
  const preview = value.kind === "new" ? value.preview : null;
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const blob = await compressImage(file);
      onChange({ kind: "new", blob, preview: URL.createObjectURL(blob) });
    } catch (e) {
      onError(e instanceof ReceiptImageError ? e.message : "Não foi possível abrir essa imagem.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  const src = value.kind === "new" ? value.preview : savedUrl && savedUrl.path === savedPath ? savedUrl.url : null;
  const loading = value.kind === "saved" && (!savedUrl || savedUrl.path !== savedPath);

  return (
    <div className="receipt-field">
      <input ref={input} type="file" accept="image/*" hidden onChange={e => pick(e.target.files?.[0])} aria-hidden="true" tabIndex={-1} />
      {value.kind === "none" ? (
        <button type="button" className="receipt-add" disabled={disabled || busy} onClick={() => input.current?.click()}>
          <Camera size={15} /> {busy ? "Preparando foto..." : "Anexar foto do comprovante"}
        </button>
      ) : (
        <div className="receipt-item">
          <button type="button" className="receipt-thumb" disabled={!src} onClick={() => setOpen(true)} aria-label="Ver comprovante">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {src ? <img src={src} alt="" /> : <Paperclip size={16} />}
          </button>
          <span className="receipt-text">
            <b>Comprovante</b>
            <small>{loading ? "Carregando..." : value.kind === "new" ? "Foto nova, salva junto com o lançamento" : src ? "Toque na foto para ver" : "Não foi possível carregar a foto"}</small>
          </span>
          <button type="button" className="text-button" disabled={disabled || busy} onClick={() => input.current?.click()}>Trocar</button>
          <button type="button" className="icon-button" disabled={disabled} aria-label="Remover comprovante" onClick={() => onChange({ kind: "none" })}><Trash2 size={14} /></button>
        </div>
      )}
      {open && src && (
        <div className="receipt-viewer" role="dialog" aria-modal="true" aria-label="Comprovante" onMouseDown={e => { if (e.target === e.currentTarget) setOpen(false); }}
          onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } }}>
          <button type="button" className="icon-button receipt-viewer-close" aria-label="Fechar comprovante" autoFocus onClick={() => setOpen(false)}><X size={18} /></button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="Foto do comprovante" />
        </div>
      )}
    </div>
  );
}
