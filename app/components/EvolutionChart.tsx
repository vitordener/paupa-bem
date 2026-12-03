"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { money, monthLabel, monthlySeries, tinyMonth, type MonthPoint, type Transaction } from "@/lib/finance";

type View = "balance" | "net";

const GREEN = "var(--series-green)"; // saldo e sobra positiva (mesmo verde das receitas no app)
const CORAL = "var(--series-coral)"; // sobra negativa (mesmo coral das despesas)
const M = { top: 14, right: 18, bottom: 28, left: 58 };
const HEIGHT = 230;

/** Marcas de eixo "redondas" (0, 500, 1.000...) cobrindo [min, max]. */
export function niceTicks(min: number, max: number, count = 4) {
  if (min === max) { max = min + 1; }
  const raw = (max - min) / count;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(f => f * pow).find(s => s >= raw) ?? 10 * pow;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 100) / 100);
  return ticks;
}

/** Eixo: completo se nada passa de 10 mil; senão todo compacto (5 mil, 10 mil, 1,5 mi). Um estilo por eixo. */
export function tickFormatter(ticks: number[]) {
  const compact = ticks.some(t => Math.abs(t) >= 10_000);
  return (v: number) => v === 0 ? "0"
    : compact ? v.toLocaleString("pt-BR", { notation: "compact", maximumFractionDigits: 1 })
    : v.toLocaleString("pt-BR", { maximumFractionDigits: 0 });
}

/** Caminho de uma coluna com a ponta arredondada (4px) e a base reta no zero. */
export function columnPath(x: number, w: number, y0: number, y1: number) {
  const h = Math.abs(y1 - y0);
  const r = Math.min(4, w / 2, h);
  if (y1 < y0) { // para cima
    return `M${x},${y0} V${y1 + r} Q${x},${y1} ${x + r},${y1} H${x + w - r} Q${x + w},${y1} ${x + w},${y1 + r} V${y0} Z`;
  }
  return `M${x},${y0} V${y1 - r} Q${x},${y1} ${x + r},${y1} H${x + w - r} Q${x + w},${y1} ${x + w},${y1 - r} V${y0} Z`;
}

/**
 * Evolução mês a mês: saldo acumulado (linha) ou sobra de cada mês (colunas acima/abaixo do zero).
 * Passar o mouse (ou o foco do teclado) mostra os valores do mês; clicar abre o mês.
 */
