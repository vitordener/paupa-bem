"use client";

import { useMemo, useState } from "react";
import { Check, Gauge } from "lucide-react";
import { money, parseAmount } from "@/lib/finance";
import { StoreError } from "@/lib/store";
import { limitForWeek, limitSuggestion, weekHistory, weekSummary, type LimitChange, type WeekItem } from "@/lib/week";

const SHORT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const LONG = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Esta semana (segunda a domingo): quanto já saiu, comparado com a semana passada até o mesmo dia. */
export default function WeekPanel({ items, today, nameOf, limit, limitHistory, onSaveLimit }: {
  items: WeekItem[];
  /** Hoje (AAAA-MM-DD), no fuso do usuário. */
  today: string;
  nameOf: (id: string) => string;
  /** Teto de gasto da semana (null = sem teto). */
  limit: number | null;
  /** Quando o teto mudou: cada semana passada usa o teto que valia nela. */
  limitHistory: LimitChange[];
  onSaveLimit: (amount: number | null) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const w = useMemo(() => weekSummary(items, today), [items, today]);
  const history = useMemo(() => weekHistory(items, today), [items, today]);
  const suggestion = useMemo(() => limitSuggestion(history), [history]);
  const [histFocus, setHistFocus] = useState<number | null>(null);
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

  function openEdit() {
    setValue(limit === null ? "" : limit.toFixed(2).replace(".", ","));
    setError("");
    setEditing(true);
  }
  async function save(remove = false) {
    const amount = remove ? null : parseAmount(value);
    if (!remove && (amount === null || amount <= 0)) { setError("Informe um valor maior que zero. Ex.: 500,00"); return; }
    setBusy(true);
    setError("");
    try {
      await onSaveLimit(amount);
      setEditing(false);
    } catch (e) {
      setError(e instanceof StoreError ? e.message : "Não foi possível salvar agora. Tente novamente.");
    } finally {
      setBusy(false);
    }
  }

  // Teto: quanto ainda dá para gastar até domingo (contando hoje).
  const daysLeft = 7 - todayIdx;
  const left = limit === null ? 0 : limit - w.spent;
  const used = limit === null ? 0 : w.spent / limit;
  const status = used > 1 ? "over" : used >= 0.8 ? "warning" : "ok";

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
      {editing ? (
        <form className="wk-limit-form" onSubmit={e => { e.preventDefault(); save(); }}>
          <label>Teto de gastos da semana (R$)
            <input autoFocus inputMode="decimal" value={value} onChange={e => setValue(e.target.value)} placeholder="Ex.: 500,00"
              onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); setEditing(false); } }} />
          </label>
          {suggestion && (() => {
            const asInput = (v: number) => v.toFixed(2).replace(".", ",");
            const picked = parseAmount(value);
            const options: [number, string][] = [[suggestion.suggested, "a média"], ...(suggestion.lower !== null ? [[suggestion.lower, "10% a menos"] as [number, string]] : [])];
            return (
              <div className="wk-limit-suggest" role="group" aria-label="Sugestão de teto">
                <p>Nas últimas {suggestion.weeks} semanas, você gastou em média <b>{money(suggestion.average)}</b> por semana
                  {suggestion.min !== suggestion.max && <> (de {money(suggestion.min)} a {money(suggestion.max)})</>}.</p>
                <div>
                  {options.map(([v, why]) => (
                    <button key={why} type="button" className={`chip${picked === v ? " chip-active" : ""}`} aria-pressed={picked === v}
                      onClick={() => { setValue(asInput(v)); setError(""); }}>
                      Usar {money(v)} <span>{why}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}
          {!suggestion && <p className="wk-limit-suggest wk-limit-nosuggest">Depois de 2 semanas completas com gastos, aqui aparece uma sugestão de valor com base na sua média.</p>}
          <p className="wk-limit-hint">Vale para toda semana, de segunda a domingo. Com as notificações ativadas (sino no topo), você recebe um aviso ao chegar a 80% e a 100% do teto, e o resumo de domingo diz se ficou dentro.</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="wk-limit-actions">
            {limit !== null && <button type="button" className="text-button wk-limit-remove" disabled={busy} onClick={() => save(true)}>Remover teto</button>}
            <button type="button" className="text-button" disabled={busy} onClick={() => setEditing(false)}>Cancelar</button>
            <button type="submit" className="primary-button" disabled={busy}><Check size={14} /> {busy ? "Salvando..." : "Salvar"}</button>
          </div>
        </form>
      ) : limit === null ? (
        <button type="button" className="link-button wk-limit-set" onClick={openEdit}><Gauge size={13} /> Definir teto da semana</button>
      ) : (
        <div className={`wk-limit ${status}`}>
          <div className="wk-limit-head">
            <span><b>{money(w.spent)}</b> de {money(limit)}</span>
            <button type="button" className="text-button" onClick={openEdit} aria-label="Mudar teto da semana">Mudar teto</button>
          </div>
          <span className="wk-limit-track" role="meter" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(w.spent, limit)}
            aria-label="Gasto da semana em relação ao teto">
            <span className="wk-limit-fill" style={{ width: `${Math.min(used, 1) * 100}%` }} />
          </span>
          <p className="wk-limit-text">
            {left < 0
              ? <><b>Passou {money(-left)} do teto.</b> Ainda {daysLeft === 1 ? "falta hoje" : `faltam ${daysLeft} dias`} até domingo.</>
              : left === 0
                ? <><b>Chegou ao teto.</b> {daysLeft === 1 ? "Hoje é o último dia da semana." : `Faltam ${daysLeft} dias até domingo.`}</>
                : <><b>Restam {money(left)}</b> até domingo{daysLeft > 1 ? <> · cerca de {money(Math.floor((left / daysLeft) * 100) / 100)}/dia nos {daysLeft} dias que faltam</> : " · hoje é o último dia"}.{status === "warning" && " Já usou mais de 80%."}</>}
          </p>
          {history.length >= 2 && (() => {
            // Cada semana com o teto que valia nela (antes de definir um teto: sem teto, em cinza).
            const weeks = history.map(x => ({ ...x, limit: limitForWeek(limitHistory, x.start) }));
            const withLimit = weeks.filter(x => x.limit !== null);
            const within = withLimit.filter(x => x.spent <= x.limit!).length;
            const top = Math.max(1, ...weeks.map(x => Math.max(x.spent, (x.limit ?? 0) * 1.15)));
            const hi = histFocus !== null && weeks[histFocus] ? histFocus : weeks.length - 1;
            const h = weeks[hi];
            const describe = (x: typeof h) => x.limit === null
              ? "sem teto nessa semana"
              : x.spent <= x.limit
                ? `dentro do teto de ${money(x.limit)} (sobraram ${money(x.limit - x.spent)})`
                : `${money(x.spent - x.limit)} acima do teto de ${money(x.limit)}`;
            return (
              <div className="wk-hist">
                <p className="wk-hist-title">
                  <b>Últimas {weeks.length} semanas:</b>{" "}
                  {withLimit.length === 0 ? "você ainda não tinha teto nelas" : `dentro do teto em ${within} de ${withLimit.length}`}
                  {withLimit.length > 0 && withLimit.length < weeks.length && ` (${weeks.length - withLimit.length} sem teto)`}
                </p>
                <div className="wk-hist-chart" role="group" aria-label="Gasto das últimas semanas comparado com o teto de cada semana">
                  {weeks.map((x, i) => (
                    <button key={x.start} type="button"
                      className={`wk-hist-bar${x.limit === null ? " none" : x.spent > x.limit ? " over" : ""}${i === hi ? " selected" : ""}`}
                      aria-pressed={i === hi} aria-label={`Semana de ${ddmm(x.start)} a ${ddmm(x.end)}: ${money(x.spent)}, ${describe(x)}`}
                      onMouseEnter={() => setHistFocus(i)} onFocus={() => setHistFocus(i)} onClick={() => setHistFocus(i)}>
                      {x.limit !== null && <i className="wk-hist-tick" style={{ bottom: `${(x.limit / top) * 100}%` }} aria-hidden="true" />}
                      <span style={{ height: `${Math.max((x.spent / top) * 100, x.spent > 0 ? 3 : 0)}%` }} />
                    </button>
                  ))}
                </div>
                <p className="wk-hist-axis" aria-hidden="true"><span>sem. de {ddmm(weeks[0].start)}</span><span>sem. passada</span></p>
                <p className="wk-hist-readout" aria-live="polite"><b>{ddmm(h.start)} a {ddmm(h.end)}:</b> {money(h.spent)} · {describe(h)}</p>
                <p className="wk-hist-note">Cada semana é comparada com o teto que valia nela (marca tracejada).{withLimit.length < weeks.length && " Em cinza, semanas sem teto."}</p>
              </div>
            );
          })()}
        </div>
      )}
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
