"use client";

import { useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, CircleCheck, FileUp, History, Pencil, Plus, Trash2, WandSparkles, X } from "lucide-react";
import { money, sortCategories, type Account, type Category, type Transaction, type TransactionInput } from "@/lib/finance";
import {
  decodeStatement, isDuplicate, looksLikeTransfer, matchRule, normalizePattern, parseStatement, StatementError, suggestCategory, suggestPattern,
  type ImportRule,
} from "@/lib/statement";
import { StoreError } from "@/lib/store";
import { AccountOptions } from "@/app/components/TransactionModal";

type Kind = "income" | "expense";
type Row = {
  key: number;
  date: string;
  title: string;
  amount: number;
  kind: Kind;
  /** Sugestão sem regra (histórico e palavras-chave). */
  suggested: string;
  duplicate: boolean;
  transfer: boolean;
  categoryId: string;
  selected: boolean;
  note: "duplicate" | "transfer" | "skip" | null;
  /** Categoria veio de uma regra da pessoa. */
  byRule: boolean;
  /** A pessoa mexeu na linha (categoria ou marcação): regras novas não desfazem. */
  touched: boolean;
};
type Draft = { pattern: string; kind: Kind; categoryId: string; fromKey: number | null; editing?: ImportRule };

const SKIP = "";
const brDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}`;

/** Aplica as regras (e, sem regra, a sugestão automática) a uma linha. */
function decorate(r: Row, rules: Omit<ImportRule, "id">[], validIds: Set<string>): Row {
  const rule = matchRule(r.title, r.kind, rules);
  if (rule && rule.categoryId === null) {
    return { ...r, categoryId: r.suggested, note: r.duplicate ? "duplicate" : "skip", selected: false, byRule: true, touched: false };
  }
  if (rule && rule.categoryId && validIds.has(rule.categoryId)) {
    const note = r.duplicate ? "duplicate" as const : null;
    return { ...r, categoryId: rule.categoryId, note, selected: note === null, byRule: true, touched: false };
  }
  const note = r.duplicate ? "duplicate" as const : r.transfer ? "transfer" as const : null;
  return { ...r, categoryId: r.suggested, note, selected: note === null, byRule: false, touched: false };
}

/** Importar extrato do banco (OFX ou CSV): escolher o arquivo, revisar e importar. */
export default function ImportModal({
  accounts, categories, transactions, defaultAccountId, rules, onSaveRule, onDeleteRule, onRecategorize, onImport, onClose, rulesOnly = false,
}: {
  /** Muda a categoria de lançamentos já feitos (aplicar uma regra ao passado). */
  onRecategorize: (ids: string[], categoryId: string) => Promise<void>;
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  defaultAccountId: string | null;
  rules: ImportRule[];
  onSaveRule: (input: Omit<ImportRule, "id">) => Promise<ImportRule>;
  onDeleteRule: (id: string) => Promise<void>;
  /** Abre direto na lista de regras (sem importar extrato). */
  rulesOnly?: boolean;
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
  const [showRules, setShowRules] = useState(rulesOnly);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ruleError, setRuleError] = useState("");
  const [ruleBusy, setRuleBusy] = useState(false);
  // Oferta de aplicar uma regra aos lançamentos antigos.
  const [offer, setOffer] = useState<{ rule: ImportRule; ids: string[] } | null>(null);
  const [offerBusy, setOfferBusy] = useState(false);
  const [offerDone, setOfferDone] = useState("");

  const byKind = useMemo(() => ({
    expense: sortCategories(categories.filter(c => c.kind === "expense")),
    income: sortCategories(categories.filter(c => c.kind === "income")),
  }), [categories]);
  const validIds = useMemo(() => new Set(categories.map(c => c.id)), [categories]);
  const catName = (id: string | null) => (id === null ? null : categories.find(c => c.id === id)?.name ?? "?");

  /** Lançamentos antigos que a regra pega e que estão em outra categoria. */
  function pendingFor(rule: ImportRule, all: ImportRule[]) {
    if (!rule.categoryId) return [];
    return transactions.filter(t => t.kind === rule.kind && t.categoryId !== rule.categoryId && matchRule(t.title, t.kind, all)?.id === rule.id);
  }

  function offerFor(rule: ImportRule, all: ImportRule[]) {
    setOfferDone("");
    const ids = pendingFor(rule, all).map(t => t.id);
    setOffer(ids.length ? { rule, ids } : null);
  }

  async function applyOffer() {
    if (!offer?.rule.categoryId) return;
    setOfferBusy(true);
    setRuleError("");
    try {
      await onRecategorize(offer.ids, offer.rule.categoryId);
      setOfferDone(`${offer.ids.length} ${offer.ids.length === 1 ? "lançamento foi" : "lançamentos foram"} para ${catName(offer.rule.categoryId)}.`);
      setOffer(null);
    } catch (e) {
      setRuleError(e instanceof StoreError ? e.message : "Não foi possível mudar os lançamentos agora. Tente novamente.");
    } finally {
      setOfferBusy(false);
    }
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    setError("");
    setFileName(file.name);
    setDraft(null);
    try {
      if (file.size > 5 * 1024 * 1024) throw new StatementError("Arquivo grande demais (máximo 5 MB). Exporte um período menor.");
      const parsed = parseStatement(decodeStatement(await file.arrayBuffer()));
      const target = accountId || null;
      const past = transactions.map(t => ({ title: t.title, categoryId: t.categoryId, kind: t.kind }));
      setRows(parsed.lines.map((l, key) => {
        const signed = parsed.positiveIsExpense ? -l.amount : l.amount;
        const kind: Kind = signed > 0 ? "income" : "expense";
        const amount = Math.abs(signed);
        const suggested = suggestCategory(l.description, kind, categories, past);
        const base: Row = {
          key, date: l.date, title: l.description, amount, kind, suggested,
          duplicate: isDuplicate({ date: l.date, amount, kind }, transactions, target),
          transfer: looksLikeTransfer(l.description),
          categoryId: suggested, selected: true, note: null, byRule: false, touched: false,
        };
        return decorate(base, rules, validIds);
      }));
    } catch (e) {
      setRows(null);
      setError(e instanceof StatementError ? e.message : "Não foi possível ler esse arquivo. Use o extrato em OFX ou CSV exportado pelo banco.");
    } finally {
      if (input.current) input.current.value = "";
    }
  }

  const update = (key: number, patch: Partial<Row>) => setRows(rs => rs && rs.map(r => (r.key === key ? { ...r, ...patch, touched: true } : r)));
  const chosen = rows?.filter(r => r.selected) ?? [];
  const totals = { in: chosen.filter(r => r.kind === "income").reduce((s, r) => s + r.amount, 0), out: chosen.filter(r => r.kind === "expense").reduce((s, r) => s + r.amount, 0) };
  const dupes = rows?.filter(r => r.note === "duplicate").length ?? 0;
  const transfers = rows?.filter(r => r.note === "transfer").length ?? 0;
  const ruled = rows?.filter(r => r.byRule).length ?? 0;

  // Quantas linhas do extrato a regra em edição pegaria.
  const draftPattern = draft ? normalizePattern(draft.pattern) : "";
  const draftHits = draft && rows && draftPattern.length >= 2
    ? rows.filter(r => r.kind === draft.kind && normalizePattern(r.title).includes(draftPattern)).length : 0;

  function newRule(row: Row | null) {
    setRuleError("");
    setDraft(row
      ? { pattern: suggestPattern(row.title), kind: row.kind, categoryId: row.note === "transfer" ? SKIP : row.categoryId, fromKey: row.key }
      : { pattern: "", kind: "expense", categoryId: byKind.expense[0]?.id ?? SKIP, fromKey: null });
  }

  async function saveRule() {
    if (!draft) return;
    if (draftPattern.length < 2) { setRuleError("Escreva pelo menos 2 letras do texto que aparece no extrato."); return; }
    setRuleBusy(true);
    setRuleError("");
    try {
      const saved = await onSaveRule({ pattern: draftPattern, kind: draft.kind, categoryId: draft.categoryId || null });
      let next = [...rules.filter(r => !(r.kind === saved.kind && r.pattern === saved.pattern)), saved];
      // Editando com outro texto: a regra antiga sai (com o mesmo texto ela já foi trocada).
      const old = draft.editing;
      if (old && old.pattern !== saved.pattern) {
        await onDeleteRule(old.id);
        next = next.filter(r => r.id !== old.id);
      }
      // Vale na hora para as linhas deste extrato que a regra pega (inclusive as que a pessoa mexeu).
      setRows(rs => rs && rs.map(r => (matchRule(r.title, r.kind, next)?.id === saved.id ? decorate(r, next, validIds) : r)));
      setDraft(null);
      offerFor(saved, next);
    } catch (e) {
      setRuleError(e instanceof StoreError ? e.message : "Não foi possível salvar a regra. Tente novamente.");
    } finally {
      setRuleBusy(false);
    }
  }

  async function removeRule(rule: ImportRule) {
    setRuleError("");
    try {
      await onDeleteRule(rule.id);
      if (offer?.rule.id === rule.id) setOffer(null);
      const next = rules.filter(r => r.id !== rule.id);
      setRows(rs => rs && rs.map(r => (!r.touched && r.byRule ? decorate(r, next, validIds) : r)));
    } catch (e) {
      setRuleError(e instanceof StoreError ? e.message : "Não foi possível excluir a regra. Tente novamente.");
    }
  }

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

  const close = () => { if (!busy && !ruleBusy && !offerBusy) onClose(); };

  const offerBox = offer ? (() => {
    const pending = transactions.filter(t => offer.ids.includes(t.id));
    const n = offer.ids.length;
    return (
      <div className="im-offer" role="group" aria-label="Aplicar regra aos lançamentos antigos">
        <History size={16} />
        <div>
          <p>{n === 1 ? "Encontrei 1 lançamento antigo" : `Encontrei ${n} lançamentos antigos`} com “{offer.rule.pattern}” em outra categoria. Mudar para <b>{catName(offer.rule.categoryId)}</b>?</p>
          <small>{pending.slice(0, 3).map(t => `${t.title} (${catName(t.categoryId)})`).join(" · ")}{n > 3 ? ` · e mais ${n - 3}` : ""}</small>
          <div className="im-offer-actions">
            <button type="button" className="text-button" onClick={() => setOffer(null)} disabled={offerBusy}>Agora não</button>
            <button type="button" className="primary-button" onClick={applyOffer} disabled={offerBusy}>{offerBusy ? "Mudando..." : n === 1 ? "Mudar 1 lançamento" : `Mudar ${n} lançamentos`}</button>
          </div>
        </div>
      </div>
    );
  })() : offerDone ? <p className="form-info im-offer-done" role="status"><CircleCheck size={13} className="inline-icon" /> {offerDone}</p> : null;

  const ruleEditor = draft && (
    <div className="im-rule-form" role="group" aria-label={draft.editing ? "Editar regra" : "Nova regra"}>
      <b>{draft.editing ? `Editar regra “${draft.editing.pattern}”` : draft.fromKey === null ? "Nova regra" : "Criar regra a partir desta movimentação"}</b>
      {draft.fromKey === null && !draft.editing && (
        <div className="segmented">
          {(["expense", "income"] as const).map(k => (
            <button key={k} type="button" className={`${k}-tab${draft.kind === k ? " selected" : ""}`}
              onClick={() => setDraft({ ...draft, kind: k, categoryId: byKind[k][0]?.id ?? SKIP })}>{k === "expense" ? "Saída" : "Entrada"}</button>
          ))}
        </div>
      )}
      <div className="form-two">
        <label>Quando a descrição tiver
          <input value={draft.pattern} maxLength={60} autoFocus onChange={e => setDraft({ ...draft, pattern: e.target.value })}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); saveRule(); } }} placeholder="ex.: uber" />
        </label>
        <label>{draft.kind === "expense" ? "Saídas" : "Entradas"} vão para
          <select value={draft.categoryId} onChange={e => setDraft({ ...draft, categoryId: e.target.value })}>
            {byKind[draft.kind].map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            <option value={SKIP}>Não importar (vem desmarcado)</option>
          </select>
        </label>
      </div>
      {!rows && draftPattern.length >= 2 && (() => {
        const all = [...rules.filter(r => r.id !== draft.editing?.id && !(r.kind === draft.kind && r.pattern === draftPattern)),
          { id: "draft", pattern: draftPattern, kind: draft.kind, categoryId: draft.categoryId || null }];
        const n = transactions.filter(t => t.kind === draft.kind && matchRule(t.title, t.kind, all)?.id === "draft").length;
        return <p className="im-rule-hits">{n === 0 ? "Nenhum lançamento seu tem esse texto ainda." : `Pegaria ${n} ${n === 1 ? "lançamento" : "lançamentos"} que você já tem.`}</p>;
      })()}
      {rows && draftPattern.length >= 2 && (
        <p className="im-rule-hits">{draftHits === 0 ? "Nenhuma movimentação deste extrato tem esse texto." : `Vale para ${draftHits} ${draftHits === 1 ? "movimentação" : "movimentações"} deste extrato.`}</p>
      )}
      {ruleError && <p className="form-error" role="alert">{ruleError}</p>}
      <div className="im-rule-actions">
        <button type="button" className="text-button" onClick={() => { setDraft(null); setRuleError(""); }} disabled={ruleBusy}>Cancelar</button>
        <button type="button" className="primary-button" onClick={saveRule} disabled={ruleBusy}>{ruleBusy ? "Salvando..." : "Salvar regra"}</button>
      </div>
    </div>
  );

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) close(); }}>
      <div className={`modal import-modal${rows && done === null && !showRules ? " wide" : ""}`} role="dialog" aria-modal="true" aria-labelledby="im-title">
        <div className="modal-head">
          <div><span className="eyebrow">{rulesOnly ? "REGRAS" : "IMPORTAR"}</span><h2 id="im-title">{showRules ? "Regras de importação" : "Extrato do banco"}</h2></div>
          <button type="button" className="icon-button" aria-label="Fechar" onClick={close}><X size={18} /></button>
        </div>
        {offerBox}

        {showRules ? (
          <>
            {!rulesOnly && (
              <button type="button" className="text-button im-back" onClick={() => { setShowRules(false); setDraft(null); setRuleError(""); }}>
                <ArrowLeft size={14} /> {rows ? "Voltar ao extrato" : "Voltar"}
              </button>
            )}
            <p className="am-hint">Defina uma vez e as próximas importações já vêm certas. Ex.: <b>uber</b> → Transporte; <b>pix de maria</b> → Aluguel; <b>pagamento de fatura</b> → não importar.</p>
            {rules.length === 0 && !draft && <p className="empty">Nenhuma regra ainda.</p>}
            {rules.length > 0 && (
              <ul className="im-rules">
                {[...rules].sort((a, b) => a.pattern.localeCompare(b.pattern)).map(r => (
                  <li key={r.id}>
                    <span className={`transaction-symbol ${r.kind}`} aria-hidden="true">{r.kind === "income" ? <ArrowDownLeft size={13} /> : <ArrowUpRight size={13} />}</span>
                    <span className="im-rule-text">
                      <b>“{r.pattern}”</b>
                      <small>
                        {r.categoryId === null ? "não importar" : catName(r.categoryId)}
                        {(() => {
                          const n = transactions.filter(t => t.kind === r.kind && matchRule(t.title, t.kind, rules)?.id === r.id).length;
                          return <> · {n === 0 ? "nenhum lançamento seu ainda" : `pega ${n} ${n === 1 ? "lançamento" : "lançamentos"}`}</>;
                        })()}
                      </small>
                    </span>
                    {(() => {
                      const n = pendingFor(r, rules).length;
                      return n > 0 && offer?.rule.id !== r.id ? (
                        <button type="button" className="text-button im-apply-old" onClick={() => offerFor(r, rules)}
                          title="Mudar a categoria dos lançamentos antigos que esta regra pega">Aplicar a {n} {n === 1 ? "antigo" : "antigos"}</button>
                      ) : null;
                    })()}
                    <button type="button" className="icon-button" aria-label={`Editar regra ${r.pattern}`} disabled={!!draft}
                      onClick={() => { setRuleError(""); setDraft({ pattern: r.pattern, kind: r.kind, categoryId: r.categoryId ?? SKIP, fromKey: null, editing: r }); }}><Pencil size={14} /></button>
                    <button type="button" className="icon-button" aria-label={`Excluir regra ${r.pattern}`} onClick={() => removeRule(r)}><Trash2 size={15} /></button>
                  </li>
                ))}
              </ul>
            )}
            {!draft && ruleError && <p className="form-error" role="alert">{ruleError}</p>}
            {draft ? ruleEditor : (
              <button type="button" className="receipt-add" onClick={() => newRule(null)}><Plus size={15} /> Nova regra</button>
            )}
          </>
        ) : done !== null ? (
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
            {!rows && (
              <button type="button" className="text-button im-rules-link" onClick={() => setShowRules(true)}>
                <WandSparkles size={14} /> Regras de importação{rules.length > 0 ? ` (${rules.length})` : ""}
              </button>
            )}

            {error && <p className="form-error" role="alert">{error}</p>}

            {rows && (
              <>
                <div className="im-summary">
                  <span><b>{fileName}</b> · {rows.length} {rows.length === 1 ? "movimentação" : "movimentações"}</span>
                  {ruled > 0 && <span className="im-tag rule">{ruled} por regra</span>}
                  {dupes > 0 && <span className="im-tag dup">{dupes} já {dupes === 1 ? "existe" : "existem"}</span>}
                  {transfers > 0 && <span className="im-tag tr">{transfers} {transfers === 1 ? "parece" : "parecem"} transferência</span>}
                  <button type="button" className="text-button" onClick={() => setShowRules(true)}>Regras{rules.length > 0 ? ` (${rules.length})` : ""}</button>
                  <button type="button" className="text-button" onClick={() => setRows(rs => rs && rs.map(r => ({ ...r, selected: !rs.every(x => x.selected), touched: true })))}>
                    {rows.every(r => r.selected) ? "Desmarcar todas" : "Marcar todas"}
                  </button>
                </div>
                {ruleEditor}
                <ul className="im-list">
                  {rows.map(r => (
                    <li key={r.key} className={`im-row${r.selected ? "" : " off"}${draft?.fromKey === r.key ? " editing" : ""}`}>
                      <input type="checkbox" checked={r.selected} onChange={e => update(r.key, { selected: e.target.checked })} aria-label={`Importar ${r.title}`} />
                      <span className={`transaction-symbol ${r.kind}`} aria-hidden="true">{r.kind === "income" ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}</span>
                      <span className="im-info">
                        <b title={r.title}>{r.title}</b>
                        <small>
                          {brDate(r.date)}
                          {r.note === "duplicate" && <span className="im-tag dup">já existe</span>}
                          {r.note === "transfer" && <span className="im-tag tr">transferência?</span>}
                          {r.note === "skip" && <span className="im-tag rule">regra: não importar</span>}
                          {r.byRule && r.note !== "skip" && <span className="im-tag rule">regra</span>}
                        </small>
                      </span>
                      <select className="im-cat" value={r.categoryId} onChange={e => update(r.key, { categoryId: e.target.value, byRule: false })} aria-label={`Categoria de ${r.title}`}>
                        {byKind[r.kind].map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <button type="button" className={`im-rule-btn${r.touched && !r.byRule ? " hint" : ""}`} onClick={() => newRule(r)}
                        aria-label={`Criar regra para ${r.title}`} title="Sempre usar esta categoria para descrições assim">
                        <WandSparkles size={14} />
                      </button>
                      <strong className={r.kind === "income" ? "amount-in" : "amount-out"}>{r.kind === "income" ? "+" : "−"} {money(r.amount)}</strong>
                    </li>
                  ))}
                </ul>
                <p className="am-hint">Pagamentos de fatura e transferências entre suas contas vêm desmarcados: eles não são receita nem despesa. Lançamentos com a mesma data e valor de um que já existe também. Toque em <WandSparkles size={11} aria-label="criar regra" /> para que descrições assim sempre caiam na mesma categoria.</p>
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
