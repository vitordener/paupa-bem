"use client";

import { useState } from "react";
import { ArrowDownLeft, ArrowUpRight, Pencil, Trash2, X } from "lucide-react";
import { money, parseAmount, todayLocal, type Goal, type GoalEntry } from "@/lib/finance";
import { StoreError } from "@/lib/store";
import { GoalBar, GoalStatusLine } from "@/app/components/GoalsPanel";

const messageOf = (e: unknown) => (e instanceof StoreError ? e.message : "Não foi possível concluir agora. Tente novamente.");
const formatDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("pt-BR");

/** Uma meta: guardar ou retirar dinheiro e ver o histórico. */
export default function GoalDetail({
  goal, entries, month, onAdd, onDeleteEntry, onEdit, onClose,
}: {
  goal: Goal;
  /** Movimentos desta meta, do mais recente para o mais antigo. */
  entries: GoalEntry[];
  month: string;
  onAdd: (amount: number, date: string) => Promise<void>;
  onDeleteEntry: (entry: GoalEntry) => Promise<void>;
  onEdit: () => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<"in" | "out">("in");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayLocal());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const saved = entries.reduce((s, e) => s + e.amount, 0);
  const ratio = saved / goal.target;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setDone("");
    try {
      await action();
      return true;
    } catch (e) {
      setError(messageOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const value = parseAmount(amount);
    if (value === null) { setError("Informe um valor válido maior que zero. Ex.: 200,00"); return; }
    if (mode === "out" && value > saved + 0.001) { setError(`Você só tem ${money(saved)} guardado nesta meta.`); return; }
    if (await run(() => onAdd(mode === "in" ? value : -value, date))) {
      setAmount("");
      setDone(mode === "in" ? `${money(value)} guardado!` : `${money(value)} retirado.`);
    }
  }

  async function remove(entry: GoalEntry) {
    const what = entry.amount > 0 ? "depósito" : "retirada";
    if (!window.confirm(`Excluir o ${what} de ${money(Math.abs(entry.amount))} em ${formatDate(entry.date)}?`)) return;
    await run(() => onDeleteEntry(entry));
  }

  const close = () => { if (!busy) onClose(); };

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="modal goal-detail" role="dialog" aria-modal="true" aria-labelledby="goal-title">
        <div className="modal-head">
          <div><span className="eyebrow">META</span><h2 id="goal-title">{goal.name}</h2></div>
          <div className="modal-head-actions">
            <button type="button" className="icon-button" aria-label={`Editar meta ${goal.name}`} onClick={() => !busy && onEdit()}><Pencil size={16} /></button>
            <button type="button" className="icon-button" aria-label="Fechar" onClick={close}><X size={18} /></button>
          </div>
        </div>

        <div className="goal-summary">
          <span className="category-line">
            <span><b className="goal-saved">{money(saved)}</b> <span className="budget-of">de {money(goal.target)}</span></span>
            <span className="budget-pct">{Math.floor(ratio * 100)}%</span>
          </span>
          <GoalBar ratio={ratio} reached={saved >= goal.target} />
          <GoalStatusLine goal={goal} saved={saved} month={month} />
        </div>

        <form onSubmit={submit} className="goal-entry-form">
          <div className="segmented">
            <button type="button" className={mode === "in" ? "selected income-tab" : ""} onClick={() => { setMode("in"); setError(""); }}>Guardar</button>
            <button type="button" className={mode === "out" ? "selected expense-tab" : ""} onClick={() => { setMode("out"); setError(""); }} disabled={saved <= 0}>Retirar</button>
          </div>
          <div className="form-two">
            <label>Valor (R$)
              <input inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); setError(""); setDone(""); }} placeholder="0,00" />
            </label>
            <label>Data
              <input type="date" required value={date} onChange={e => setDate(e.target.value)} />
            </label>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
          {done && <p className="goal-done" role="status">{done}</p>}
          <button className="primary-button submit-button" type="submit" disabled={busy}>
            {busy ? "Salvando..." : mode === "in" ? "Guardar na meta" : "Retirar da meta"}
          </button>
        </form>

        <h3 className="goal-history-title">Histórico</h3>
        {entries.length === 0 ? (
          <div className="empty">Nada guardado ainda.</div>
        ) : (
          <ul className="cm-list goal-history">
            {entries.map(e => (
              <li key={e.id} className="cm-row">
                <div className="cm-main">
                  <span className={`rm-icon ${e.amount > 0 ? "income" : "expense"}`} aria-hidden="true">
                    {e.amount > 0 ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}
                  </span>
                  <div className="cm-info"><b>{e.amount > 0 ? "Guardou" : "Retirou"}</b><span>{formatDate(e.date)}</span></div>
                  <strong className={e.amount > 0 ? "amount-in" : "amount-out"}>{e.amount > 0 ? "+" : "−"} {money(Math.abs(e.amount))}</strong>
                  <button type="button" className="icon-button cm-delete" aria-label={`Excluir movimento de ${formatDate(e.date)}`} disabled={busy} onClick={() => remove(e)}><Trash2 size={14} /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
