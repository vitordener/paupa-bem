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

/** Como mostrar um lote: um lançamento, parcelas, compra dividida ou vários excluídos juntos. */
function describe(items: Transaction[], nameOf: (id: string) => string) {
  const first = items[0];
  const n = items.length;
  const net = items.reduce((s, t) => s + (t.kind === "income" ? t.amount : -t.amount), 0);
  const amount = { income: net >= 0, value: Math.abs(net) };
  if (n === 1) return { label: first.title, detail: `${nameOf(first.categoryId)} · ${dateBR(first.date)}`, ...amount };
  if (first.installment && items.every(t => t.installment?.group === first.installment!.group)) {
    return { label: first.title, detail: `${n} ${n === 1 ? "parcela" : "parcelas"} de ${first.installment.total} · ${dateBR(first.date)}`, ...amount };
  }
  if (first.split && items.every(t => t.split === first.split)) {
    return { label: first.title, detail: `Dividida em ${n} categorias · ${dateBR(first.date)}`, ...amount };
  }
  const dates = items.map(t => t.date).sort();
  const range = dates[0] === dates[n - 1] ? dateBR(dates[0]) : `${dateBR(dates[0])} a ${dateBR(dates[n - 1])}`;
  return { label: `${first.title} e mais ${n - 1}`, detail: `${n} lançamentos excluídos juntos · ${range}`, ...amount };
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
              const d = describe(b.items, nameOf);
              return (
                <li key={b.batch} className="trash-item">
                  <div className="trash-info">
                    <b>{d.label}</b>
                    <span>{d.detail}</span>
                    <small>{ageText(b.deletedAt, now)}</small>
                    {error?.batch === b.batch && <span className="form-error trash-error" role="alert">{error.text}</span>}
                  </div>
                  <strong className={d.income ? "amount-in" : "amount-out"}>{d.income ? "+" : "−"}{money(d.value)}</strong>
                  <div className="trash-actions">
                    <button type="button" className="chip" disabled={!!busy} aria-label={`Recuperar “${d.label}”`}
                      onClick={() => run(b.batch, () => onRestore(b.batch), `“${d.label}” voltou para a lista.`)}>
                      <RotateCcw size={12} /> {busy === b.batch ? "Recuperando..." : "Recuperar"}
                    </button>
                    <button type="button" className="icon-button trash-purge" disabled={!!busy} aria-label={`Excluir de vez “${d.label}”`} title="Excluir de vez"
                      onClick={() => {
                        if (!window.confirm(`Excluir “${d.label}” de vez? Não dá para recuperar depois.`)) return;
                        run(b.batch, () => onPurge(b.batch), `“${d.label}” foi excluído de vez.`);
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