export default function EvolutionChart({
  transactions, endMonth, selectedMonth, onSelectMonth,
}: {
  transactions: Transaction[];
  /** Último mês do gráfico (AAAA-MM). */
  endMonth: string;
  /** Mês aberto no painel (destacado), ou null em "todo o período". */
  selectedMonth: string | null;
  onSelectMonth: (month: string) => void;
}) {
  const [view, setView] = useState<View>("balance");
  const [showTable, setShowTable] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const data = useMemo(() => monthlySeries(transactions, endMonth), [transactions, endMonth]);
  const last = data[data.length - 1];

  const header = (
    <div className="panel-heading">
      <div>
        <h2>Evolução</h2>
        <p>
          {data.length < 2 ? "Seu dinheiro mês a mês."
            : view === "balance" ? <>Saldo acumulado em {monthLabel(last.month).toLowerCase()}: <b className="category-total">{money(last.balance)}</b></>
            : <>Quanto sobrou (receitas − despesas) em cada mês</>}
        </p>
      </div>
      {data.length >= 2 && (
        <div className="segmented evo-toggle" role="group" aria-label="Tipo de gráfico">
          <button type="button" className={view === "balance" ? "selected income-tab" : ""} aria-pressed={view === "balance"} onClick={() => setView("balance")}>Saldo acumulado</button>
          <button type="button" className={view === "net" ? "selected income-tab" : ""} aria-pressed={view === "net"} onClick={() => setView("net")}>Sobra do mês</button>
        </div>
      )}
    </div>
  );

  if (data.length < 2) {
    return (
      <div className="panel evolution-panel">
        {header}
        <div className="empty">O gráfico aparece quando houver lançamentos em pelo menos 2 meses.</div>
      </div>
    );
  }

  const values = view === "balance" ? data.map(d => d.balance) : data.map(d => d.net);
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  const tickLabel = tickFormatter(ticks);
  const yMin = ticks[0], yMax = ticks[ticks.length - 1];
  const plotW = Math.max(0, width - M.left - M.right);
  const plotH = HEIGHT - M.top - M.bottom;
  const band = plotW / data.length;
  const cx = (i: number) => M.left + band * i + band / 2;
  const y = (v: number) => M.top + plotH - ((v - yMin) / (yMax - yMin)) * plotH;
  const y0 = y(0);
  const labelEvery = band < 42 ? 2 : 1;

  const line = data.map((d, i) => `${i ? "L" : "M"}${cx(i)},${y(d.balance)}`).join(" ");
  const area = `${line} L${cx(data.length - 1)},${y0} L${cx(0)},${y0} Z`;
  const barW = Math.min(24, band * 0.6);

  const h = hover !== null ? data[hover] : null;
  // A dica fica ao lado da linha do mês (à direita na primeira metade, à esquerda na segunda).
  // Se não couber de nenhum lado (tela estreita), fica centralizada no mês, sem sair do gráfico.
  const TIP_W = 200;
  const tipStyle = (() => {
    if (hover === null) return {};
    const x = cx(hover);
    const fitsRight = x + 12 + TIP_W <= width, fitsLeft = x - 12 - TIP_W >= 0;
    if (fitsRight && (x < width / 2 || !fitsLeft)) return { left: x + 12 };
    if (fitsLeft) return { right: width - x + 12 };
    return { left: Math.min(Math.max(x - TIP_W / 2, 0), Math.max(0, width - TIP_W)) };
  })();

  return (
    <div className="panel evolution-panel">
      {header}
      <div className="evo-chart" ref={box} onPointerLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={HEIGHT} role="img"
            aria-label={view === "balance" ? "Gráfico de linha do saldo acumulado por mês" : "Gráfico de colunas da sobra de cada mês"}>
            {/* Grade e eixo Y */}
            {ticks.map(t => (
              <g key={t}>
                <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} className={t === 0 ? "evo-zero" : "evo-grid"} />
                <text x={M.left - 8} y={y(t)} className="evo-tick" textAnchor="end" dominantBaseline="middle">{tickLabel(t)}</text>
              </g>
            ))}
            {/* Mês aberto no painel: traço sob o nome do mês */}
            {data.map((d, i) => d.month === selectedMonth && (
              <rect key={`sel-${d.month}`} x={cx(i) - 12} y={HEIGHT - 3} width={24} height={2} rx={1} className="evo-selected" />
            ))}
            {/* Eixo X */}
            {data.map((d, i) => (i % labelEvery === (data.length - 1) % labelEvery) && (
              <text key={`x-${d.month}`} x={cx(i)} y={HEIGHT - 8} className={`evo-tick${d.month === selectedMonth ? " evo-tick-strong" : ""}`} textAnchor="middle">{tinyMonth(d.month)}</text>
            ))}

            {view === "balance" ? (
              <>
                <path d={area} style={{ fill: GREEN }} opacity={0.1} />
                <path d={line} fill="none" style={{ stroke: GREEN }} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {hover !== null && <line x1={cx(hover)} x2={cx(hover)} y1={M.top} y2={M.top + plotH} className="evo-crosshair" />}
                {(hover !== null ? [hover, data.length - 1] : [data.length - 1]).map(i => (
                  <circle key={`dot-${i}`} cx={cx(i)} cy={y(data[i].balance)} r={4.5} style={{ fill: GREEN, stroke: "var(--surface)" }} strokeWidth={2} />
                ))}
              </>
            ) : (
              data.map((d, i) => d.net !== 0 && (
                <path key={`bar-${d.month}`} d={columnPath(cx(i) - barW / 2, barW, y0, y(d.net))}
                  style={{ fill: d.net >= 0 ? GREEN : CORAL }} opacity={hover === null || hover === i ? 1 : 0.55} />
              ))
            )}

            {/* Áreas de toque: uma faixa por mês (maior que a marca) */}
            {data.map((d, i) => (
              <rect key={`hit-${d.month}`} x={M.left + band * i} y={M.top} width={band} height={plotH + M.bottom} fill="transparent"
                tabIndex={0} role="button" className="evo-hit"
                aria-label={`${monthLabel(d.month)}: saldo acumulado ${money(d.balance)}, sobra ${money(d.net)}. Abrir o mês.`}
                onPointerMove={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}
                onClick={() => onSelectMonth(d.month)}
                onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelectMonth(d.month); } }} />
            ))}
          </svg>
        )}
        {h && (
          <div className="evo-tooltip" style={tipStyle} role="status">
            <span className="evo-tip-title">{monthLabel(h.month)}</span>
            <TipRow value={h.balance} label="Saldo acumulado" strong={view === "balance"} keyColor={view === "balance" ? GREEN : undefined} />
            <TipRow value={h.net} label="Sobra do mês" strong={view === "net"} keyColor={view === "net" ? (h.net >= 0 ? GREEN : CORAL) : undefined} />
            <TipRow value={h.income} label="Receitas" />
            <TipRow value={h.expense} label="Despesas" />
          </div>
        )}
      </div>
      <div className="evo-foot">
        <span>Toque num mês para abri-lo.</span>
        <button type="button" className="text-button" aria-expanded={showTable} onClick={() => setShowTable(v => !v)}>{showTable ? "Esconder tabela" : "Ver como tabela"}</button>
      </div>
      {showTable && <EvolutionTable data={data} />}
    </div>
  );
}

function TipRow({ value, label, strong = false, keyColor }: { value: number; label: string; strong?: boolean; keyColor?: string }) {
  return (
    <span className={`evo-tip-row${strong ? " strong" : ""}`}>
      <i style={{ background: keyColor ?? "transparent" }} aria-hidden="true" />
      <b>{money(value)}</b> {label}
    </span>
  );
}

function EvolutionTable({ data }: { data: MonthPoint[] }) {
  return (
    <div className="evo-table-wrap">
      <table className="evo-table">
        <thead><tr><th>Mês</th><th>Receitas</th><th>Despesas</th><th>Sobra</th><th>Saldo acumulado</th></tr></thead>
        <tbody>
          {[...data].reverse().map(d => (
            <tr key={d.month}>
              <td>{monthLabel(d.month)}</td><td>{money(d.income)}</td><td>{money(d.expense)}</td>
              <td className={d.net < 0 ? "negative-text" : undefined}>{money(d.net)}</td><td>{money(d.balance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
