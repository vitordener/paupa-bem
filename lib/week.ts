// Resumo da semana (segunda a domingo), comparado com a semana anterior até o mesmo dia.

export type WeekItem = { kind: "income" | "expense"; amount: number; date: string; categoryId: string };

export type WeekDay = { date: string; spent: number; prev: number; future: boolean };

export type WeekSummary = {
  start: string; end: string; today: string;
  days: WeekDay[];
  /** Gasto desta semana até hoje. */
  spent: number;
  /** Gasto da semana passada até o mesmo dia da semana (comparação justa). */
  prevSame: number;
  /** Gasto da semana passada inteira. */
  prevTotal: number;
  /** Diferença em % contra prevSame (null quando não dá para comparar). */
  change: number | null;
  top: { categoryId: string; amount: number } | null;
  count: number;
};

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const round = (v: number) => Math.round(v * 100) / 100;

export function weekSummary(items: WeekItem[], today: string): WeekSummary {
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 = domingo
  const start = addDays(today, -((dow + 6) % 7));
  const end = addDays(start, 6);
  const prevStart = addDays(start, -7);
  const spentOn = new Map<string, number>();
  const byCat = new Map<string, number>();
  let count = 0;
  for (const t of items) {
    if (t.date < prevStart || t.date > end) continue;
    if (t.date >= start && t.date <= today) count++;
    if (t.kind !== "expense") continue;
    spentOn.set(t.date, (spentOn.get(t.date) ?? 0) + t.amount);
    if (t.date >= start && t.date <= today) byCat.set(t.categoryId, (byCat.get(t.categoryId) ?? 0) + t.amount);
  }
  const days: WeekDay[] = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(start, i);
    return { date, spent: round(spentOn.get(date) ?? 0), prev: round(spentOn.get(addDays(date, -7)) ?? 0), future: date > today };
  });
  const sum = (f: (d: WeekDay) => number, until?: string) => round(days.filter(d => !until || d.date <= until).reduce((s, d) => s + f(d), 0));
  const spent = sum(d => d.spent, today);
  const prevSame = sum(d => d.prev, today);
  const prevTotal = sum(d => d.prev);
  let top: WeekSummary["top"] = null;
  for (const [categoryId, amount] of byCat) if (!top || amount > top.amount) top = { categoryId, amount: round(amount) };
  return {
    start, end, today, days, spent, prevSame, prevTotal, top, count,
    change: prevSame > 0 && spent > 0 ? Math.round(((spent - prevSame) / prevSame) * 100) : null,
  };
}
