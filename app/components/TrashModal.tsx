"use client";

import { useState } from "react";
import { RotateCcw, Trash2, X } from "lucide-react";
import { money, type Transaction } from "@/lib/finance";
import { StoreError, TRASH_DAYS, type TrashBatch } from "@/lib/store";

const DAY_MS = 86_400_000;
const dateBR = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const messageOf = (e: unknown) => (e instanceof StoreError ? e.message : "Não foi possível concluir agora. Tente novamente.");

function ageText(deletedAt: string, now: number) {
  const days = Math.floor((now - new Date(deletedAt).getTime()) / DAY_MS);
  const left = TRASH_DAYS - days;
  const when = days <= 0 ? "Excluído hoje" : days === 1 ? "Excluído ontem" : `Excluído há ${days} dias`;
  const until = left <= 1 ? "some amanhã" : `some em ${left} dias`;
  return `${when} · ${until}`;
}

function detail(items: Transaction[], nameOf: (id: string) => string) {
  const first = items[0];
  if (first.installment) return `${items.length} ${items.length === 1 ? "parcela" : "parcelas"} de ${first.installment.total}`;
  if (items.length > 1) return `Dividida em ${items.length} categorias`;
  return nameOf(first.categoryId);
}

/** Lançamentos excluídos nos últimos 30 dias: recuperar ou apagar de vez. */
export default function TrashModal({ trash, nameOf, onRestore, onPurge, onClose }: {
  trash: TrashBatch[];
  nameOf: (id: string) => string;
  onRestore: (batch: string) => Promise<unknown>;
  onPurge: (batch: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<{ batch: string; text: string } | null>(null);
  const [info, setInfo] = useState("");
  const [now] = useState(() => Date.now());

  async function run(batch: string, action: () => Promise<unknown>, done: string) {
    setBusy(batch);
    setError(null);
    setInfo("");
    try {
      await action();
      setInfo(done);
    } catch (e) {
      setError({ batch, text: messageOf(e) });
    } finally {
      setBusy("");
    }
  }

  const close = () => { if (!busy) onClose(); };

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal trash-modal" role="dialog" aria-modal="true" aria-labelledby="trash-title">
        <div className="modal-head">
          <div><span className="eyebrow">LIXEIRA</span><h2 id="trash-title">Lançamentos excluídos</h2></div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={close}><X size={18} /></button>
        </div>
        <p className="trash-lead">Ficam aqui por {TRASH_DAYS} dias. Depois são apagados de vez, junto com a foto do comprovante.</p>

        {trash.length === 0 ? (
          <p className="empty">A lixeira está vazia.</p>
        ) : (
          <ul className="trash-list" aria-label="Itens na lixeira">
            {trash.map(b => {
              const first = b.items[0];
              const total = b.items.reduce((s, t) => s + t.amount, 0);
              return (
                <li key={b.batch} className="trash-item">
                  <div className="trash-info">
                    <b>{first.title}</b>
                    <span>{detail(b.items, nameOf)} · {dateBR(first.date)}</span>
                    <small>{ageText(b.deletedAt, now)}</small>
                    {error?.batch === b.batch && <span className="form-error trash-error" role="alert">{error.text}</span>}
                  </div>
                  <strong className={first.kind === "income" ? "amount-in" : "amount-out"}>{first.kind === "income" ? "+" : "−"}{money(total)}</strong>
                  <div className="trash-actions">
                    <button type="button" className="chip" disabled={!!busy} aria-label={`Recuperar “${first.title}”`}
                      onClick={() => run(b.batch, () => onRestore(b.batch), `“${first.title}” voltou para a lista.`)}>
                      <RotateCcw size={12} /> {busy === b.batch ? "Recuperando..." : "Recuperar"}
                    </button>
                    <button type="button" className="icon-button trash-purge" disabled={!!busy} aria-label={`Excluir de vez “${first.title}”`} title="Excluir de vez"
                      onClick={() => {
                        if (!window.confirm(`Excluir “${first.title}” de vez? Não dá para recuperar depois.`)) return;
                        run(b.batch, () => onPurge(b.batch), `“${first.title}” foi excluído de vez.`);
                      }}>
                      <Trash2 size={14} />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {info && <p className="form-info nt-msg" role="status">{info}</p>}
        {trash.length > 0 && (
          <button type="button" className="danger-button" disabled={!!busy}
            onClick={() => {
              if (!window.confirm(`Esvaziar a lixeira (${trash.length} ${trash.length === 1 ? "item" : "itens"})? Não dá para recuperar depois.`)) return;
              run("all", () => onPurge(null), "Lixeira esvaziada.");
            }}>
            <Trash2 size={15} /> {busy === "all" ? "Esvaziando..." : "Esvaziar lixeira"}
          </button>
        )}
      </div>
    </div>
  );
}
