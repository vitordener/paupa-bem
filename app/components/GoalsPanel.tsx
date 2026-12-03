"use client";

import { CalendarClock, CircleCheck, PiggyBank, Plus, TriangleAlert } from "lucide-react";
import { goalStatus, money, shortMonth, type Goal } from "@/lib/finance";

/** Texto da situação da meta (sempre com ícone, nunca só cor). */
export function GoalStatusLine({ goal, saved, month }: { goal: Goal; saved: number; month: string }) {
  const s = goalStatus(goal, saved, month);
  if (s.kind === "reached") return <span className="goal-status reached"><CircleCheck size={12} /> Meta alcançada!</span>;
  if (s.kind === "late") return <span className="goal-status late"><TriangleAlert size={12} /> Prazo passou · faltam {money(s.remaining)}</span>;
  if (s.kind === "open") return <span className="goal-status"><PiggyBank size={12} /> Faltam {money(s.remaining)}</span>;
  return (
    <span className="goal-status">
      <CalendarClock size={12} />
      {s.monthsLeft === 1 ? <>Guarde {money(s.perMonth)} até o fim do mês</> : <>Guarde {money(s.perMonth)}/mês até {shortMonth(goal.deadline!)}</>}
    </span>
  );
}

/** Barra de progresso da meta (trilho = valor da meta). */
export function GoalBar({ ratio, reached }: { ratio: number; reached: boolean }) {
  return (
    <span className={`goal-track${reached ? " reached" : ""}`} aria-hidden="true">
      <span className="goal-fill" style={{ width: `${Math.min(ratio, 1) * 100}%` }} />
    </span>
  );
}

/** Metas de economia: quanto já foi guardado em cada uma e quanto falta. */
export default function GoalsPanel({
  goals, savedBy, month, onOpen, onCreate,
}: {
  goals: Goal[];
  savedBy: Map<string, number>;
  /** Mês atual (AAAA-MM), para calcular quanto guardar por mês. */
  month: string;
  onOpen: (goal: Goal) => void;
  onCreate: () => void;
}) {
  const totalSaved = goals.reduce((s, g) => s + (savedBy.get(g.id) ?? 0), 0);
  const totalTarget = goals.reduce((s, g) => s + g.target, 0);

  return (
    <div className="panel goals-panel" id="metas">
      <div className="panel-heading">
        <div>
          <h2>Metas</h2>
          <p>{goals.length === 0 ? "Junte dinheiro para o que importa." : <>Guardado <b className="category-total">{money(totalSaved)}</b> de {money(totalTarget)}</>}</p>
        </div>
        {goals.length > 0 && (
          <div className="panel-actions">
            <button type="button" className="chip" onClick={onCreate}><Plus size={12} /> Nova meta</button>
          </div>
        )}
      </div>

      {goals.length === 0 ? (
        <div className="budget-empty">
          <p>Crie uma meta, como <b>R$ 5.000 para uma viagem até julho</b>. O PoupaBem mostra quanto guardar por mês para chegar lá.</p>
          <button type="button" className="primary-button" onClick={onCreate}><Plus size={16} /> Criar meta</button>
        </div>
      ) : (
        <ul className="category-list">
          {goals.map(g => {
            const saved = savedBy.get(g.id) ?? 0;
            const ratio = saved / g.target;
            const reached = saved >= g.target;
            return (
              <li key={g.id}>
                <button type="button" className="category-row goal-row" onClick={() => onOpen(g)} title={`Guardar ou retirar de ${g.name}`}>
                  <span className="category-line">
                    <span className="category-name">{g.name}</span>
                    <span className="category-value"><b>{money(saved)}</b><span className="budget-of">de {money(g.target)}</span></span>
                  </span>
                  <GoalBar ratio={ratio} reached={reached} />
                  <span className="goal-line">
                    <GoalStatusLine goal={g} saved={saved} month={month} />
                    <span className="budget-pct">{Math.floor(ratio * 100)}%</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
