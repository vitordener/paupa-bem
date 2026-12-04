"use client";

import { useState } from "react";
import { Check, History, Wand2, X } from "lucide-react";
import { StoreError } from "@/lib/store";
import { matchRule, normalizePattern, suggestPattern, type ImportRule } from "@/lib/statement";

export type RuleSuggestion = { pattern: string; count: number; replaces: string | null };
export type RuleOfferData = { kind: "income" | "expense"; categoryId: string; categoryName: string; suggestions: RuleSuggestion[] };

/** Mostra no máximo 3 sugestões (as que cobrem mais lançamentos). */
const MAX = 3;

/**
 * Depois de mudar a categoria de vários lançamentos: que regras de importação valeriam a pena?
 * Agrupa pelo nome do estabelecimento (o mesmo texto que a importação sugere) e deixa de fora
 * o que as regras atuais já mandam para essa categoria ou que uma regra mais específica desviaria.
 */
export function suggestRules(
  items: { title: string; kind: "income" | "expense" }[],
  kind: "income" | "expense",
  categoryId: string,
  rules: ImportRule[],
  nameOf: (id: string) => string,
): RuleSuggestion[] {
  const groups = new Map<string, string[]>();
  for (const t of items) {
    if (t.kind !== kind) continue;
    const p = suggestPattern(t.title);
    if (p.length < 2) continue;
    groups.set(p, [...(groups.get(p) ?? []), t.title]);
  }
  const out: RuleSuggestion[] = [];
  for (const [pattern, titles] of groups) {
    if (titles.every(t => matchRule(t, kind, rules)?.categoryId === categoryId)) continue;
    const others = rules.filter(r => !(r.kind === kind && r.pattern === pattern));
    const candidate = { pattern, kind, categoryId };
    if (!titles.every(t => matchRule(t, kind, [...others, candidate]) === candidate)) continue;
    const same = rules.find(r => r.kind === kind && r.pattern === pattern);
    out.push({
      pattern, count: titles.length,
      replaces: same ? (same.categoryId ? `troca a regra que mandava para ${nameOf(same.categoryId)}` : "troca a regra que ignorava esse texto") : null,
    });
  }
  return out.sort((a, b) => b.count - a.count || a.pattern.localeCompare(b.pattern)).slice(0, MAX);
}

type Row = { value: string; state: "idle" | "saving" | "done" | "error"; error?: string; applying?: boolean; applied?: number };
type Tx = { id: string; title: string; kind: "income" | "expense"; categoryId: string; split?: string | null };

/** Lançamentos antigos que a regra pega e que estão em outra categoria (compras divididas ficam de fora). */
export function pendingForRule(rule: ImportRule, rules: ImportRule[], transactions: Tx[]) {
  if (!rule.categoryId) return [];
  return transactions.filter(t => !t.split && t.kind === rule.kind && t.categoryId !== rule.categoryId && matchRule(t.title, t.kind, rules)?.id === rule.id);
}

