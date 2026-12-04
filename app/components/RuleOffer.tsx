"use client";

import { useState } from "react";
import { Check, Wand2, X } from "lucide-react";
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

type Row = { value: string; state: "idle" | "saving" | "done" | "error"; error?: string };

export default function RuleOffer({ offer, onCreate, onClose }: {
  offer: RuleOfferData;
  onCreate: (rule: Omit<ImportRule, "id">) => Promise<unknown>;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => offer.suggestions.map(s => ({ value: s.pattern, state: "idle" })));
  const set = (i: number, r: Partial<Row>) => setRows(prev => prev.map((x, k) => (k === i ? { ...x, ...r } : x)));
  const allDone = rows.every(r => r.state === "done");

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
            ? <>Pronto: nos próximos extratos, {rows.length === 1 ? "esse lançamento já vem" : "esses lançamentos já vêm"} em <b>{offer.categoryName}</b>.</>
            : <>Usar <b>{offer.categoryName}</b> também nos próximos extratos? A regra vale para {offer.kind === "income" ? "entradas" : "saídas"} com este texto na descrição.</>}
        </p>
        <button type="button" className="icon-button rule-offer-close" aria-label={allDone ? "Fechar" : "Agora não"} title={allDone ? "Fechar" : "Agora não"} onClick={onClose}><X size={14} /></button>
      </div>
      <ul className="rule-offer-list">
        {offer.suggestions.map((s, i) => {
          const r = rows[i];
          return (
            <li key={s.pattern}>
              {r.state === "done" ? (
                <span className="rule-offer-done"><Check size={13} /> “{r.value}” → {offer.categoryName}</span>
              ) : (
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
