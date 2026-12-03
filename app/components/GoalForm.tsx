"use client";

import { useState } from "react";
import { Trash2, X } from "lucide-react";
import { amountToInput, currentMonth, monthLabel, parseAmount, shiftMonth, type Goal, type GoalInput } from "@/lib/finance";
import { StoreError } from "@/lib/store";

const messageOf = (e: unknown) => (e instanceof StoreError ? e.message : "Não foi possível concluir agora. Tente novamente.");

/** Criar ou editar uma meta (nome, valor e prazo). */
export default function GoalForm({
  editing, onSave, onDelete, onClose,
}: {
  editing: Goal | null;
  onSave: (input: GoalInput) => Promise<void>;
  onDelete: (goal: Goal) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(editing?.name ?? "");
  const [target, setTarget] = useState(editing ? amountToInput(editing.target) : "");
  const [deadline, setDeadline] = useState(editing?.deadline ?? "");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Prazo: do mês atual até 10 anos à frente (e o prazo antigo, se já passou).
  const start = currentMonth();
  const months = Array.from({ length: 120 }, (_, i) => shiftMonth(start, i));
  if (editing?.deadline && editing.deadline < start) months.unshift(editing.deadline);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const value = parseAmount(target);
    if (!name.trim()) { setError("Dê um nome para a meta."); return; }
    if (value === null) { setError("Informe um valor válido maior que zero. Ex.: 5.000,00"); return; }
    run(() => onSave({ name: name.trim(), target: value, deadline: deadline || null }));
  }

  const close = () => { if (!busy) onClose(); };

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <form className="modal" onSubmit={submit} aria-labelledby="goal-form-title">
        <div className="modal-head">
          <div><span className="eyebrow">{editing ? "EDITAR META" : "NOVA META"}</span><h2 id="goal-form-title">{editing ? editing.name : "Criar meta"}</h2></div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={close}><X size={18} /></button>
        </div>

        <label>Nome da meta
          <input autoFocus={!editing} required maxLength={60} value={name} onChange={e => setName(e.target.value)} placeholder="Ex.: Viagem, Reserva de emergência" />
        </label>
        <div className="form-two">
          <label>Quanto quer juntar (R$)
            <input required inputMode="decimal" value={target} onChange={e => { setTarget(e.target.value); setError(""); }} placeholder="0,00" />
          </label>
          <label>Até quando
            <select value={deadline} onChange={e => setDeadline(e.target.value)}>
              <option value="">Sem prazo</option>
              {months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}
            </select>
          </label>
        </div>

        {error && <p className="form-error" role="alert">{error}</p>}

        <button className="primary-button submit-button" type="submit" disabled={busy}>
          {busy && !confirming ? "Salvando..." : editing ? "Salvar alterações" : "Criar meta"}
        </button>

        {editing && !confirming && (
          <button type="button" className="danger-button" onClick={() => { setConfirming(true); setError(""); }} disabled={busy}>
            <Trash2 size={15} /> Excluir meta
          </button>
        )}
        {editing && confirming && (
          <div className="cm-confirm goal-confirm">
            <p>Excluir a meta <b>{editing.name}</b> e todo o histórico dela? Essa ação não pode ser desfeita.</p>
            <div className="cm-confirm-actions">
              <button type="button" className="text-button" onClick={() => setConfirming(false)} disabled={busy}>Cancelar</button>
              <button type="button" className="danger-button" disabled={busy} onClick={() => run(() => onDelete(editing))}>
                <Trash2 size={14} /> {busy ? "Excluindo..." : "Excluir meta"}
              </button>
            </div>
          </div>
        )}
      </form>
    </div>
  );
}