export default function RuleOffer({ offer, rules, transactions, nameOf, onCreate, onApply, onClose }: {
  offer: RuleOfferData;
  /** Regras atuais (já com as criadas aqui). */
  rules: ImportRule[];
  transactions: Tx[];
  nameOf: (id: string) => string;
  onCreate: (rule: Omit<ImportRule, "id">) => Promise<unknown>;
  /** Muda os antigos para a categoria da regra (com desfazer). */
  onApply: (ids: string[], categoryId: string) => Promise<void>;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => offer.suggestions.map(s => ({ value: s.pattern, state: "idle" })));
  const set = (i: number, r: Partial<Row>) => setRows(prev => prev.map((x, k) => (k === i ? { ...x, ...r } : x)));
  const allDone = rows.every(r => r.state === "done");

  async function apply(i: number, ids: string[]) {
    set(i, { applying: true, error: undefined });
    try {
      await onApply(ids, offer.categoryId);
      set(i, { applying: false, applied: ids.length });
    } catch (e) {
      set(i, { applying: false, error: e instanceof StoreError ? e.message : "Não foi possível mudar os lançamentos agora." });
    }
  }

  async function create(i: number) {
    const pattern = normalizePattern(rows[i].value);
    if (pattern.length < 2) { set(i, { state: "error", error: "Use pelo menos 2 letras." }); return; }
    set(i, { state: "saving", error: undefined });
    try {
      await onCreate({ pattern, kind: offer.kind, categoryId: offer.categoryId });
      set(i, { state: "done", value: pattern });
    } catch (e) {
      set(i, { state: "error", error: e instanceof StoreError ? e.message : "Não foi possível criar a regra agora." });
    }
  }

  return (
    <div className="rule-offer" role="region" aria-label="Sugestão de regra para os próximos extratos">
      <div className="rule-offer-head">
        <Wand2 size={15} aria-hidden="true" />
        <p>
          {allDone
            ? <>Pronto: nos próximos extratos, {offer.suggestions.reduce((n, x) => n + x.count, 0) === 1 ? "esse lançamento já vem" : "esses lançamentos já vêm"} em <b>{offer.categoryName}</b>.</>
            : <>Usar <b>{offer.categoryName}</b> também nos próximos extratos? A regra vale para {offer.kind === "income" ? "entradas" : "saídas"} com este texto na descrição.</>}
        </p>
        <button type="button" className="icon-button rule-offer-close" aria-label={allDone ? "Fechar" : "Agora não"} title={allDone ? "Fechar" : "Agora não"} onClick={onClose}><X size={14} /></button>
      </div>
      <ul className="rule-offer-list">
        {offer.suggestions.map((s, i) => {
          const r = rows[i];
          return (
            <li key={s.pattern}>
              {r.state === "done" ? (() => {
                const rule = rules.find(x => x.kind === offer.kind && x.pattern === r.value);
                const pending = rule ? pendingForRule(rule, rules, transactions) : [];
                const n = pending.length;
                return (
                  <>
                    <span className="rule-offer-done"><Check size={13} /> “{r.value}” → {offer.categoryName}</span>
                    {n > 0 && (
                      <div className="rule-offer-old" role="group" aria-label={`Lançamentos antigos com “${r.value}”`}>
                        <History size={14} aria-hidden="true" />
                        <p>
                          {n === 1 ? "Há 1 lançamento antigo" : `Há ${n} lançamentos antigos`} com “{r.value}” em outra categoria:{" "}
                          <span>{pending.slice(0, 3).map(t => `${t.title} (${nameOf(t.categoryId)})`).join(" · ")}{n > 3 ? ` · e mais ${n - 3}` : ""}</span>
                        </p>
                        <button type="button" className="chip rule-offer-create" disabled={r.applying} onClick={() => apply(i, pending.map(t => t.id))}>
                          {r.applying ? "Mudando..." : n === 1 ? "Mudar 1 lançamento" : `Mudar ${n} lançamentos`}
                        </button>
                      </div>
                    )}
                    {n === 0 && !!r.applied && (
                      <span className="rule-offer-applied" role="status">{r.applied === 1 ? "1 lançamento antigo também foi" : `${r.applied} lançamentos antigos também foram`} para {offer.categoryName}.</span>
                    )}
                    {r.error && <span className="form-error rule-offer-error" role="alert">{r.error}</span>}
                  </>
                );
              })() : (
                <form onSubmit={e => { e.preventDefault(); create(i); }}>
                  <input value={r.value} maxLength={60} aria-label={`Texto da regra (sugestão: ${s.pattern})`}
                    onChange={e => set(i, { value: e.target.value, state: "idle", error: undefined })} />
                  <span className="rule-offer-meta">
                    {s.count} {s.count === 1 ? "lançamento" : "lançamentos"}{s.replaces && <> · {s.replaces}</>}
                  </span>
                  <button type="submit" className="chip rule-offer-create" disabled={r.state === "saving"}>
                    {r.state === "saving" ? "Criando..." : "Criar regra"}
                  </button>
                  {r.state === "error" && <span className="form-error rule-offer-error" role="alert">{r.error}</span>}
                </form>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
