"use client";

import { useState } from "react";
import { Check, Gauge, Pencil, Plus, Trash2, X } from "lucide-react";
import { amountToInput, money, parseAmount, sortCategories, type Category, type CategoryPatch, type Kind, type RecurringRule, type Transaction } from "@/lib/finance";
import { StoreError } from "@/lib/store";

const messageOf = (e: unknown) => (e instanceof StoreError ? e.message : "Não foi possível concluir agora. Tente novamente.");
const plural = (n: number) => `${n} ${n === 1 ? "lançamento" : "lançamentos"}`;

/** Janela para criar, renomear e excluir categorias. */
export default function CategoryManager({
  categories, transactions, recurring = [], onCreate, onUpdate, onDelete, onClose, initialLimitFor = null,
}: {
  categories: Category[];
  transactions: Transaction[];
  recurring?: RecurringRule[];
  onCreate: (name: string, kind: Kind) => Promise<Category>;
  onUpdate: (id: string, patch: CategoryPatch) => Promise<void>;
  onDelete: (id: string, moveTo: string | null) => Promise<void>;
  onClose: () => void;
  /** Abre já editando o limite desta categoria (atalho vindo do painel de orçamento). */
  initialLimitFor?: string | null;
}) {
  const [kind, setKind] = useState<Kind>("expense");
  const [newName, setNewName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [limitId, setLimitId] = useState<string | null>(initialLimitFor);
  const [limitValue, setLimitValue] = useState(() => {
    const c = categories.find(x => x.id === initialLimitFor);
    return c?.monthlyLimit ? amountToInput(c.monthlyLimit) : "";
  });
  const [moveTo, setMoveTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const list = sortCategories(categories.filter(c => c.kind === kind));
  const usage = new Map<string, number>();
  for (const t of transactions) usage.set(t.categoryId, (usage.get(t.categoryId) ?? 0) + 1);
  const ruleUsage = new Map<string, number>();
  for (const r of recurring) ruleUsage.set(r.categoryId, (ruleUsage.get(r.categoryId) ?? 0) + 1);
  const describeUse = (id: string) => {
    const n = usage.get(id) ?? 0, k = ruleUsage.get(id) ?? 0;
    const parts = [n > 0 ? plural(n) : "", k > 0 ? `${k} ${k === 1 ? "recorrente" : "recorrentes"}` : ""].filter(Boolean);
    return parts.length ? parts.join(" e ") : "";
  };

  function reset() {
    setEditingId(null);
    setDeletingId(null);
    setLimitId(null);
    setError("");
  }

  function openLimit(c: Category) {
    reset();
    setLimitId(c.id);
    setLimitValue(c.monthlyLimit ? amountToInput(c.monthlyLimit) : "");
  }

  async function saveLimit(id: string, remove = false) {
    let value: number | null = null;
    if (!remove && limitValue.trim()) {
      value = parseAmount(limitValue);
      if (value === null) { setError("Informe um limite válido maior que zero. Ex.: 800,00"); return; }
    }
    if (await run(() => onUpdate(id, { monthlyLimit: value }))) setLimitId(null);
  }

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

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    if (await run(async () => { await onCreate(newName, kind); })) setNewName("");
  }

  async function saveRename(id: string) {
    if (!editName.trim()) { setError("O nome não pode ficar vazio."); return; }
    if (await run(() => onUpdate(id, { name: editName }))) setEditingId(null);
  }

  function askDelete(c: Category) {
    reset();
    if (list.length <= 1) {
      setError(`Mantenha pelo menos uma categoria de ${kind === "expense" ? "despesa" : "receita"}.`);
      return;
    }
    setDeletingId(c.id);
    setMoveTo(list.find(o => o.id !== c.id)?.id ?? "");
  }

  async function confirmDelete(c: Category) {
    const count = (usage.get(c.id) ?? 0) + (ruleUsage.get(c.id) ?? 0);
    if (await run(() => onDelete(c.id, count > 0 ? moveTo : null))) setDeletingId(null);
  }

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal category-manager" role="dialog" aria-modal="true" aria-labelledby="cm-title">
        <div className="modal-head">
          <div><span className="eyebrow">CONFIGURAÇÕES</span><h2 id="cm-title">Categorias</h2></div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={() => !busy && onClose()}><X size={18} /></button>
        </div>

        <div className="segmented">
          <button type="button" className={kind === "expense" ? "selected expense-tab" : ""} onClick={() => { setKind("expense"); reset(); }}>Despesas</button>
          <button type="button" className={kind === "income" ? "selected income-tab" : ""} onClick={() => { setKind("income"); reset(); }}>Receitas</button>
        </div>

        <form className="inline-create cm-new" onSubmit={create}>
          <input maxLength={40} value={newName} onChange={e => setNewName(e.target.value)}
            placeholder={kind === "expense" ? "Nova categoria de despesa" : "Nova categoria de receita"} aria-label="Nome da nova categoria" />
          <button type="submit" className="primary-button" disabled={busy || !newName.trim()}><Plus size={16} /> Adicionar</button>
        </form>

        {error && <p className="form-error" role="alert">{error}</p>}

        <ul className="cm-list">
          {list.map(c => {
            const count = (usage.get(c.id) ?? 0) + (ruleUsage.get(c.id) ?? 0);
            const isEditing = editingId === c.id;
            const isDeleting = deletingId === c.id;
            const isLimit = limitId === c.id;
            return (
              <li key={c.id} className={`cm-row${isDeleting ? " deleting" : ""}${isLimit ? " limiting" : ""}`}>
                {isEditing ? (
                  <form className="inline-create cm-edit" onSubmit={e => { e.preventDefault(); saveRename(c.id); }}>
                    <input autoFocus maxLength={40} value={editName} onChange={e => setEditName(e.target.value)} aria-label={`Novo nome para ${c.name}`}
                      onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setEditingId(null); } }} />
                    <button type="submit" className="icon-button" aria-label="Salvar nome" disabled={busy}><Check size={16} /></button>
                    <button type="button" className="icon-button" aria-label="Cancelar" onClick={() => setEditingId(null)}><X size={16} /></button>
                  </form>
                ) : (
                  <div className="cm-main">
                    <div className="cm-info"><b>{c.name}</b><span>{count === 0 ? "Sem lançamentos" : describeUse(c.id)}{c.monthlyLimit !== null && <> · limite <b className="cm-limit">{money(c.monthlyLimit)}</b>/mês</>}</span></div>
                    {c.kind === "expense" && (
                      <button type="button" className={`icon-button${c.monthlyLimit !== null ? " cm-has-limit" : ""}`} aria-label={`Limite mensal de ${c.name}`}
                        title="Limite mensal" onClick={() => openLimit(c)}><Gauge size={15} /></button>
                    )}
                    <button type="button" className="icon-button" aria-label={`Renomear ${c.name}`}
                      onClick={() => { reset(); setEditingId(c.id); setEditName(c.name); }}><Pencil size={15} /></button>
                    <button type="button" className="icon-button cm-delete" aria-label={`Excluir ${c.name}`} onClick={() => askDelete(c)}><Trash2 size={15} /></button>
                  </div>
                )}

                {isLimit && (
                  <form className="cm-confirm" onSubmit={e => { e.preventDefault(); saveLimit(c.id); }}>
                    <label>Limite de gastos por mês em {c.name}
                      <span className="inline-create">
                        <input autoFocus inputMode="decimal" value={limitValue} onChange={e => setLimitValue(e.target.value)} placeholder="Ex.: 800,00"
                          aria-label={`Limite mensal de ${c.name} em reais`}
                          onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setLimitId(null); } }} />
                      </span>
                    </label>
                    <p className="cm-limit-hint">Com as notificações ativadas (sino no topo), você recebe um aviso ao chegar a 80% e a 100% do limite.</p>
                    <div className="cm-confirm-actions">
                      {c.monthlyLimit !== null && <button type="button" className="text-button cm-remove-limit" onClick={() => saveLimit(c.id, true)} disabled={busy}>Remover limite</button>}
                      <button type="button" className="text-button" onClick={() => setLimitId(null)} disabled={busy}>Cancelar</button>
                      <button type="submit" className="primary-button" disabled={busy}><Check size={14} /> Salvar limite</button>
                    </div>
                  </form>
                )}

                {isDeleting && (
                  <div className="cm-confirm">
                    {count > 0 ? (
                      <label>Mover {describeUse(c.id)} para
                        <select value={moveTo} onChange={e => setMoveTo(e.target.value)}>
                          {list.filter(o => o.id !== c.id).map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
                        </select>
                      </label>
                    ) : <p>Excluir a categoria <b>{c.name}</b>?</p>}
                    <div className="cm-confirm-actions">
                      <button type="button" className="text-button" onClick={() => setDeletingId(null)} disabled={busy}>Cancelar</button>
                      <button type="button" className="danger-button" onClick={() => confirmDelete(c)} disabled={busy}>
                        <Trash2 size={14} /> {count > 0 ? "Mover e excluir" : "Excluir"}
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
