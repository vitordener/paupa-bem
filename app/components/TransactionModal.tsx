"use client";

import { useEffect, useMemo, useState } from "react";
import { CircleCheck, CreditCard, Plus, Repeat, ScanText, Sparkles, Split, Trash2, X } from "lucide-react";
import {
  amountToInput, money, parseAmount, sortCategories, splitInstallments, splitRemainder, todayLocal,
  type Account, type Category, type Kind, type RecurringInput, type RecurringRule, type SplitInput, type Transaction, type TransactionInput,
} from "@/lib/finance";
import { StoreError } from "@/lib/store";
import ReceiptField, { type ReceiptDraft } from "@/app/components/ReceiptField";
import type { ReceiptGuess } from "@/lib/ocr";
import { findCategory, type CategoryMatch, type ImportRule } from "@/lib/statement";

type Scan =
  | { status: "idle" }
  | { status: "reading"; pct: number }
  | { status: "found"; guess: ReceiptGuess }
  | { status: "applied" }
  | { status: "none" }
  | { status: "error" };

const brDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

const NEW_CATEGORY = "__new__";
const MAX_SPLIT = 10;
type SplitRow = { key: string; categoryId: string; amount: string };
const messageOf = (e: unknown) => (e instanceof StoreError ? e.message : "Não foi possível concluir agora. Tente novamente.");

