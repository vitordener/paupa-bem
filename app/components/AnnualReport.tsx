"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDownLeft, ArrowUpRight, CalendarRange, Download, FileText, PiggyBank, Wallet, X } from "lucide-react";
import { money, monthLabel, todayLocal, type Category, type Transaction } from "@/lib/finance";
import { reportYears, yearReport, type ReportMonth } from "@/lib/report";
import { columnPath, niceTicks, tickFormatter } from "@/app/components/EvolutionChart";

const pct = (v: number) => `${Math.round(v * 100)}%`;
const shortMonth = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("pt-BR", { month: "short" }).replace(".", "");
};
const longMonth = (month: string) => monthLabel(month).split(" ")[0].toLowerCase();

/** Relatório do ano inteiro (com opção de salvar em PDF pela impressão do navegador). */
export default function AnnualReport({ transactions, categories, onClose }: {
  transactions: Transaction[];
  categories: Category[];
  onClose: () => void;
}) {
  const today = todayLocal();
  const years = useMemo(() => reportYears(transactions, today), [transactions, today]);
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const names = useMemo(() => new Map(categories.map(c => [c.id, c.name])), [categories]);
  const rep = useMemo(() => yearReport(transactions, year, names, today), [transactions, year, names, today]);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function savePdf() {
    // Imprime só o relatório, sempre no tema claro; depois volta como estava.
    const html = document.documentElement;
    const theme = html.dataset.theme;
    html.dataset.theme = "light";
    document.body.classList.add("printing-report");
    const restore = () => {
      if (theme) html.dataset.theme = theme;
      document.body.classList.remove("printing-report");
      window.removeEventListener("afterprint", restore);
    };
    window.addEventListener("afterprint", restore);
    window.print();
  }

  if (!mounted) return null;
  const isCurrent = String(year) === today.slice(0, 4);

  return createPortal(
    <div className="modal-backdrop report-root" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal report-modal" role="dialog" aria-modal="true" aria-labelledby="rep-title">
        <div className="modal-head rep-head">
          <div>
            <span className="eyebrow">RELATÓRIO ANUAL</span>
            <h2 id="rep-title">Seu {year}{isCurrent && rep.count > 0 && <small> até {longMonth(today.slice(0, 7))}</small>}</h2>
          </div>
          <div className="rep-actions no-print">
            <label className="rep-year">
              <span className="sr-only">Ano</span>
              <select value={year} onChange={e => setYear(Number(e.target.value))} aria-label="Ano do relatório">
                {years.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
            </label>
            <button type="button" className="chip rep-pdf" onClick={savePdf} disabled={rep.count === 0}><Download size={14} /> Salvar PDF</button>
            <button type="button" className="icon-button" aria-label="Fechar" onClick={onClose}><X size={18} /></button>
          </div>
        </div>
        <p className="print-only rep-print-note">PoupaBem · gerado em {today.slice(8, 10)}/{today.slice(5, 7)}/{today.slice(0, 4)}</p>

        {rep.count === 0 ? (
          <div className="empty">Nenhum lançamento em {year}.</div>
        ) : (
          <>
            <div className="rep-tiles">
              <div className="rep-tile"><span className="round-icon green"><ArrowDownLeft size={16} /></span><small>Entrou</small><b>{money(rep.income)}</b></div>
              <div className="rep-tile"><span className="round-icon coral"><ArrowUpRight size={16} /></span><small>Saiu</small><b>{money(rep.expense)}</b>
                {rep.vsPrevious !== null && <em>{pct(Math.abs(rep.vsPrevious))} {rep.vsPrevious >= 0 ? "a mais" : "a menos"} que {year - 1}</em>}</div>
              <div className="rep-tile"><span className="round-icon"><Wallet size={16} /></span><small>{rep.net >= 0 ? "Sobrou" : "Faltou"}</small>
                <b className={rep.net < 0 ? "amount-out" : undefined}>{money(Math.abs(rep.net))}</b>
                {rep.savedShare !== null && rep.net > 0 && <em>{pct(rep.savedShare)} do que entrou</em>}</div>
              <div className="rep-tile"><span className="round-icon purple"><CalendarRange size={16} /></span><small>Gasto médio por mês</small><b>{money(rep.avgExpense)}</b>
                {rep.monthsCounted > 0 && <em>em {rep.monthsCounted} {rep.monthsCounted === 1 ? "mês" : "meses"}</em>}</div>
            </div>

            <section className="rep-section">
              <h3>Mês a mês</h3>
              <MonthsChart months={rep.months} />
            </section>

            <div className="rep-two">
              <section className="rep-section">
                <h3>Para onde foi o dinheiro</h3>
                {rep.categories.length === 0 ? <p className="rep-muted">Nenhum gasto no ano.</p> : (
                  <ul className="rep-cats">
                    {rep.categories.map(c => (
                      <li key={c.id ?? "outras"}>
                        <div className="rep-cat-top"><span>{c.name}</span><b>{money(c.amount)}</b></div>
                        <div className="rep-track" aria-hidden="true"><i style={{ width: `${Math.max(c.share * 100, 0.5)}%` }} /></div>
                        <small>{pct(c.share)} dos gastos · {c.count} {c.count === 1 ? "lançamento" : "lançamentos"}</small>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
              <section className="rep-section">
                <h3>Destaques</h3>
                <ul className="rep-highlights">
                  {rep.biggest && <li><ArrowUpRight size={15} /><span>Maior gasto<b>{rep.biggest.title} · {money(rep.biggest.amount)}</b><small>{rep.biggest.date.slice(8, 10)}/{rep.biggest.date.slice(5, 7)} · {names.get(rep.biggest.categoryId) ?? "Sem categoria"}</small></span></li>}
                  {rep.priciest && <li><Wallet size={15} /><span>Mês que mais gastou<b>{monthLabel(rep.priciest.month)} · {money(rep.priciest.expense)}</b></span></li>}
                  {rep.bestMonth && <li><PiggyBank size={15} /><span>Mês que mais sobrou<b>{monthLabel(rep.bestMonth.month)} · {money(rep.bestMonth.net)}</b></span></li>}
                  {rep.categories[0]?.id && <li><CalendarRange size={15} /><span>Maior categoria<b>{rep.categories[0].name} · {pct(rep.categories[0].share)} dos gastos</b></span></li>}
                  <li><FileText size={15} /><span>Movimentações<b>{rep.count} no ano</b></span></li>
                </ul>
              </section>
            </div>

            <section className="rep-section">
              <h3>Tabela do ano</h3>
              <div className="rep-table-wrap">
                <table className="rep-table">
                  <thead><tr><th scope="col">Mês</th><th scope="col">Entrou</th><th scope="col">Saiu</th><th scope="col">Sobrou</th></tr></thead>
                  <tbody>
                    {rep.months.map(m => (
                      <tr key={m.month} className={m.income || m.expense ? undefined : "rep-empty-row"}>
                        <th scope="row">{monthLabel(m.month).split(" ")[0]}</th>
                        <td>{money(m.income)}</td><td>{money(m.expense)}</td>
                        <td className={m.net < 0 ? "amount-out" : undefined}>{m.net < 0 ? "−" : ""}{money(Math.abs(m.net))}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr><th scope="row">Total</th><td>{money(rep.income)}</td><td>{money(rep.expense)}</td>
                    <td className={rep.net < 0 ? "amount-out" : undefined}>{rep.net < 0 ? "−" : ""}{money(Math.abs(rep.net))}</td></tr></tfoot>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}

const H = 220;
const MG = { top: 12, right: 8, bottom: 26, left: 52 };

/** Colunas lado a lado: entrou (verde) e saiu (coral) em cada mês. */
function MonthsChart({ months }: { months: ReportMonth[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const ticks = niceTicks(0, Math.max(1, ...months.map(m => Math.max(m.income, m.expense))));
  const label = tickFormatter(ticks);
  const yMax = ticks[ticks.length - 1];
  const plotW = Math.max(0, width - MG.left - MG.right), plotH = H - MG.top - MG.bottom;
  const band = plotW / 12;
  const barW = Math.max(3, Math.min(16, (band - 8) / 2));
  const y = (v: number) => MG.top + plotH - (v / yMax) * plotH;
  const y0 = y(0);
  const h = hover !== null ? months[hover] : null;
  const tipLeft = hover === null ? 0 : Math.min(Math.max(MG.left + band * hover + band / 2 - 90, 0), Math.max(0, width - 180));

  return (
    <div className="rep-chart" ref={box} onPointerLeave={() => setHover(null)}>
      <div className="rep-legend" aria-hidden="true"><span><i className="in" />Entrou</span><span><i className="out" />Saiu</span></div>
      {width > 0 && (
        <svg width={width} height={H} viewBox={`0 0 ${width} ${H}`} role="img" aria-label="Gráfico de colunas: quanto entrou e quanto saiu em cada mês do ano">
          {ticks.map(t => (
            <g key={t}>
              <line x1={MG.left} x2={width - MG.right} y1={y(t)} y2={y(t)} className={t === 0 ? "evo-zero" : "evo-grid"} />
              <text x={MG.left - 8} y={y(t)} className="evo-tick" textAnchor="end" dominantBaseline="middle">{label(t)}</text>
            </g>
          ))}
          {months.map((m, i) => {
            const cx = MG.left + band * i + band / 2;
            return (
              <g key={m.month}>
                {hover === i && <rect x={cx - band / 2 + 1} y={MG.top} width={band - 2} height={plotH} rx={4} className="rep-hover-band" />}
                {m.income > 0 && <path d={columnPath(cx - barW - 1, barW, y0, y(m.income))} fill="var(--series-green)" />}
                {m.expense > 0 && <path d={columnPath(cx + 1, barW, y0, y(m.expense))} fill="var(--series-coral)" />}
                {(band >= 34 || i % 2 === 0) && <text x={cx} y={H - 8} className="evo-tick" textAnchor="middle">{shortMonth(m.month)}</text>}
                <rect x={cx - band / 2} y={MG.top} width={band} height={plotH} fill="transparent" className="evo-hit"
                  tabIndex={0} role="button" aria-label={`${monthLabel(m.month)}: entrou ${money(m.income)}, saiu ${money(m.expense)}`}
                  onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} />
              </g>
            );
          })}
        </svg>
      )}
      {h && (
        <div className="evo-tooltip rep-tooltip" style={{ left: tipLeft, width: 180 }} role="status">
          <div className="evo-tip-title">{monthLabel(h.month)}</div>
          <div className="evo-tip-row"><i style={{ background: "var(--series-green)" }} />Entrou <b>{money(h.income)}</b></div>
          <div className="evo-tip-row"><i style={{ background: "var(--series-coral)" }} />Saiu <b>{money(h.expense)}</b></div>
          <div className="evo-tip-row strong">{h.net >= 0 ? "Sobrou" : "Faltou"} <b>{money(Math.abs(h.net))}</b></div>
        </div>
      )}
    </div>
  );
}
