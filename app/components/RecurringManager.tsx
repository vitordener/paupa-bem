"use client";

import { useState } from "react";
import { Check, Pencil, Plus, Repeat, Trash2, X } from "lucide-react";
import {
  amountToInput, money, nextOccurrence, parseAmount, sortCategories,
  type Account, type Category, type RecurringPatch, type RecurringRule,
} from "@/lib/finance";
import { StoreError } from "@/lib/store";
import { AccountOptions } from "@/app/components/TransactionModal";

const messageOf = (e: unknown) => (e instanceof StoreError ? e.message : "Não foi possível concluir agora. Tente novamente.");
const formatDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString("pt-BR");

/** Janela com as regras de lançamentos mensais: editar ou parar de repetir. */
export default function RecurringManager({
  rules, categories, accounts = [], focusId = null, onUpdate, onDelete, onCreate, onClose,
}: {
  accounts?: Account[];
  rules: RecurringRule[];
  categories: Category[];
  /** Abre já editando esta regra. */
  focusId?: string | null;
  onUpdate: (id: string, patch: RecurringPatch) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  /** Abre o formulário de lançamento já com "Repetir todo mês" marcado. */
  onCreate: () => void;
  onClose: () => void;
}) {
  const names = new Map(categories.map(c => [c.id, c.name]));
  const focused = rules.find(r => r.id === focusId) ?? null;
  const [editingId, setEditingId] = useState<string | null>(focused?.id ?? null);
  const [form, setForm] = useState(() => focused ? toForm(focused) : { title: "", amount: "", day: "1", categoryId: "", accountId: "" });
  const accountNames = new Map(accounts.map(a => [a.id, a.name]));
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function toForm(r: RecurringRule) {
    return { title: r.title, amount: amountToInput(r.amount), day: String(r.day), categoryId: r.categoryId, accountId: r.accountId ?? "" };
  }

  const sorted = [...rules].sort((a, b) => (a.kind === b.kind ? a.day - b.day || a.title.localeCompare(b.title) : a.kind === "income" ? -1 : 1));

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

  async function save(rule: RecurringRule) {
    const amount = parseAmount(form.amount);
    const day = Number(form.day);
    if (!form.title.trim()) { setError("Informe uma descrição."); return; }
    if (amount === null) { setError("Informe um valor válido maior que zero. Ex.: 1.500,00"); return; }
    if (!Number.isInteger(day) || day < 1 || day > 31) { setError("O dia precisa ser de 1 a 31."); return; }
    if (await run(() => onUpdate(rule.id, { title: form.title, amount, day, categoryId: form.categoryId, accountId: form.accountId || null }))) setEditingId(null);
  }

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal category-manager" role="dialog" aria-modal="true" aria-labelledby="rm-title">
        <div className="modal-head">
          <div><span className="eyebrow">TODO MÊS</span><h2 id="rm-title">Lançamentos recorrentes</h2></div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={() => !busy && onClose()}><X size={18} /></button>
        </div>

        <p className="rm-intro">O PoupaBem cria estes lançamentos sozinho, no dia de cada mês. Editar uma regra vale para os próximos meses; os lançamentos já criados não mudam.</p>
        <button type="button" className="primary-button rm-new" onClick={onCreate}><Plus size={16} /> Nova recorrência</button>

        {error && <p className="form-error" role="alert">{error}</p>}

        {sorted.length === 0 ? (
          <div className="empty">Nenhum lançamento recorrente ainda.</div>
        ) : (
          <ul className="cm-list">
            {sorted.map(r => {
              const isEditing = editingId === r.id;
              const isStopping = stoppingId === r.id;
              const options = sortCategories(categories.filter(c => c.kind === r.kind));
              return (
                <li key={r.id} className={`cm-row${isStopping ? " deleting" : ""}${isEditing ? " limiting" : ""}`}>
                  {!isEditing ? (
                    <div className="cm-main">
                      <span className={`rm-icon ${r.kind}`} aria-hidden="true"><Repeat size={14} /></span>
                      <div className="cm-info">
                        <b>{r.title}</b>
                        <span>{r.kind === "income" ? "+" : "−"} <b className="cm-limit">{money(r.amount)}</b> · todo dia {r.day} · {names.get(r.categoryId) ?? "Sem categoria"}{r.accountId && accountNames.has(r.accountId) && <> · {accountNames.get(r.accountId)}</>}</span>
                        <span>Próximo: {formatDate(nextOccurrence(r))}</span>
                      </div>
                      <button type="button" className="icon-button" aria-label={`Editar ${r.title}`}
                        onClick={() => { setStoppingId(null); setError(""); setEditingId(r.id); setForm(toForm(r)); }}><Pencil size={15} /></button>
                      <button type="button" className="icon-button cm-delete" aria-label={`Parar de repetir ${r.title}`}
                        onClick={() => { setEditingId(null); setError(""); setStoppingId(r.id); }}><Trash2 size={15} /></button>
                    </div>
                  ) : (
                    <form className="rm-edit" onSubmit={e => { e.preventDefault(); save(r); }}>
                      <label>Descrição<input autoFocus maxLength={120} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} /></label>
                      <div className="form-two">
                        <label>Valor (R$)<input inputMode="decimal" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} /></label>
                        <label>Todo dia<input type="number" min={1} max={31} value={form.day} onChange={e => setForm({ ...form, day: e.target.value })} /></label>
                      </div>
                      <label>Categoria
                        <select value={form.categoryId} onChange={e => setForm({ ...form, categoryId: e.target.value })}>
                          {options.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      </label>
                      {accounts.length > 0 && (
                        <label>Conta
                          <select value={form.accountId} onChange={e => setForm({ ...form, accountId: e.target.value })}>
                            <AccountOptions accounts={accounts} />
                            <option value="">Sem conta</option>
                          </select>
                        </label>
                      )}
                      <div className="cm-confirm-actions">
                        <button type="button" className="text-button" onClick={() => setEditingId(null)} disabled={busy}>Cancelar</button>
                        <button type="submit" className="primary-button" disabled={busy}><Check size={14} /> Salvar</button>
                      </div>
                    </form>
                  )}

                  {isStopping && (
                    <div className="cm-confirm">
                      <p>Parar de repetir <b>{r.title}</b>? Os lançamentos já criados continuam no histórico.</p>
                      <div className="cm-confirm-actions">
                        <button type="button" className="text-button" onClick={() => setStoppingId(null)} disabled={busy}>Cancelar</button>
                        <button type="button" className="danger-button" disabled={busy}
                          onClick={async () => { if (await run(() => onDelete(r.id))) setStoppingId(null); }}>
                          <Trash2 size={14} /> Parar de repetir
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