export default function TransactionModal({
  editing, categories, defaultDate, onSave, onSaveRecurring, onDelete, onCreateCategory, onClose,
  initialRepeat = false, rule = null, onOpenRecurring, accounts = [], defaultAccountId = null,
  onSaveInstallments, onDeleteInstallments, receipts, history = [], rules = [],
  splitGroup = null, onSaveSplit, onDeleteSplit,
}: {
  /** Todas as partes da compra em edição, se ela for dividida. */
  splitGroup?: Transaction[] | null;
  /** Grava a compra dividida em categorias (ou desfaz a divisão). */
  onSaveSplit?: (input: SplitInput) => Promise<void>;
  /** Exclui a compra dividida inteira. */
  onDeleteSplit?: (group: string) => Promise<void>;
  /** Lançamentos e regras de importação, para sugerir a categoria enquanto a pessoa digita. */
  history?: Transaction[];
  rules?: ImportRule[];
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
  const group = editing?.split && splitGroup && splitGroup.length > 0 ? splitGroup : null;
  const [amount, setAmount] = useState(
    group ? amountToInput(group.reduce((sum, t) => sum + t.amount, 0)) : editing ? amountToInput(editing.amount) : "");
  // Divisão em categorias (null = uma categoria só).
  const [split, setSplit] = useState<SplitRow[] | null>(group
    ? [...group].sort((a, b) => b.amount - a.amount).map(t => ({ key: t.id, categoryId: t.categoryId, amount: amountToInput(t.amount) }))
    : null);
  const [categoryId, setCategoryId] = useState(editing?.categoryId ?? firstOf("expense"));
  const [accountId, setAccountId] = useState<string>((editing ? editing.accountId : defaultAccountId) ?? "");
  const [date, setDate] = useState(editing?.date ?? defaultDate);
  const [receipt, setReceipt] = useState<ReceiptDraft>(editing?.receipt ? { kind: "saved", path: editing.receipt } : { kind: "none" });
  const [scan, setScan] = useState<Scan>({ status: "idle" });
  // Categoria sugerida pela descrição (só em lançamentos novos, até a pessoa escolher uma à mão).
  const [picked, setPicked] = useState(!!editing);
  const [auto, setAuto] = useState<CategoryMatch | null>(null);
  const past = useMemo(() => history.map(t => ({ title: t.title, categoryId: t.categoryId, kind: t.kind })), [history]);
  useEffect(() => {
    if (picked) return;
    const text = title.trim();
    const match = text.length >= 3 ? findCategory(text, kind, categories, past, rules) : null;
    if (match) { setCategoryId(match.id); setAuto(match); }
    else if (auto) { setCategoryId(firstOf(kind)); setAuto(null); }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- só reage ao texto e ao tipo
  }, [title, kind, picked]);

  // Foto nova: lê no aparelho e sugere valor, data e descrição.
  const newBlob = receipt.kind === "new" ? receipt.blob : null;
  useEffect(() => {
    if (!newBlob) { setScan({ status: "idle" }); return; }
    let alive = true;
    setScan({ status: "reading", pct: 0 });
    import("@/lib/ocr")
      .then(({ readReceipt }) => readReceipt(newBlob, todayLocal(), pct => { if (alive) setScan({ status: "reading", pct }); }))
      .then(guess => {
        if (!alive) return;
        setScan(guess.amount !== null || guess.date !== null || guess.merchant ? { status: "found", guess } : { status: "none" });
      })
      .catch(() => { if (alive) setScan({ status: "error" }); });
    return () => { alive = false; };
  }, [newBlob]);

  function applyGuess(g: ReceiptGuess) {
    if (g.amount !== null) setAmount(amountToInput(g.amount));
    if (g.date) setDate(g.date);
    if (g.merchant && !title.trim()) setTitle(g.merchant);
    setError("");
    setScan({ status: "applied" });
  }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "save" | "delete" | "category">("");
  // Criação rápida de categoria dentro do formulário.
  const [newCategory, setNewCategory] = useState<string | null>(null);
  const [repeat, setRepeat] = useState(!editing && initialRepeat);
  const repeatDay = Number(date.slice(8, 10)) || 1;
  const [installments, setInstallments] = useState(1);
  const onCard = accounts.find(a => a.id === accountId)?.kind === "card";
  // Parcelar: só despesa nova no cartão, e não junto com "repetir todo mês".
  const canSplit = !editing && kind === "expense" && onCard && !repeat && !split && !!onSaveInstallments;
  const parts = canSplit ? installments : 1;
  const preview = parseAmount(amount);

  const options = sortCategories(categories.filter(c => c.kind === kind));
  // Dividir em categorias: não junto com parcelas nem com "repetir todo mês".
  const canDivide = !!onSaveSplit && !(repeat && !editing) && parts === 1 && !editing?.installment && options.length >= 2;

  // Valores da divisão: uma linha sem valor fica com o que falta.
  const splitTotal = parseAmount(amount);
  const splitView = useMemo(() => {
    if (!split) return null;
    const values = split.map(r => (r.amount.trim() ? parseAmount(r.amount) : null));
    const blanks = split.filter(r => !r.amount.trim()).length;
    const typed = values.filter((v): v is number => v !== null);
    const left = splitTotal === null ? null : splitRemainder(splitTotal, typed);
    const fill = blanks === 1 && left !== null && left > 0 ? left : null;
    const filled = split.map((r, i) => (r.amount.trim() ? values[i] : fill));
    const remainder = splitTotal === null ? null : splitRemainder(splitTotal, filled.filter((v): v is number => v !== null));
    return { fill, filled, remainder, complete: filled.every(v => v !== null) };
  }, [split, splitTotal]);

  function startSplit() {
    const second = options.find(c => c.id !== categoryId)?.id ?? "";
    setSplit([{ key: crypto.randomUUID(), categoryId, amount: "" }, { key: crypto.randomUUID(), categoryId: second, amount: "" }]);
    setPicked(true);
    setAuto(null);
    setNewCategory(null);
    setInstallments(1);
    setError("");
  }
  function stopSplit() {
    if (split?.[0]?.categoryId) setCategoryId(split[0].categoryId);
    setSplit(null);
    setError("");
  }
  function changeRow(key: string, patch: Partial<SplitRow>) {
    setSplit(rows => rows && rows.map(r => (r.key === key ? { ...r, ...patch } : r)));
    setError("");
  }
  function addRow() {
    setSplit(rows => {
      if (!rows) return rows;
      const unused = options.find(c => !rows.some(r => r.categoryId === c.id))?.id ?? "";
      return [...rows, { key: crypto.randomUUID(), categoryId: unused, amount: "" }];
    });
  }

  function changeKind(next: Kind) {
    setKind(next);
    setSplit(null);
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
      setPicked(true);
      setAuto(null);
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
    if (!split && !categoryId) { setError("Escolha uma categoria."); return; }
    let splitParts: SplitInput["parts"] | null = null;
    if (split && splitView) {
      if (split.some(r => !r.categoryId)) { setError("Escolha a categoria de cada parte."); return; }
      if (new Set(split.map(r => r.categoryId)).size !== split.length) { setError("Cada categoria só pode aparecer uma vez na divisão."); return; }
      if (split.some(r => r.amount.trim() && parseAmount(r.amount) === null)) { setError("Confira os valores da divisão. Ex.: 89,90"); return; }
      if (!splitView.complete) { setError("Informe o valor de cada categoria (pode deixar só uma em branco para ficar com o resto)."); return; }
      if (splitView.remainder !== 0) {
        const sum = numeric - (splitView.remainder ?? 0);
        setError(`A soma das categorias (${money(sum)}) precisa ser igual ao total (${money(numeric)}).`);
        return;
      }
      splitParts = split.map((r, i) => ({ categoryId: r.categoryId, amount: splitView.filled[i]! }));
    } else if (editing?.split) {
      // Desfazer a divisão: a compra volta a ser um lançamento só.
      splitParts = [{ categoryId, amount: numeric }];
    }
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
      if (splitParts && onSaveSplit) {
        const replaceIds = group ? group.map(t => t.id) : editing ? [editing.id] : [];
        await onSaveSplit({ title: input.title, date, kind, accountId: input.accountId, receipt: receiptPath, parts: splitParts, replaceIds });
      } else if (parts > 1 && onSaveInstallments) await onSaveInstallments(input, parts);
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
    const whole = group && editing.split && onDeleteSplit;
    const question = whole
      ? `Excluir a compra "${editing.title}" inteira (${group.length} categorias)? Essa ação não pode ser desfeita.`
      : `Excluir "${editing.title}"? Essa ação não pode ser desfeita.`;
    if (!window.confirm(question)) return;
    setBusy("delete");
    setError("");
    try {
      if (whole) await onDeleteSplit(editing.split!);
      else await onDelete(editing);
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

        {!(repeat && !editing) && (
          <>
            <ReceiptField value={receipt} onChange={d => { setReceipt(d); setError(""); }} getUrl={receipts.url}
              disabled={!!busy} onError={setError} />
            {scan.status === "reading" && (
              <p className="scan-note" role="status"><ScanText size={13} /> Lendo o comprovante{scan.pct > 0 ? `... ${scan.pct}%` : "... (na primeira vez demora um pouco mais)"}</p>
            )}
            {scan.status === "found" && (
              <div className="scan-found" role="status">
                <span className="scan-title"><Sparkles size={13} /> Encontrei no comprovante:</span>
                <span className="scan-values">
                  {scan.guess.amount !== null && <b>{money(scan.guess.amount)}</b>}
                  {scan.guess.date && <b>{brDate(scan.guess.date)}</b>}
                  {scan.guess.merchant && <b>{scan.guess.merchant}</b>}
                </span>
                <span className="scan-actions">
                  <button type="button" className="chip chip-active" onClick={() => applyGuess(scan.guess)}>Preencher</button>
                  <button type="button" className="text-button" onClick={() => setScan({ status: "idle" })}>Ignorar</button>
                </span>
              </div>
            )}
            {scan.status === "applied" && <p className="scan-note ok" role="status"><Sparkles size={13} /> Preenchido pelo comprovante. Confira antes de salvar.</p>}
            {scan.status === "none" && <p className="scan-note" role="status"><ScanText size={13} /> Não consegui ler o valor nem a data. Preencha à mão.</p>}
            {scan.status === "error" && <p className="scan-note" role="status"><ScanText size={13} /> Não foi possível ler a foto agora. Preencha à mão.</p>}
          </>
        )}

        <label>Descrição
          <input required value={title} onChange={e => setTitle(e.target.value)} placeholder="Ex.: Supermercado" />
        </label>
        {auto && (
          <p className="scan-note cat-hint" role="status">
            <Sparkles size={13} /> <span>Categoria <b>{categories.find(c => c.id === auto.id)?.name}</b>{" "}
              {auto.source === "rule" ? <>pela sua regra “{auto.pattern}”</> : auto.source === "history" ? "pelo que você já lançou" : "pelo nome"}.</span>
          </p>
        )}
        <div className={accounts.length > 0 ? "form-two" : undefined}>
          <label>{split ? "Valor total (R$)" : "Valor (R$)"}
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

        <div className={split ? undefined : "form-two"}>
          {split ? null : newCategory === null ? (
            <label>Categoria
              <select value={categoryId} onChange={e => {
                if (e.target.value === NEW_CATEGORY) { setNewCategory(""); setError(""); }
                else { setCategoryId(e.target.value); setPicked(true); setAuto(null); }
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
        {canDivide && !split && newCategory === null && (
          <button type="button" className="link-button split-start" onClick={startSplit}><Split size={13} /> Dividir em categorias</button>
        )}
        {split && splitView && (
          <fieldset className="split-box">
            <legend>Dividir em categorias</legend>
            {split.map((r, i) => (
              <div className="split-row" key={r.key}>
                <select aria-label={`Categoria ${i + 1}`} value={r.categoryId} onChange={e => changeRow(r.key, { categoryId: e.target.value })}>
                  {!r.categoryId && <option value="">Escolha</option>}
                  {options.map(c => (
                    <option key={c.id} value={c.id} disabled={c.id !== r.categoryId && split.some(o => o.categoryId === c.id)}>{c.name}</option>
                  ))}
                </select>
                <input aria-label={`Valor da categoria ${i + 1}`} inputMode="decimal" value={r.amount}
                  placeholder={!r.amount.trim() && splitView.fill !== null ? amountToInput(splitView.fill) : "0,00"}
                  onChange={e => changeRow(r.key, { amount: e.target.value })} />
                <button type="button" className="icon-button" aria-label={`Remover categoria ${i + 1}`} disabled={split.length <= 2}
                  onClick={() => setSplit(rows => rows && rows.filter(x => x.key !== r.key))}><X size={15} /></button>
              </div>
            ))}
            <div className="split-foot">
              {split.length < Math.min(MAX_SPLIT, options.length) && (
                <button type="button" className="text-button" onClick={addRow}><Plus size={12} /> Adicionar categoria</button>
              )}
              <button type="button" className="text-button split-stop" onClick={stopSplit}>Não dividir</button>
            </div>
            <p className={`split-status${splitView.remainder === 0 && splitView.complete ? " ok" : splitView.remainder !== null && splitView.remainder < 0 ? " over" : ""}`} role="status">
              {splitTotal === null ? "Informe o valor total para dividir."
                : splitView.remainder === 0 && splitView.complete ? <><CircleCheck size={13} /> Tudo distribuído</>
                : splitView.remainder !== null && splitView.remainder < 0 ? `Passou ${money(-splitView.remainder)} do total`
                : `Falta distribuir ${money(splitView.remainder ?? 0)}`}
              {splitView.fill !== null && splitView.remainder === 0 && <small>A parte em branco fica com {money(splitView.fill)}.</small>}
            </p>
          </fieldset>
        )}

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
        {!editing && parts === 1 && !split && (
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
        {group && split && (
          <p className="recurring-note"><Split size={13} />
            <span>Compra dividida em <b>{group.length} categorias</b>. As alterações valem para a compra inteira.</span>
          </p>
        )}
        {editing && rule && (
          <p className="recurring-note"><Repeat size={13} />
            <span>Lançado automaticamente: <b>{rule.title}</b>, todo dia {rule.day}. Alterar aqui muda só este mês.
              {onOpenRecurring && <> <button type="button" className="link-button" onClick={onOpenRecurring}>Editar a recorrência</button></>}
            </span>
          </p>
        )}

        {error && <p className="form-error" role="alert">{error}</p>}

        <button className="primary-button submit-button" type="submit" disabled={!!busy}>
          {busy === "save" ? "Salvando..." : busy === "category" ? "Criando categoria..." : editing ? "Salvar alterações" : repeat ? "Salvar recorrência" : parts > 1 ? `Salvar em ${parts}x` : "Salvar movimentação"}
        </button>
        {editing ? (
          <button type="button" className="danger-button" onClick={remove} disabled={!!busy}>
            <Trash2 size={15} /> {busy === "delete" ? "Excluindo..." : group ? "Excluir compra inteira" : "Excluir lançamento"}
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
