"use client";

import { useState } from "react";
import { Check, Landmark, Pencil, Plus, Trash2, X } from "lucide-react";
import { amountToInput, money, parseSignedAmount, type Account, type AccountInput } from "@/lib/finance";
import { StoreError } from "@/lib/store";

const messageOf = (e: unknown) => (e instanceof StoreError ? e.message : "Não foi possível concluir agora. Tente novamente.");
const openingToInput = (v: number) => (v === 0 ? "" : `${v < 0 ? "-" : ""}${amountToInput(Math.abs(v))}`);

/** Janela para criar, editar e excluir contas/carteiras. */
export default function AccountManager({
  accounts, balances, usage, onCreate, onUpdate, onDelete, onClose,
}: {
  accounts: Account[];
  balances: Map<string, number>;
  /** Quantos lançamentos cada conta tem. */
  usage: Map<string, number>;
  onCreate: (input: AccountInput) => Promise<void>;
  onUpdate: (id: string, input: AccountInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onClose: () => void;
}) {
  const [newName, setNewName] = useState("");
  const [newOpening, setNewOpening] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState({ name: "", opening: "" });
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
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

  function read(name: string, opening: string): AccountInput | null {
    if (!name.trim()) { setError("Dê um nome para a conta."); return null; }
    const value = parseSignedAmount(opening);
    if (value === null) { setError("Saldo inicial inválido. Ex.: 1.250,00 ou -80,00"); return null; }
    return { name: name.trim(), opening: value };
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const input = read(newName, newOpening);
    if (input && await run(() => onCreate(input))) { setNewName(""); setNewOpening(""); }
  }

  async function save(id: string) {
    const input = read(edit.name, edit.opening);
    if (input && await run(() => onUpdate(id, input))) setEditingId(null);
  }

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal category-manager" role="dialog" aria-modal="true" aria-labelledby="am-title">
        <div className="modal-head">
          <div><span className="eyebrow">CONFIGURAÇÕES</span><h2 id="am-title">Contas e carteiras</h2></div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={() => !busy && onClose()}><X size={18} /></button>
        </div>

        <form className="am-new" onSubmit={create}>
          <div className="form-two">
            <label>Nome<input maxLength={40} value={newName} onChange={e => setNewName(e.target.value)} placeholder="Ex.: Nubank, Carteira" /></label>
            <label>Saldo de hoje (R$)<input inputMode="decimal" value={newOpening} onChange={e => setNewOpening(e.target.value)} placeholder="0,00" /></label>
          </div>
          <p className="am-hint">Informe quanto tem na conta hoje. Os próximos lançamentos atualizam o saldo.</p>
          <button type="submit" className="primary-button" disabled={busy || !newName.trim()}><Plus size={16} /> Adicionar conta</button>
        </form>

        {error && <p className="form-error" role="alert">{error}</p>}

        {accounts.length === 0 ? <div className="empty">Nenhuma conta ainda.</div> : (
          <ul className="cm-list">
            {accounts.map(a => {
              const count = usage.get(a.id) ?? 0;
              const balance = balances.get(a.id) ?? a.opening;
              return (
                <li key={a.id} className={`cm-row${deletingId === a.id ? " deleting" : ""}${editingId === a.id ? " limiting" : ""}`}>
                  {editingId === a.id ? (
                    <form className="rm-edit" onSubmit={e => { e.preventDefault(); save(a.id); }}>
                      <div className="form-two">
                        <label>Nome<input autoFocus maxLength={40} value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
                        <label>Saldo inicial (R$)<input inputMode="decimal" value={edit.opening} onChange={e => setEdit({ ...edit, opening: e.target.value })} placeholder="0,00" /></label>
                      </div>
                      <p className="am-hint">Saldo antes dos lançamentos registrados. Ajuste aqui se o saldo não bater com o banco.</p>
                      <div className="cm-confirm-actions">
                        <button type="button" className="text-button" onClick={() => setEditingId(null)} disabled={busy}>Cancelar</button>
                        <button type="submit" className="primary-button" disabled={busy}><Check size={14} /> Salvar</button>
                      </div>
                    </form>
                  ) : (
                    <div className="cm-main">
                      <span className="account-icon" aria-hidden="true"><Landmark size={14} /></span>
                      <div className="cm-info">
                        <b>{a.name}</b>
                        <span>Saldo <b className={`cm-limit${balance < 0 ? " negative-text" : ""}`}>{money(balance)}</b> · {count === 0 ? "sem lançamentos" : `${count} ${count === 1 ? "lançamento" : "lançamentos"}`}</span>
                      </div>
                      <button type="button" className="icon-button" aria-label={`Editar ${a.name}`}
                        onClick={() => { setDeletingId(null); setError(""); setEditingId(a.id); setEdit({ name: a.name, opening: openingToInput(a.opening) }); }}><Pencil size={15} /></button>
                      <button type="button" className="icon-button cm-delete" aria-label={`Excluir ${a.name}`}
                        onClick={() => { setEditingId(null); setError(""); setDeletingId(a.id); }}><Trash2 size={15} /></button>
                    </div>
                  )}
                  {deletingId === a.id && (
                    <div className="cm-confirm">
                      <p>Excluir a conta <b>{a.name}</b>?{count > 0 && <> {count === 1 ? "O lançamento dela continua" : `Os ${count} lançamentos dela continuam`} no histórico, sem conta.</>}</p>
                      <div className="cm-confirm-actions">
                        <button type="button" className="text-button" onClick={() => setDeletingId(null)} disabled={busy}>Cancelar</button>
                        <button type="button" className="danger-button" disabled={busy}
                          onClick={async () => { if (await run(() => onDelete(a.id))) setDeletingId(null); }}>
                          <Trash2 size={14} /> Excluir
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
