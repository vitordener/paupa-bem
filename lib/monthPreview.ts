// Prévia do resumo do mês (dia 1º) calculada no aparelho, com o mesmo texto da notificação (monthly.ts da função).
// Os números seguem monthly_push_summaries: entradas e saídas do mês, saídas do mês anterior e a maior categoria.
import { MONTHS, monthlyMessage, type Summary } from "../supabase/functions/monthly-summary/monthly.ts";
import type { PreviewData } from "./weekPreview.ts";

const round = (v: number) => Math.round(v * 100) / 100;
const shift = (ym: string, n: number) => {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
};

export type ClosedMonth = { month: string; label: string };

/** Últimos `n` meses fechados, do mais recente para o mais antigo (ex.: "novembro de 2026"). */
export function closedMonths(today: string, n = 12): ClosedMonth[] {
  return Array.from({ length: n }, (_, i) => {
    const month = shift(today.slice(0, 7), -(i + 1));
    return { month, label: `${MONTHS[Number(month.slice(5, 7)) - 1]} de ${month.slice(0, 4)}` };
  });
}

/** Números do mês `month` (AAAA-MM), no formato que a função usa. */
export function monthForPreview(d: PreviewData, month: string): Summary {
  const prevMonth = shift(month, -1);
  const cur = d.items.filter(t => t.date.slice(0, 7) === month);
  const prev = d.items.filter(t => t.kind === "expense" && t.date.slice(0, 7) === prevMonth);
  const names = new Map(d.categories.map(c => [c.id, c.name]));
  const byName = new Map<string, number>();
  for (const t of cur) {
    const name = names.get(t.categoryId);
    if (t.kind === "expense" && name !== undefined) byName.set(name, (byName.get(name) ?? 0) + t.amount);
  }
  let top: [string, number] | null = null;
  for (const entry of byName) if (!top || entry[1] > top[1]) top = entry;
  const sum = (kind: "income" | "expense") => round(cur.filter(t => t.kind === kind).reduce((s, t) => s + t.amount, 0));
  return {
    user_id: "",
    income: sum("income"),
    expense: sum("expense"),
    prev_expense: prev.length ? round(prev.reduce((s, t) => s + t.amount, 0)) : null,
    top_category: top ? top[0] : null,
    top_amount: top ? round(top[1]) : null,
    tx_count: cur.length,
  };
}

/** Título e texto da notificação do dia 1º para o mês fechado `month`. */
export function monthPreview(d: PreviewData, month: string) {
  return monthlyMessage(monthForPreview(d, month), month, false);
}
