"use client";

import { ArrowDownLeft, ArrowUpRight, Repeat, Settings2 } from "lucide-react";
import { money, nextOccurrence, type RecurringRule } from "@/lib/finance";

/**
 * Recorrentes que ainda vão acontecer no mês atual (já passaram da data → viraram lançamentos).
 * Só aparece quando há alguma regra.
 */
export default function UpcomingPanel({
  rules, names, today, onManage,
}: {
  rules: RecurringRule[];
  names: Map<string, string>;
  /** Hoje (AAAA-MM-DD), no fuso do usuário. */
  today: string;
  onManage: () => void;
}) {
  if (rules.length === 0) return null;
  const month = today.slice(0, 7);
  const upcoming = rules
    .map(r => ({ r, date: nextOccurrence(r) }))
    .filter(x => x.date.startsWith(month) && x.date > today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.r.title.localeCompare(b.r.title));
  const incoming = upcoming.filter(x => x.r.kind === "income").reduce((s, x) => s + x.r.amount, 0);
  const outgoing = upcoming.filter(x => x.r.kind === "expense").reduce((s, x) => s + x.r.amount, 0);

  return (
    <div className="panel upcoming-panel">
      <div className="panel-heading">
        <div>
          <h2>Ainda neste mês</h2>
          <p>
            {upcoming.length === 0 ? "Todos os recorrentes do mês já foram lançados."
              : <>
                  {outgoing > 0 && <>Vão sair <b className="category-total">{money(outgoing)}</b></>}
                  {outgoing > 0 && incoming > 0 && " · "}
                  {incoming > 0 && <>vão entrar <b className="category-total">{money(incoming)}</b></>}
                </>}
          </p>
        </div>
        <div className="panel-actions">
          <button type="button" className="chip" onClick={onManage}><Settings2 size={12} /> Recorrentes</button>
        </div>
      </div>
      {upcoming.length > 0 && (
        <ul className="upcoming-list">
          {upcoming.map(({ r, date }) => (
            <li key={r.id}>
              <span className="upcoming-day"><b>{date.slice(8, 10)}</b><small>{new Date(`${date}T12:00:00`).toLocaleDateString("pt-BR", { month: "short" }).replace(".", "")}</small></span>
              <span className="transaction-info"><b>{r.title}</b><span><Repeat size={10} /> {names.get(r.categoryId) ?? "Sem categoria"}</span></span>
              <strong className={r.kind === "income" ? "amount-in" : "amount-out"}>
                {r.kind === "income" ? <ArrowDownLeft size={12} /> : <ArrowUpRight size={12} />} {money(r.amount)}
              </strong>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
