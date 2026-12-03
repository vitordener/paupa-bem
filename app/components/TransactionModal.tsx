"use client";

import { useState } from "react";
import { Plus, Trash2, X } from "lucide-react";
import {
  amountToInput, parseAmount, sortCategories, type Category, type Kind, type Transaction, type TransactionInput,
} from "@/lib/finance";
import { StoreError } from "@/lib/store";

const NEW_CATEGORY = "__new__";
const messageOf = (e: unknown) => (e instanceof StoreError ? e.message : "Não foi possível concluir agora. Tente novamente.");

export default function TransactionModal({
  editing, categories, defaultDate, onSave, onDelete, onCreateCategory, onClose,
}: {
  editing: Transaction | null;
  categories: Category[];
  defaultDate: string;
  onSave: (input: TransactionInput) => Promise<void>;
  onDelete: (t: Transaction) => Promise<void>;
  onCreateCategory: (name: string, kind: Kind) => Promise<Category>;
  onClose: () => void;
}) {
  const firstOf = (k: Kind) => sortCategories(categories.filter(c => c.kind === k))[0]?.id ?? "";
  const [kind, setKind] = useState<Kind>(editing?.kind ?? "expense");
  const [title, setTitle] = useState(editing?.title ?? "");
  const [amount, setAmount] = useState(editing ? amountToInput(editing.amount) : "");
  const [categoryId, setCategoryId] = useState(editing?.categoryId ?? firstOf("expense"));
  const [date, setDate] = useState(editing?.date ?? defaultDate);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "delete" | "category">("");
  // Criação rápida de categoria dentro do formulário.
  const [newCategory, setNewCategory] = useState<string | null>(null);

  const options = sortCategories(categories.filter(c => c.kind === kind));

  function changeKind(next: Kind) {
    setKind(next);
    setCategoryId(firstOf(next));
    setNewCategory(null);
  }

  function close() {
    if (!busy) onClose();
  }

  async function addCategory() {
    if (!newCategory?.trim()) { setError("Dê um nome para a nova categoria."); return; }
    setBusy("category");
    setError("");
    try {
      const created = await onCreateCategory(newCategory, kind);
      setCategoryId(created.id);
      setNewCategory(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy("");
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (newCategory !== null) { await addCategory(); return; }
    const numeric = parseAmount(amount);
    if (!title.trim()) { setError("Informe uma descrição."); return; }
    if (numeric === null) { setError("Informe um valor válido maior que zero. Ex.: 1.234,56"); return; }
    if (!categoryId) { setError("Escolha uma categoria."); return; }
    setBusy("save");
    setError("");
    try {
      await onSave({ id: editing?.id, title: title.trim(), categoryId, date, amount: numeric, kind });
    } catch (err) {
      setError(messageOf(err));
      setBusy("");
    }
  }

  async function remove() {
    if (!editing) return;
    if (!window.confirm(`Excluir "${editing.title}"? Essa ação não pode ser desfeita.`)) return;
    setBusy("delete");
    setError("");
    try {
      await onDelete(editing);
    } catch (err) {
      setError(messageOf(err));
      setBusy("");
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <form className="modal" onSubmit={submit}>
        <div className="modal-head">
          <div>
            <span className="eyebrow">{editing ? "EDITAR LANÇAMENTO" : "NOVO LANÇAMENTO"}</span>
            <h2>{editing ? "Editar movimentação" : "Adicionar movimentação"}</h2>
          </div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={close}><X size={18} /></button>
        </div>

        <div className="segmented">
          <button type="button" className={kind === "expense" ? "selected expense-tab" : ""} onClick={() => changeKind("expense")}>Despesa</button>
          <button type="button" className={kind === "income" ? "selected income-tab" : ""} onClick={() => changeKind("income")}>Receita</button>
        </div>

        <label>Descrição
          <input required value={title} onChange={e => setTitle(e.target.value)} placeholder="Ex.: Supermercado" />
        </label>
        <label>Valor (R$)
          <input required inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); setError(""); }} placeholder="0,00" />
        </label>

        <div className="form-two">
          {newCategory === null ? (
            <label>Categoria
              <select value={categoryId} onChange={e => {
                if (e.target.value === NEW_CATEGORY) { setNewCategory(""); setError(""); }
                else setCategoryId(e.target.value);
              }}>
                {options.length === 0 && <option value="">Nenhuma categoria</option>}
                {options.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                <option value={NEW_CATEGORY}>+ Nova categoria…</option>
              </select>
            </label>
          ) : (
            <label>Nova categoria de {kind === "expense" ? "despesa" : "receita"}
              <span className="inline-create">
                <input autoFocus maxLength={40} value={newCategory} onChange={e => setNewCategory(e.target.value)}
                  placeholder="Ex.: Pet" onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setNewCategory(null); } }} />
                <button type="button" className="icon-button" aria-label="Criar categoria" disabled={busy === "category"} onClick={addCategory}><Plus size={16} /></button>
                <button type="button" className="icon-button" aria-label="Cancelar nova categoria" onClick={() => { setNewCategory(null); setError(""); }}><X size={16} /></button>
              </span>
            </label>
          )}
          <label>Data
            <input type="date" required value={date} onChange={e => setDate(e.target.value)} />
          </label>
        </div>

        {error && <p className="form-error" role="alert">{error}</p>}

        <button className="primary-button submit-button" type="submit" disabled={!!busy}>
          {busy === "save" ? "Salvando..." : busy === "category" ? "Criando categoria..." : editing ? "Salvar alterações" : "Salvar movimentação"}
        </button>
        {editing ? (
          <button type="button" className="danger-button" onClick={remove} disabled={!!busy}>
            <Trash2 size={15} /> {busy === "delete" ? "Excluindo..." : "Excluir lançamento"}
          </button>
        ) : (
          <p className="form-note">Depois de salvar, toque no lançamento para editar ou excluir.</p>
        )}
      </form>
    </div>
  );
}
