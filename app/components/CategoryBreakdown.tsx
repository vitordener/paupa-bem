"use client";

import { ArrowDown, ArrowUp, Settings2, X } from "lucide-react";

type Item = { categoryId: string; amount: number; kind: "income" | "expense" };

type Row = { id: string; category: string; amount: number; count: number; share: number; previous: number | null };

const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (value: number) => `${Math.round(value * 100)}%`;

function groupExpenses(items: Item[]) {
  const map = new Map<string, { amount: number; count: number }>();
  for (const t of items) {
    if (t.kind !== "expense") continue;
    const cur = map.get(t.categoryId) ?? { amount: 0, count: 0 };
    cur.amount += t.amount;
    cur.count += 1;
    map.set(t.categoryId, cur);
  }
  return map;
}

/**
 * Gastos do período por categoria: uma linha por categoria, da maior para a menor.
 * A barra mostra a fatia da categoria no total de despesas do período (o trilho = 100%).
 * Todos os valores ficam escritos na linha; nada depende de passar o mouse.
 */
export default function CategoryBreakdown({
  items, previousItems, previousLabel, periodLabel, names, selected, onSelect, onManage,
}: {
  items: Item[];
  /** Nome de cada categoria, pelo id. */
  names: Map<string, string>;
  onManage: () => void;
  /** Lançamentos do mês anterior, para comparação. null quando o período é "todo o período". */
  previousItems: Item[] | null;
  previousLabel: string;
  periodLabel: string;
  /** Id da categoria selecionada. */
  selected: string | null;
  onSelect: (categoryId: string | null) => void;
}) {
  const current = groupExpenses(items);
  // Sem nenhum gasto no mês anterior (ex.: primeiro mês de uso) a comparação não diz nada: omitimos.
  const previousMap = previousItems ? groupExpenses(previousItems) : null;
  const previous = previousMap && previousMap.size > 0 ? previousMap : null;
  const total = [...current.values()].reduce((s, v) => s + v.amount, 0);
  const rows: Row[] = [...current.entries()]
    .map(([id, v]) => ({
      id,
      category: names.get(id) ?? "Sem categoria",
      amount: v.amount,
      count: v.count,
      share: total > 0 ? v.amount / total : 0,
      previous: previous ? previous.get(id)?.amount ?? 0 : null,
    }))
    .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category));

  return (
    <div className="panel category-panel">
      <div className="panel-heading">
        <div>
          <h2>Gastos por categoria</h2>
          <p>{periodLabel}{total > 0 && <> · total <b className="category-total">{money(total)}</b></>}</p>
        </div>
        <div className="panel-actions">
          {selected && (
            <button type="button" className="chip chip-active" onClick={() => onSelect(null)} aria-label={`Remover filtro ${names.get(selected) ?? ""}`}>
              {names.get(selected)} <X size={12} />
            </button>
          )}
          <button type="button" className="chip" onClick={onManage}><Settings2 size={12} /> Gerenciar</button>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="empty">Nenhuma despesa neste período.</div>
      ) : (
        <>
          <ul className="category-list">
            {rows.map(r => {
              const delta = r.previous && r.previous > 0 ? (r.amount - r.previous) / r.previous : null;
              const isSelected = selected === r.id;
              return (
                <li key={r.id}>
                  <button
                    type="button"
                    className={`category-row${isSelected ? " selected" : ""}${selected && !isSelected ? " dimmed" : ""}`}
                    aria-pressed={isSelected}
                    onClick={() => onSelect(isSelected ? null : r.id)}
                    title={isSelected ? "Mostrar todas as categorias" : `Ver só os lançamentos de ${r.category}`}
                  >
                    <span className="category-line">
                      <span className="category-name">{r.category}</span>
                      <span className="category-value"><b>{money(r.amount)}</b><span className="category-share">{pct(r.share)}</span></span>
                    </span>
                    <span className="category-track" aria-hidden="true">
                      <span className="category-fill" style={{ width: `${Math.max(r.share * 100, 1.5)}%` }} />
                    </span>
                    <span className="category-meta">
                      {r.count} {r.count === 1 ? "lançamento" : "lançamentos"}
                      {r.previous !== null && (
                        r.previous === 0 ? <span> · sem gastos em {previousLabel}</span>
                        : delta !== null && Math.abs(delta) < 0.005 ? <span> · igual a {previousLabel}</span>
                        : delta !== null && (
                          <span className={delta > 0 ? "delta-up" : "delta-down"}>
                            {" · "}{delta > 0 ? <ArrowUp size={11} /> : <ArrowDown size={11} />}
                            {pct(Math.abs(delta))} {delta > 0 ? "a mais" : "a menos"} que {previousLabel}
                          </span>
                        )
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="category-hint">Toque numa categoria para ver só os lançamentos dela.</p>
        </>
      )}
    </div>
  );
}
