"use client";

import { CircleCheck, OctagonAlert, Settings2, TriangleAlert } from "lucide-react";
import { money, sortCategories, type Category, type Transaction } from "@/lib/finance";

type Status = "ok" | "warning" | "over";

/** A partir de 80% do limite a categoria fica em alerta; acima de 100%, estourada. */
const WARNING_AT = 0.8;

function statusOf(ratio: number): Status {
  if (ratio > 1) return "over";
  if (ratio >= WARNING_AT) return "warning";
  return "ok";
}

/**
 * Orçamento do mês: uma linha por categoria com limite, da mais apertada para a mais folgada.
 * A barra mostra quanto do limite já foi gasto (o trilho = 100% do limite).
 * O estado (dentro, perto, acima do limite) sempre vem com ícone e texto, nunca só com a cor.
 */
export default function BudgetPanel({
  categories, transactions, isMonth, periodLabel, daysLeft, selected, onSelect, onManage,
}: {
  categories: Category[];
  /** Lançamentos do mês escolhido. */
  transactions: Transaction[];
  /** false quando o período é "todo o período" (orçamento é mensal). */
  isMonth: boolean;
  periodLabel: string;
  /** Dias restantes no mês, só para o mês atual. */
  daysLeft: number | null;
  selected: string | null;
  onSelect: (categoryId: string | null) => void;
  onManage: (categoryId?: string) => void;
}) {
  const budgeted = sortCategories(categories.filter(c => c.kind === "expense" && c.monthlyLimit !== null));
  const spentBy = new Map<string, number>();
  for (const t of transactions) if (t.kind === "expense") spentBy.set(t.categoryId, (spentBy.get(t.categoryId) ?? 0) + t.amount);

  const rows = budgeted
    .map(c => {
      const limit = c.monthlyLimit!;
      const spent = spentBy.get(c.id) ?? 0;
      return { c, limit, spent, ratio: spent / limit };
    })
    .sort((a, b) => b.ratio - a.ratio);
  const totalLimit = rows.reduce((s, r) => s + r.limit, 0);
  const totalSpent = rows.reduce((s, r) => s + r.spent, 0);
  const overCount = rows.filter(r => r.ratio > 1).length;

  return (
    <div className="panel budget-panel">
      <div className="panel-heading">
        <div>
          <h2>Orçamento do mês</h2>
          <p>
            {!isMonth ? "Limites mensais por categoria."
              : rows.length === 0 ? periodLabel
              : <>Gasto <b className="category-total">{money(totalSpent)}</b> de {money(totalLimit)}{daysLeft !== null && <> · {daysLeft === 0 ? "último dia do mês" : `faltam ${daysLeft} ${daysLeft === 1 ? "dia" : "dias"}`}</>}</>}
          </p>
        </div>
        <div className="panel-actions">
          <button type="button" className="chip" onClick={() => onManage()}><Settings2 size={12} /> {rows.length ? "Limites" : "Definir limites"}</button>
        </div>
      </div>

      {!isMonth ? (
        <div className="empty">Escolha um mês para acompanhar o orçamento.</div>
      ) : rows.length === 0 ? (
        <div className="budget-empty">
          <p>Defina quanto quer gastar por mês em cada categoria, como <b>R$ 800 em Alimentação</b>. O PoupaBem avisa quando você chegar perto do limite.</p>
          <button type="button" className="primary-button" onClick={() => onManage()}>Definir limites</button>
        </div>
      ) : (
        <>
          {overCount > 0 && (
            <p className="budget-alert" role="status"><OctagonAlert size={15} /> {overCount === 1 ? "1 categoria passou do limite" : `${overCount} categorias passaram do limite`} neste mês.</p>
          )}
          <ul className="category-list">
            {rows.map(({ c, limit, spent, ratio }) => {
              const status = statusOf(ratio);
              const isSelected = selected === c.id;
              const rest = limit - spent;
              return (
                <li key={c.id}>
                  <button type="button"
                    className={`category-row budget-row ${status}${isSelected ? " selected" : ""}${selected && !isSelected ? " dimmed" : ""}`}
                    aria-pressed={isSelected}
                    onClick={() => onSelect(isSelected ? null : c.id)}
                    title={isSelected ? "Mostrar todas as categorias" : `Ver só os lançamentos de ${c.name}`}>
                    <span className="category-line">
                      <span className="category-name">{c.name}</span>
                      <span className="category-value"><b>{money(spent)}</b><span className="budget-of">de {money(limit)}</span></span>
                    </span>
                    <span className="budget-track" aria-hidden="true">
                      <span className="budget-fill" style={{ width: `${Math.min(ratio, 1) * 100}%` }} />
                    </span>
                    <span className={`budget-status ${status}`}>
                      {status === "over" ? <><OctagonAlert size={12} /> Acima do limite em {money(-rest)}</>
                        : status === "warning" ? <><TriangleAlert size={12} /> {rest === 0 ? "Limite atingido" : `Perto do limite · restam ${money(rest)}`}</>
                        : <><CircleCheck size={12} /> Restam {money(rest)}</>}
                      <span className="budget-pct">{Math.round(ratio * 100)}%</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
