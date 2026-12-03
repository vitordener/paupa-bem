"use client";

import { useState } from "react";
import { CreditCard, Plus, Repeat, Trash2, X } from "lucide-react";
import {
  amountToInput, money, parseAmount, sortCategories, splitInstallments,
  type Account, type Category, type Kind, type RecurringInput, type RecurringRule, type Transaction, type TransactionInput,
} from "@/lib/finance";
import { StoreError } from "@/lib/store";
import ReceiptField, { type ReceiptDraft } from "@/app/components/ReceiptField";

const NEW_CATEGORY = "__new__";
const messageOf = (e: unknown) => (e instanceof StoreError ? e.message : "Não foi possível concluir agora. Tente novamente.");

export default function TransactionModal({
  editing, categories, defaultDate, onSave, onSaveRecurring, onDelete, onCreateCategory, onClose,
  initialRepeat = false, rule = null, onOpenRecurring, accounts = [], defaultAccountId = null,
  onSaveInstallments, onDeleteInstallments, receipts,
}: {
  /** Fotos de comprovante (enviar, mostrar e apagar). */
  receipts: {
    upload: (image: Blob) => Promise<string>;
    url: (path: string) => Promise<string>;
    remove: (path: string) => Promise<void>;
  };
  /** Compra parcelada no cartão (só lançamentos novos). */
  onSaveInstallments?: (input: TransactionInput, count: number) => Promise<void>;
  /** Exclui todas as parcelas da compra em edição. */
  onDeleteInstallments?: (group: string) => Promise<void>;
  accounts?: Account[];
  /** Conta sugerida para lançamentos novos. */
  defaultAccountId?: string | null;
  editing: Transaction | null;
  categories: Category[];
  defaultDate: string;
  onSave: (input: TransactionInput) => Promise<void>;
  /** Salva como lançamento mensal (só para lançamentos novos). */
  onSaveRecurring: (input: RecurringInput) => Promise<void>;
  initialRepeat?: boolean;
  /** Regra que gerou o lançamento em edição, se houver. */
  rule?: RecurringRule | null;
  onOpenRecurring?: () => void;
  onDelete: (t: Transaction) => Promise<void>;
  onCreateCategory: (name: string, kind: Kind) => Promise<Category>;
  onClose: () => void;
}) {
  const firstOf = (k: Kind) => sortCategories(categories.filter(c => c.kind === k))[0]?.id ?? "";
  const [kind, setKind] = useState<Kind>(editing?.kind ?? "expense");
  const [title, setTitle] = useState(editing?.title ?? "");
  const [amount, setAmount] = useState(editing ? amountToInput(editing.amount) : "");
  const [categoryId, setCategoryId] = useState(editing?.categoryId ?? firstOf("expense"));
  const [accountId, setAccountId] = useState<string>((editing ? editing.accountId : defaultAccountId) ?? "");
  const [date, setDate] = useState(editing?.date ?? defaultDate);
  const [receipt, setReceipt] = useState<ReceiptDraft>(editing?.receipt ? { kind: "saved", path: editing.receipt } : { kind: "none" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "delete" | "category">("");
  // Criação rápida de categoria dentro do formulário.
  const [newCategory, setNewCategory] = useState<string | null>(null);
  const [repeat, setRepeat] = useState(!editing && initialRepeat);
  const repeatDay = Number(date.slice(8, 10)) || 1;
  const [installments, setInstallments] = useState(1);
  const onCard = accounts.find(a => a.id === accountId)?.kind === "card";
  // Parcelar: só despesa nova no cartão, e não junto com "repetir todo mês".
  const canSplit = !editing && kind === "expense" && onCard && !repeat && !!onSaveInstallments;
  const parts = canSplit ? installments : 1;
  const preview = parseAmount(amount);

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
    if (!editing && repeat) {
      try {
        await onSaveRecurring({ title: title.trim(), categoryId, amount: numeric, kind, day: repeatDay, startMonth: date.slice(0, 7), accountId: accountId || null });
      } catch (err) {
        setError(messageOf(err));
        setBusy("");
      }
      return;
    }
    // Foto nova: envia primeiro e guarda o caminho no lançamento.
    let uploaded: string | null = null;
    try {
      if (receipt.kind === "new") uploaded = await receipts.upload(receipt.blob);
      const receiptPath = receipt.kind === "new" ? uploaded : receipt.kind === "saved" ? receipt.path : null;
      const input = { title: title.trim(), categoryId, date, amount: numeric, kind, accountId: accountId || null, receipt: receiptPath };
      if (parts > 1 && onSaveInstallments) await onSaveInstallments(input, parts);
      else await onSave({ ...input, id: editing?.id });
    } catch (err) {
      // O lançamento não foi salvo: a foto enviada agora ficaria solta.
      if (uploaded) receipts.remove(uploaded).catch(() => {});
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
        <div className={accounts.length > 0 ? "form-two" : undefined}>
          <label>Valor (R$)
            <input required inputMode="decimal" value={amount} onChange={e => { setAmount(e.target.value); setError(""); }} placeholder="0,00" />
          </label>
          {accounts.length > 0 && (
            <label>{accounts.some(a => a.kind === "card") ? "Conta ou cartão" : "Conta"}
              <select value={accountId} onChange={e => setAccountId(e.target.value)}>
                <AccountOptions accounts={accounts} />
                <option value="">Sem conta</option>
              </select>
            </label>
          )}
        </div>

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
          <label>{repeat ? "Primeira data" : "Data"}
            <input type="date" required value={date} onChange={e => setDate(e.target.value)} />
          </label>
        </div>

        {canSplit && (
          <label className="installments-field">Parcelas
            <select value={installments} onChange={e => setInstallments(Number(e.target.value))}>
              <option value={1}>À vista</option>
              {Array.from({ length: 23 }, (_, i) => i + 2).map(n => {
                const first = preview ? splitInstallments({ title, categoryId, date, amount: preview, kind, accountId, receipt: null }, n)[1].amount : null;
                return <option key={n} value={n}>{n}x{first !== null ? ` de ${money(first)}` : ""}</option>;
              })}
            </select>
          </label>
        )}
        {parts > 1 && (
          <p className="recurring-note"><CreditCard size={13} />
            <span>{parts} parcelas, uma por mês a partir de {new Date(`${date}T12:00:00`).toLocaleDateString("pt-BR")}. Cada uma conta como despesa no seu mês e entra na fatura certa.</span>
          </p>
        )}
        {!editing && parts === 1 && (
          <label className="repeat-toggle">
            <input type="checkbox" checked={repeat} onChange={e => setRepeat(e.target.checked)} />
            <span><b><Repeat size={13} /> Repetir todo mês</b>
              <small>{repeat ? `Todo dia ${repeatDay}${repeatDay > 28 ? " (ou o último dia, em meses mais curtos)" : ""}. O PoupaBem lança sozinho a cada mês.` : "Para aluguel, salário, assinaturas..."}</small>
            </span>
          </label>
        )}
        {editing?.installment && (
          <p className="recurring-note"><CreditCard size={13} />
            <span>Parcela <b>{editing.installment.number} de {editing.installment.total}</b>. Alterar aqui muda só esta parcela.
              {onDeleteInstallments && <> <button type="button" className="link-button" disabled={!!busy} onClick={async () => {
                if (!window.confirm(`Excluir as ${editing.installment!.total} parcelas de "${editing.title}"? Essa ação não pode ser desfeita.`)) return;
                setBusy("delete");
                try { await onDeleteInstallments(editing.installment!.group); } catch (err) { setError(messageOf(err)); setBusy(""); }
              }}>Excluir todas as parcelas</button></>}
            </span>
          </p>
        )}
        {editing && rule && (
          <p className="recurring-note"><Repeat size={13} />
            <span>Lançado automaticamente: <b>{rule.title}</b>, todo dia {rule.day}. Alterar aqui muda só este mês.
              {onOpenRecurring && <> <button type="button" className="link-button" onClick={onOpenRecurring}>Editar a recorrência</button></>}
            </span>
          </p>
        )}

        {!(repeat && !editing) && (
          <ReceiptField value={receipt} onChange={d => { setReceipt(d); setError(""); }} getUrl={receipts.url}
            disabled={!!busy} onError={setError} />
        )}

        {error && <p className="form-error" role="alert">{error}</p>}

        <button className="primary-button submit-button" type="submit" disabled={!!busy}>
          {busy === "save" ? "Salvando..." : busy === "category" ? "Criando categoria..." : editing ? "Salvar alterações" : repeat ? "Salvar recorrência" : parts > 1 ? `Salvar em ${parts}x` : "Salvar movimentação"}
        </button>
        {editing ? (
          <button type="button" className="danger-button" onClick={remove} disabled={!!busy}>
            <Trash2 size={15} /> {busy === "delete" ? "Excluindo..." : "Excluir lançamento"}
          </button>
        ) : (
          !repeat && <p className="form-note">Depois de salvar, toque no lançamento para editar ou excluir.</p>
        )}
      </form>
    </div>
  );
}

/** Opções de conta, com os cartões num grupo separado. */
export function AccountOptions({ accounts }: { accounts: Account[] }) {
  const plain = accounts.filter(a => a.kind !== "card"), cards = accounts.filter(a => a.kind === "card");
  if (cards.length === 0) return <>{plain.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</>;
  return (
    <>
      {plain.length > 0 && <optgroup label="Contas">{plain.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>}
      <optgroup label="Cartões de crédito">{cards.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</optgroup>
    </>
  );
}
