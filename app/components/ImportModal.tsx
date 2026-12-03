"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, CircleCheck, FileUp, X } from "lucide-react";
import { money, sortCategories, type Account, type Category, type Transaction, type TransactionInput } from "@/lib/finance";
import { decodeStatement, isDuplicate, looksLikeTransfer, parseStatement, StatementError, suggestCategory } from "@/lib/statement";
import { StoreError } from "@/lib/store";
import { AccountOptions } from "@/app/components/TransactionModal";

type Row = {
  key: number;
  date: string;
  title: string;
  amount: number;
  kind: "income" | "expense";
  categoryId: string;
  selected: boolean;
  note: "duplicate" | "transfer" | null;
};

const brDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}`;

/** Importar extrato do banco (OFX ou CSV): escolher o arquivo, revisar e importar. */
export default function ImportModal({
  accounts, categories, transactions, defaultAccountId, onImport, onClose,
}: {
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  defaultAccountId: string | null;
  onImport: (inputs: TransactionInput[]) => Promise<void>;
  onClose: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [accountId, setAccountId] = useState<string>(defaultAccountId ?? accounts.find(a => a.kind === "account")?.id ?? "");
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<number | null>(null);

  const byKind = useMemo(() => ({
    expense: sortCategories(categories.filter(c => c.kind === "expense")),
    income: sortCategories(categories.filter(c => c.kind === "income")),
  }), [categories]);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError("");
    setFileName(file.name);
    try {
      if (file.size > 5 * 1024 * 1024) throw new StatementError("Arquivo grande demais (máximo 5 MB). Exporte um período menor.");
      const parsed = parseStatement(decodeStatement(await file.arrayBuffer()));
      const target = accountId || null;
      const past = transactions.map(t => ({ title: t.title, categoryId: t.categoryId, kind: t.kind }));
      setRows(parsed.lines.map((l, key) => {
        const signed = parsed.positiveIsExpense ? -l.amount : l.amount;
        const kind = signed > 0 ? "income" as const : "expense" as const;
        const amount = Math.abs(signed);
        const note = isDuplicate({ date: l.date, amount, kind }, transactions, target) ? "duplicate" as const
          : looksLikeTransfer(l.description) ? "transfer" as const : null;
        return { key, date: l.date, title: l.description, amount, kind, categoryId: suggestCategory(l.description, kind, categories, past), selected: note === null, note };
      }));
    } catch (e) {
      setRows(null);
      setError(e instanceof StatementError ? e.message : "Não foi possível ler esse arquivo. Use o extrato em OFX ou CSV exportado pelo banco.");
    } finally {
      if (input.current) input.current.value = "";
    }
  }

  const update = (key: number, patch: Partial<Row>) => setRows(rs => rs && rs.map(r => (r.key === key ? { ...r, ...patch } : r)));
  const chosen = rows?.filter(r => r.selected) ?? [];
  const totals = { in: chosen.filter(r => r.kind === "income").reduce((s, r) => s + r.amount, 0), out: chosen.filter(r => r.kind === "expense").reduce((s, r) => s + r.amount, 0) };
  const dupes = rows?.filter(r => r.note === "duplicate").length ?? 0;
  const transfers = rows?.filter(r => r.note === "transfer").length ?? 0;

  async function submit() {
    if (!chosen.length) return;
    setBusy(true);
    setError("");
    try {
      await onImport(chosen.map(r => ({ title: r.title, categoryId: r.categoryId, date: r.date, amount: r.amount, kind: r.kind, accountId: accountId || null, receipt: null })));
      setDone(chosen.length);
    } catch (e) {
      setError(e instanceof StoreError ? e.message : "Não foi possível importar agora. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  const close = () => { if (!busy) onClose(); };

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div className={`modal import-modal${rows && done === null ? " wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby="im-title">
        <div className="modal-head">
          <div><span className="eyebrow">IMPORTAR</span><h2 id="im-title">Extrato do banco</h2></div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={close}><X size={18} /></button>
        </div>

        {done !== null ? (
          <div className="im-done">
            <CircleCheck size={28} />
            <p><b>{done} {done === 1 ? "lançamento importado" : "lançamentos importados"}.</b> Eles já aparecem na lista e nos totais.</p>
            <button type="button" className="primary-button submit-button" onClick={onClose}>Fechar</button>
          </div>
        ) : (
          <>
            <div className={accounts.length ? "form-two" : undefined}>
              {accounts.length > 0 && (
                <label>Conta do extrato
                  <select value={accountId} onChange={e => setAccountId(e.target.value)} disabled={!!rows}>
                    <AccountOptions accounts={accounts} />
                    <option value="">Sem conta</option>
                  </select>
                </label>
              )}
              <label>Arquivo (OFX ou CSV)
                <input ref={input} type="file" accept=".ofx,.csv,.txt,text/csv,application/x-ofx" hidden onChange={e => pick(e.target.files?.[0])} />
                <button type="button" className="receipt-add" onClick={() => input.current?.click()} disabled={busy}>
                  <FileUp size={15} /> {fileName ? "Trocar arquivo" : "Escolher arquivo"}
                </button>
              </label>
            </div>
            {!rows && !error && (
              <p className="am-hint">No app ou site do banco, procure <b>Extrato</b> e a opção <b>Exportar</b> (OFX ou CSV). Funciona com Nubank, Inter, Itaú, Bradesco, Banco do Brasil, Caixa e outros. Fatura do cartão Nubank em CSV também.</p>
            )}

            {error && <p className="form-error" role="alert">{error}</p>}

            {rows && (
              <>
                <div className="im-summary">
                  <span><b>{fileName}</b> · {rows.length} {rows.length === 1 ? "movimentação" : "movimentações"}</span>
                  {dupes > 0 && <span className="im-tag dup">{dupes} já {dupes === 1 ? "existe" : "existem"}</span>}
                  {transfers > 0 && <span className="im-tag tr">{transfers} {transfers === 1 ? "parece" : "parecem"} transferência</span>}
                  <button type="button" className="text-button" onClick={() => setRows(rs => rs && rs.map(r => ({ ...r, selected: !rs.every(x => x.selected) })))}>
                    {rows.every(r => r.selected) ? "Desmarcar todas" : "Marcar todas"}
                  </button>
                </div>
                <ul className="im-list">
                  {rows.map(r => (
                    <li key={r.key} className={`im-row${r.selected ? "" : " off"}`}>
                      <input type="checkbox" checked={r.selected} onChange={e => update(r.key, { selected: e.target.checked })} aria-label={`Importar ${r.title}`} />
                      <span className={`transaction-symbol ${r.kind}`} aria-hidden="true">{r.kind === "income" ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}</span>
                      <span className="im-info">
                        <b title={r.title}>{r.title}</b>
                        <small>{brDate(r.date)}{r.note === "duplicate" && <span className="im-tag dup">já existe</span>}{r.note === "transfer" && <span className="im-tag tr">transferência?</span>}</small>
                      </span>
                      <select className="im-cat" value={r.categoryId} onChange={e => update(r.key, { categoryId: e.target.value })} aria-label={`Categoria de ${r.title}`}>
                        {byKind[r.kind].map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <strong className={r.kind === "income" ? "amount-in" : "amount-out"}>{r.kind === "income" ? "+" : "−"} {money(r.amount)}</strong>
                    </li>
                  ))}
                </ul>
                <p className="am-hint">Pagamentos de fatura e transferências entre suas contas vêm desmarcados: eles não são receita nem despesa. Lançamentos com a mesma data e valor de um que já existe também.</p>
                <button type="button" className="primary-button submit-button" disabled={busy || chosen.length === 0} onClick={submit}>
                  {busy ? "Importando..." : chosen.length === 0 ? "Marque o que importar" : `Importar ${chosen.length} ${chosen.length === 1 ? "lançamento" : "lançamentos"}`}
                </button>
                {chosen.length > 0 && <p className="form-note">Entradas {money(totals.in)} · Saídas {money(totals.out)}</p>}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
