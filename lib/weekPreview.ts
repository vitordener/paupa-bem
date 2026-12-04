// Prévia do resumo de domingo calculada no aparelho, com o mesmo texto da notificação (weekly.ts da função).
// Os números seguem weekly_push_summaries_v3: semana de segunda a domingo, semana anterior, maior categoria,
// teto que valia na semana e tetos por categoria de hoje.
import { weeklyMessage, type Week } from "../supabase/functions/monthly-summary/weekly.ts";
import { addDays, limitForWeek, type LimitChange, type WeekItem } from "./week.ts";

export type PreviewCategory = { id: string; name: string; weeklyLimit: number | null };
export type PreviewData = { items: WeekItem[]; categories: PreviewCategory[]; limit: number | null; limitHistory: LimitChange[] };

const round = (v: number) => Math.round(v * 100) / 100;

/** Números da semana que termina no domingo `end`, no formato que a função usa. */
export function weekForPreview(d: PreviewData, end: string): Week {
  const start = addDays(end, -6), prevStart = addDays(end, -13), prevEnd = addDays(end, -7);
  const cur = d.items.filter(t => t.date >= start && t.date <= end);
  const sum = (list: WeekItem[], kind: WeekItem["kind"]) => round(list.filter(t => t.kind === kind).reduce((s, t) => s + t.amount, 0));
  const prev = d.items.filter(t => t.kind === "expense" && t.date >= prevStart && t.date <= prevEnd);

  // Maior gasto por categoria (pelo nome, como no banco).
  const names = new Map(d.categories.map(c => [c.id, c.name]));
  const byName = new Map<string, number>();
  for (const t of cur) {
    const name = names.get(t.categoryId);
    if (t.kind === "expense" && name !== undefined) byName.set(name, (byName.get(name) ?? 0) + t.amount);
  }
  let top: [string, number] | null = null;
  for (const entry of byName) if (!top || entry[1] > top[1]) top = entry;

  const categoryLimits = d.categories
    .filter(c => c.weeklyLimit !== null && c.weeklyLimit > 0)
    .map(c => ({ name: c.name, limit: c.weeklyLimit!, spent: round(cur.filter(t => t.kind === "expense" && t.categoryId === c.id).reduce((s, t) => s + t.amount, 0)) }))
    .sort((a, b) => b.spent / b.limit - a.spent / a.limit || a.name.localeCompare(b.name, "pt-BR"));

  return {
    user_id: "",
    expense: sum(cur, "expense"),
    income: sum(cur, "income"),
    prev_expense: prev.length ? round(prev.reduce((s, t) => s + t.amount, 0)) : null,
    top_category: top ? top[0] : null,
    top_amount: top ? round(top[1]) : null,
    tx_count: cur.length,
    // Com histórico, o teto que valia na semana (antes do primeiro, sem teto); sem histórico, o de hoje.
    weekly_limit: d.limitHistory.length ? limitForWeek(d.limitHistory, start) : d.limit,
    category_limits: categoryLimits.length ? categoryLimits : null,
  };
}

/** Título e texto da notificação do resumo de domingo da semana que termina em `end`. */
export function weekPreview(d: PreviewData, end: string) {
  return weeklyMessage(weekForPreview(d, end), end);
}
