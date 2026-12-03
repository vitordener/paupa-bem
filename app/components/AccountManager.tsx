"use client";

import { useState } from "react";
import { Check, CreditCard, Landmark, Pencil, Plus, Trash2, X } from "lucide-react";
import { amountToInput, money, parseSignedAmount, type Account, type AccountInput } from "@/lib/finance";
import { StoreError } from "@/lib/store";

const messageOf = (e: unknown) => (e instanceof StoreError ? e.message : "Não foi possível concluir agora. Tente novamente.");
const openingToInput = (v: number) => (v === 0 ? "" : `${v < 0 ? "-" : ""}${amountToInput(Math.abs(v))}`);

type Kind = Account["kind"];
type Draft = { name: string; amount: string; closing: string; due: string };
const EMPTY: Draft = { name: "", amount: "", closing: "", due: "" };

/** Cartão: o valor digitado é "quanto deve" (positivo) e vira saldo negativo. */
function toDraft(a: Account): Draft {
  return {
    name: a.name,
    amount: a.kind === "card" ? openingToInput(-a.opening) : openingToInput(a.opening),
    closing: a.closingDay ? String(a.closingDay) : "",
    due: a.dueDay ? String(a.dueDay) : "",
  };
}

/** Janela para criar, editar e excluir contas, carteiras e cartões de crédito. */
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
  const [kind, setKind] = useState<Kind>("account");
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [edit, setEdit] = useState<Draft>(EMPTY);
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

  function read(k: Kind, d: Draft): AccountInput | null {
    if (!d.name.trim()) { setError(k === "card" ? "Dê um nome para o cartão." : "Dê um nome para a conta."); return null; }
    const value = parseSignedAmount(d.amount);
    if (value === null) { setError(k === "card" ? "Valor devido inválido. Ex.: 1.250,00" : "Saldo inválido. Ex.: 1.250,00 ou -80,00"); return null; }
    if (k === "account") return { name: d.name.trim(), opening: value, kind: k, closingDay: null, dueDay: null };
    const closing = Number(d.closing), due = Number(d.due);
    const okDay = (n: number) => Number.isInteger(n) && n >= 1 && n <= 31;
    if (!okDay(closing) || !okDay(due)) { setError("Informe o dia de fechamento e o de vencimento (1 a 31)."); return null; }
    return { name: d.name.trim(), opening: -value, kind: k, closingDay: closing, dueDay: due };
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const input = read(kind, draft);
    if (input && await run(() => onCreate(input))) setDraft(EMPTY);
  }

  async function save(a: Account) {
    const input = read(a.kind, edit);
    if (input && await run(() => onUpdate(a.id, input))) setEditingId(null);
  }

  const fields = (k: Kind, d: Draft, set: (d: Draft) => void, isEdit: boolean) => (
    <>
      <div className="form-two">
        <label>Nome
          <input autoFocus={isEdit} maxLength={40} value={d.name} onChange={e => set({ ...d, name: e.target.value })}
            placeholder={k === "card" ? "Ex.: Cartão Nubank" : "Ex.: Nubank, Carteira"} />
        </label>
        <label>{k === "card" ? (isEdit ? "Devia antes dos lançamentos (R$)" : "Quanto deve hoje (R$)") : (isEdit ? "Saldo inicial (R$)" : "Saldo de hoje (R$)")}
          <input inputMode="decimal" value={d.amount} onChange={e => set({ ...d, amount: e.target.value })} placeholder="0,00" />
        </label>
      </div>
      {k === "card" && (
        <div className="form-two">
          <label>Fecha todo dia<input type="number" min={1} max={31} value={d.closing} onChange={e => set({ ...d, closing: e.target.value })} placeholder="Ex.: 3" /></label>
          <label>Vence todo dia<input type="number" min={1} max={31} value={d.due} onChange={e => set({ ...d, due: e.target.value })} placeholder="Ex.: 10" /></label>
        </div>
      )}
      <p className="am-hint">
        {k === "card"
          ? isEdit ? "Ajuste se o total devido não bater com o app do banco." : "Some as faturas em aberto (atual e próximas). Depois, lance as compras no cartão e pague a fatura com uma transferência."
          : isEdit ? "Saldo antes dos lançamentos registrados. Ajuste aqui se o saldo não bater com o banco." : "Informe quanto tem na conta hoje. Os próximos lançamentos atualizam o saldo."}
      </p>
    </>
  );

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal category-manager" role="dialog" aria-modal="true" aria-labelledby="am-title">
        <div className="modal-head">
          <div><span className="eyebrow">CONFIGURAÇÕES</span><h2 id="am-title">Contas e cartões</h2></div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={() => !busy && onClose()}><X size={18} /></button>
        </div>

        <form className="am-new" onSubmit={create}>
          <div className="segmented">
            <button type="button" className={kind === "account" ? "selected income-tab" : ""} onClick={() => { setKind("account"); setError(""); }}>Conta ou carteira</button>
            <button type="button" className={kind === "card" ? "selected income-tab" : ""} onClick={() => { setKind("card"); setError(""); }}>Cartão de crédito</button>
          </div>
          {fields(kind, draft, setDraft, false)}
          <button type="submit" className="primary-button" disabled={busy || !draft.name.trim()}><Plus size={16} /> {kind === "card" ? "Adicionar cartão" : "Adicionar conta"}</button>
        </form>

        {error && <p className="form-error" role="alert">{error}</p>}

        {accounts.length === 0 ? <div className="empty">Nenhuma conta ainda.</div> : (
          <ul className="cm-list">
            {accounts.map(a => {
              const count = usage.get(a.id) ?? 0;
              const balance = balances.get(a.id) ?? a.opening;
              const isCard = a.kind === "card";
              return (
                <li key={a.id} className={`cm-row${deletingId === a.id ? " deleting" : ""}${editingId === a.id ? " limiting" : ""}`}>
                  {editingId === a.id ? (
                    <form className="rm-edit" onSubmit={e => { e.preventDefault(); save(a); }}>
                      {fields(a.kind, edit, setEdit, true)}
                      <div className="cm-confirm-actions">
                        <button type="button" className="text-button" onClick={() => setEditingId(null)} disabled={busy}>Cancelar</button>
                        <button type="submit" className="primary-button" disabled={busy}><Check size={14} /> Salvar</button>
                      </div>
                    </form>
                  ) : (
                    <div className="cm-main">
                      <span className={`account-icon${isCard ? " card" : ""}`} aria-hidden="true">{isCard ? <CreditCard size={14} /> : <Landmark size={14} />}</span>
                      <div className="cm-info">
                        <b>{a.name}</b>
                        <span>
                          {isCard
                            ? <>Deve <b className="cm-limit">{money(Math.max(0, -balance))}</b> · fecha dia {a.closingDay}, vence dia {a.dueDay}</>
                            : <>Saldo <b className={`cm-limit${balance < 0 ? " negative-text" : ""}`}>{money(balance)}</b></>}
                          {" · "}{count === 0 ? "sem lançamentos" : `${count} ${count === 1 ? "lançamento" : "lançamentos"}`}
                        </span>
                      </div>
                      <button type="button" className="icon-button" aria-label={`Editar ${a.name}`}
                        onClick={() => { setDeletingId(null); setError(""); setEditingId(a.id); setEdit(toDraft(a)); }}><Pencil size={15} /></button>
                      <button type="button" className="icon-button cm-delete" aria-label={`Excluir ${a.name}`}
                        onClick={() => { setEditingId(null); setError(""); setDeletingId(a.id); }}><Trash2 size={15} /></button>
                    </div>
                  )}
                  {deletingId === a.id && (
                    <div className="cm-confirm">
                      <p>Excluir {isCard ? "o cartão" : "a conta"} <b>{a.name}</b>?{count > 0 && <> {count === 1 ? "O lançamento continua" : `Os ${count} lançamentos continuam`} no histórico, sem conta.</>}</p>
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
