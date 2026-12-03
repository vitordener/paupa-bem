"use client";

import { useState } from "react";
import { ArrowDown, Trash2, X } from "lucide-react";
import { amountToInput, parseAmount, type Account, type Transfer, type TransferInput } from "@/lib/finance";
import { StoreError } from "@/lib/store";
import { AccountOptions } from "@/app/components/TransactionModal";

const messageOf = (e: unknown) => (e instanceof StoreError ? e.message : "Não foi possível concluir agora. Tente novamente.");

/** Nova transferência entre contas, ou edição de uma existente. */
export default function TransferModal({
  editing, accounts, defaultFromId, defaultDate, onSave, onDelete, onClose, prefill = null,
}: {
  /** Pagamento de fatura: destino, valor e observação já preenchidos. */
  prefill?: { toId: string; amount: number; note: string } | null;
  editing: Transfer | null;
  accounts: Account[];
  defaultFromId: string | null;
  defaultDate: string;
  onSave: (input: TransferInput) => Promise<void>;
  onDelete: (t: Transfer) => Promise<void>;
  onClose: () => void;
}) {
  // Sai de preferência de uma conta (não de um cartão).
  const firstPlain = accounts.find(a => a.kind === "account" && a.id !== prefill?.toId)?.id;
  const suggested = defaultFromId && defaultFromId !== prefill?.toId && accounts.find(a => a.id === defaultFromId)?.kind === "account" ? defaultFromId : null;
  const initialFrom = editing ? editing.fromId ?? "" : suggested ?? firstPlain ?? accounts[0]?.id ?? "";
  const [fromId, setFromId] = useState(initialFrom);
  const [toId, setToId] = useState(editing ? editing.toId ?? "" : prefill?.toId ?? accounts.find(a => a.id !== initialFrom)?.id ?? "");
  const [amount, setAmount] = useState(editing ? amountToInput(editing.amount) : prefill ? amountToInput(prefill.amount) : "");
  const [date, setDate] = useState(editing?.date ?? defaultDate);
  const [note, setNote] = useState(editing?.note ?? prefill?.note ?? "");
  const [busy, setBusy] = useState<"" | "save" | "delete">("");
  const [error, setError] = useState("");

  function changeFrom(id: string) {
    setFromId(id);
    // Evita origem e destino iguais: troca o destino para outra conta.
    if (id && id === toId) setToId(accounts.find(a => a.id !== id)?.id ?? "");
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const value = parseAmount(amount);
    // Ao editar, um lado pode estar vazio (conta excluída); ao criar, os dois são obrigatórios.
    if (!editing && (!fromId || !toId)) { setError("Escolha as duas contas."); return; }
    if (fromId && fromId === toId) { setError("Escolha contas diferentes."); return; }
    if (value === null) { setError("Informe um valor válido maior que zero. Ex.: 300,00"); return; }
    setBusy("save");
    setError("");
    try {
      await onSave({ id: editing?.id, fromId: fromId || null, toId: toId || null, amount: value, date, note: note || null });
    } catch (err) {
      setError(messageOf(err));
      setBusy("");
    }
  }

  async function remove() {
    if (!editing) return;
    if (!window.confirm("Excluir esta transferência? Os saldos das contas voltam ao que eram.")) return;
    setBusy("delete");
    setError("");
    try {
      await onDelete(editing);
    } catch (err) {
      setError(messageOf(err));
      setBusy("");
    }
  }

  const close = () => { if (!busy) onClose(); };
  const options = (exclude: string) => accounts.filter(a => a.id !== exclude);

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <form className="modal" onSubmit={submit} aria-labelledby="tr-title">
        <div className="modal-head">
          <div><span className="eyebrow">{editing ? "EDITAR TRANSFERÊNCIA" : "TRANSFERÊNCIA"}</span><h2 id="tr-title">{editing ? "Editar transferência" : prefill ? "Pagar fatura" : "Transferir entre contas"}</h2></div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={close}><X size={18} /></button>
        </div>

        <div className="transfer-route">
          <label>De
            <select value={fromId} onChange={e => changeFrom(e.target.value)}>
              {editing && !editing.fromId && <option value="">Conta excluída</option>}
              <AccountOptions accounts={accounts} />
            </select>
          </label>
          <span className="transfer-arrow" aria-hidden="true"><ArrowDown size={15} /></span>
          <label>Para
            <select value={toId} onChange={e => setToId(e.target.value)}>
              {editing && !editing.toId && <option value="">Conta excluída</option>}
              <AccountOptions accounts={options(fromId)} />
            </select>
          </label>
        </div>

        <div className="form-two">
          <label>Valor (R$)
            <input required autoFocus={!editing} inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); setError(""); }} placeholder="0,00" />
          </label>
          <label>Data
            <input type="date" required value={date} onChange={e => setDate(e.target.value)} />
          </label>
        </div>
        <label>Observação (opcional)
          <input maxLength={120} value={note} onChange={e => setNote(e.target.value)} placeholder="Ex.: Saque, guardar na poupança" />
        </label>

        {error && <p className="form-error" role="alert">{error}</p>}

        <button className="primary-button submit-button" type="submit" disabled={!!busy}>
          {busy === "save" ? "Salvando..." : editing ? "Salvar alterações" : prefill ? "Pagar fatura" : "Transferir"}
        </button>
        {editing ? (
          <button type="button" className="danger-button" onClick={remove} disabled={!!busy}>
            <Trash2 size={15} /> {busy === "delete" ? "Excluindo..." : "Excluir transferência"}
          </button>
        ) : (
          <p className="form-note">{prefill
            ? "O pagamento sai da conta e abate a dívida do cartão. Não conta como despesa: as compras já foram contadas."
            : "Transferências mudam o saldo das contas, mas não contam como receita nem despesa."}</p>
        )}
      </form>
    </div>
  );
}
