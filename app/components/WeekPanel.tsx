"use client";

import { useMemo, useState } from "react";
import { money } from "@/lib/finance";
import { weekSummary, type WeekItem } from "@/lib/week";

const SHORT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const LONG = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Esta semana (segunda a domingo): quanto já saiu, comparado com a semana passada até o mesmo dia. */
export default function WeekPanel({ items, today, nameOf }: {
  items: WeekItem[];
  /** Hoje (AAAA-MM-DD), no fuso do usuário. */
  today: string;
  nameOf: (id: string) => string;
}) {
  const w = useMemo(() => weekSummary(items, today), [items, today]);
  const todayIdx = w.days.findIndex(d => d.date === today);
  const [focus, setFocus] = useState(todayIdx);
  const max = Math.max(1, ...w.days.map(d => Math.max(d.future ? 0 : d.spent, d.prev)));
  const sel = w.days[focus] ?? w.days[todayIdx];
  const selIdx = w.days.indexOf(sel);

  let compare: string;
  if (w.change !== null) {
    compare = w.change === 0 ? "O mesmo que a semana passada até " : `${Math.abs(w.change)}% ${w.change > 0 ? "a mais" : "a menos"} que a semana passada até `;
    compare += `${LONG[todayIdx]} (${money(w.prevSame)}).`;
  } else if (w.spent === 0 && w.prevSame === 0) {
    compare = todayIdx === 0 ? "A semana começou hoje." : "Nenhum gasto nesta semana nem na passada até agora.";
  } else if (w.spent === 0) {
    compare = `Nenhum gasto ainda. Na semana passada, até ${LONG[todayIdx]}, foram ${money(w.prevSame)}.`;
  } else {
    compare = `Na semana passada, até ${LONG[todayIdx]}, você não tinha gastado nada.`;
  }

  return (
    <div className="panel week-panel">
      <div className="panel-heading">
        <div>
          <h2>Esta semana</h2>
          <p>Segunda, {ddmm(w.start)} a domingo, {ddmm(w.end)}</p>
        </div>
      </div>
      <div className="wk-total">{money(w.spent)}<span>gastos até hoje</span></div>
      <p className={`wk-compare${w.change !== null ? (w.change > 0 ? " up" : w.change < 0 ? " down" : "") : ""}`}>{compare}</p>
      {w.top && <p className="wk-top">Maior gasto: <b>{nameOf(w.top.categoryId)}</b> ({money(w.top.amount)})</p>}

      <div className="wk-chart" role="group" aria-label="Gastos por dia: esta semana e semana passada">
        {w.days.map((d, i) => (
          <button key={d.date} type="button" className={`wk-day${i === selIdx ? " selected" : ""}${d.date === today ? " today" : ""}`}
            aria-pressed={i === selIdx}
            aria-label={`${LONG[i]}, ${ddmm(d.date)}: ${d.future ? "ainda não chegou" : money(d.spent)}; semana passada ${money(d.prev)}`}
            onMouseEnter={() => setFocus(i)} onFocus={() => setFocus(i)} onClick={() => setFocus(i)}>
            <span className="wk-bars" aria-hidden="true">
              <i className="wk-prev" style={{ height: `${(d.prev / max) * 100}%` }} />
              <i className="wk-cur" style={{ height: d.future ? 0 : `${(d.spent / max) * 100}%` }} />
            </span>
            <span className="wk-label" aria-hidden="true">{SHORT[i]}</span>
          </button>
        ))}
      </div>
      <div className="wk-foot">
        <span className="wk-legend" aria-hidden="true"><span><i className="wk-cur" /> Esta semana</span><span><i className="wk-prev" /> Semana passada</span></span>
        <p className="wk-readout" aria-live="polite">
          <b>{SHORT[selIdx]} {ddmm(sel.date)}:</b> {sel.future ? "ainda não chegou" : money(sel.spent)} · semana passada {money(sel.prev)}
        </p>
      </div>
    </div>
  );
}
