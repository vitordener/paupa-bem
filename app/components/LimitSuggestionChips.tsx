"use client";

import { money, parseAmount } from "@/lib/finance";
import type { LimitSuggestion } from "@/lib/week";

const asInput = (v: number) => v.toFixed(2).replace(".", ",");

/** Média das últimas semanas e botões que preenchem o campo do teto (a média e uma meta 10% menor). */
export default function LimitSuggestionChips({ suggestion, value, onPick, what }: {
  suggestion: LimitSuggestion | null;
  /** Texto atual do campo (para marcar o botão escolhido). */
  value: string;
  onPick: (value: string) => void;
  /** Complemento do "você gastou", ex.: " em Delivery". */
  what?: string;
}) {
  if (!suggestion) {
    return <p className="wk-limit-suggest wk-limit-nosuggest">Depois de 2 semanas completas com gastos{what}, aqui aparece uma sugestão de valor com base na sua média.</p>;
  }
  const picked = parseAmount(value);
  const options: [number, string][] = [[suggestion.suggested, "a média"]];
  if (suggestion.lower !== null) options.push([suggestion.lower, "10% a menos"]);
  return (
    <div className="wk-limit-suggest" role="group" aria-label="Sugestão de teto">
      <p>Nas últimas {suggestion.weeks} semanas, você gastou{what} em média <b>{money(suggestion.average)}</b> por semana
        {suggestion.min !== suggestion.max && <> (de {money(suggestion.min)} a {money(suggestion.max)})</>}.</p>
      <div>
        {options.map(([v, why]) => (
          <button key={why} type="button" className={`chip${picked === v ? " chip-active" : ""}`} aria-pressed={picked === v}
            onClick={() => onPick(asInput(v))}>
            Usar {money(v)} <span>{why}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
