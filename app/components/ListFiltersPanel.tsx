"use client";

import { useState } from "react";
import { amountToInput, countFilters, parseAmount, type ListFilters, type ListType } from "@/lib/finance";

const TYPES: { value: ListType; label: string }[] = [
  { value: "all", label: "Todas" },
  { value: "income", label: "Receitas" },
  { value: "expense", label: "Despesas" },
  { value: "transfer", label: "Transferências" },
];

/** Filtros da lista: tipo, faixa de valor e intervalo de datas. Aplicam na hora. */
export default function ListFiltersPanel({
  value, onChange, minDate, maxDate,
}: {
  value: ListFilters;
  onChange: (f: ListFilters) => void;
  /** Limites do período escolhido (vazio = sem limite). */
  minDate?: string;
  maxDate?: string;
}) {
  const [minText, setMinText] = useState(value.min !== null ? amountToInput(value.min) : "");
  const [maxText, setMaxText] = useState(value.max !== null ? amountToInput(value.max) : "");
  const minBad = minText.trim() !== "" && parseAmount(minText) === null;
  const maxBad = maxText.trim() !== "" && parseAmount(maxText) === null;
  const swapped = value.min !== null && value.max !== null && value.min > value.max;
  const datesSwapped = !!value.from && !!value.to && value.from > value.to;

  function setAmount(which: "min" | "max", text: string) {
    (which === "min" ? setMinText : setMaxText)(text);
    const parsed = text.trim() === "" ? null : parseAmount(text);
    // Valor inválido não muda o filtro (o aviso aparece embaixo).
    if (text.trim() === "" || parsed !== null) onChange({ ...value, [which]: parsed });
  }

  function clear() {
    setMinText("");
    setMaxText("");
    onChange({ type: "all", min: null, max: null, from: null, to: null });
  }

  return (
    <div className="list-filters" role="group" aria-label="Filtros da lista">
      <div className="lf-types" role="radiogroup" aria-label="Tipo">
        {TYPES.map(t => (
          <button key={t.value} type="button" role="radio" aria-checked={value.type === t.value}
            className={`chip${value.type === t.value ? " chip-active" : ""}`}
            onClick={() => onChange({ ...value, type: t.value })}>{t.label}</button>
        ))}
      </div>
      <div className="lf-grid">
        <label>Valor de (R$)
          <input inputMode="decimal" value={minText} placeholder="0,00" aria-invalid={minBad} onChange={e => setAmount("min", e.target.value)} />
        </label>
        <label>até (R$)
          <input inputMode="decimal" value={maxText} placeholder="sem limite" aria-invalid={maxBad} onChange={e => setAmount("max", e.target.value)} />
        </label>
        <label>Data de
          <input type="date" value={value.from ?? ""} min={minDate} max={maxDate} onChange={e => onChange({ ...value, from: e.target.value || null })} />
        </label>
        <label>até
          <input type="date" value={value.to ?? ""} min={minDate} max={maxDate} onChange={e => onChange({ ...value, to: e.target.value || null })} />
        </label>
      </div>
      {(minBad || maxBad) && <p className="lf-warn" role="alert">Valor inválido. Ex.: 50 ou 1.250,00</p>}
      {swapped && <p className="lf-warn" role="alert">O valor mínimo está maior que o máximo.</p>}
      {datesSwapped && <p className="lf-warn" role="alert">A data inicial está depois da final.</p>}
      {countFilters(value) > 0 && <button type="button" className="text-button lf-clear" onClick={clear}>Limpar filtros</button>}
    </div>
  );
}
