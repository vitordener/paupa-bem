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

export const addDays = (iso: string, n: number) => {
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

export type PastWeek = { start: string; end: string; spent: number };

/**
 * Semanas já fechadas antes desta (até `n`, da mais antiga para a mais recente), com o gasto de cada uma.
 * Começa na semana do primeiro lançamento: semanas de antes de usar o app não entram.
 */
export function weekHistory(items: WeekItem[], today: string, n = 8): PastWeek[] {
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const current = addDays(today, -((dow + 6) % 7));
  let first: string | null = null;
  for (const t of items) if (!first || t.date < first) first = t.date;
  if (!first || first >= current) return [];
  const weeks: PastWeek[] = [];
  for (let i = n; i >= 1; i--) {
    const start = addDays(current, -7 * i);
    const end = addDays(start, 6);
    if (end < first) continue;
    weeks.push({ start, end, spent: 0 });
  }
  if (!weeks.length) return weeks;
  const from = weeks[0].start;
  for (const t of items) {
    if (t.kind !== "expense" || t.date < from || t.date >= current) continue;
    const w = weeks[Math.floor((Date.parse(`${t.date}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / (7 * 86_400_000))];
    if (w) w.spent += t.amount;
  }
  for (const w of weeks) w.spent = round(w.spent);
  return weeks;
}

/** Sugestão de teto a partir das semanas fechadas: a média e uma meta 10% menor, em valores redondos. */
export type LimitSuggestion = { weeks: number; average: number; min: number; max: number; suggested: number; lower: number | null };

/** Arredonda para um valor fácil de lembrar: de 5 em 5 até 100, de 10 em 10 até 1.000, depois de 50 em 50. */
const stepOf = (v: number) => (v < 100 ? 5 : v < 1000 ? 10 : 50);

/** Precisa de pelo menos 2 semanas fechadas e algum gasto nelas. */
export function limitSuggestion(history: PastWeek[]): LimitSuggestion | null {
  if (history.length < 2) return null;
  const spent = history.map(h => h.spent);
  const average = round(spent.reduce((a, b) => a + b, 0) / spent.length);
  if (average <= 0) return null;
  const step = stepOf(average);
  const suggested = Math.max(step, Math.round(average / step) * step);
  const target = average * 0.9, lowStep = stepOf(target);
  const lowered = Math.floor(target / lowStep) * lowStep;
  return {
    weeks: history.length, average, min: Math.min(...spent), max: Math.max(...spent), suggested,
    lower: lowered > 0 && lowered < suggested ? lowered : null,
  };
}

/** Mudança de teto: vale a partir da semana `week` (segunda-feira); amount null = sem teto. */
export type LimitChange = { week: string; amount: number | null };

/** Segunda-feira da semana de uma data. */
export const mondayOf = (iso: string) => addDays(iso, -((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7));

/** Teto que valia na semana que começa em `week`: a última mudança até ela (antes da primeira, não havia teto). */
export function limitForWeek(changes: LimitChange[], week: string): number | null {
  let found: LimitChange | null = null;
  for (const c of changes) if (c.week <= week && (!found || c.week > found.week)) found = c;
  return found ? found.amount : null;
}

/** Guarda a mudança de teto na semana de `today` (a última da semana é a que fica). */
export function recordLimit(changes: LimitChange[], today: string, amount: number | null): LimitChange[] {
  const week = mondayOf(today);
  return [...changes.filter(c => c.week !== week), { week, amount }].sort((a, b) => a.week.localeCompare(b.week));
}

export type ClosedWeek = { start: string; end: string; label: string };

/**
 * Últimas `n` semanas fechadas (segunda a domingo), da mais recente para a mais antiga, para escolher a prévia
 * do resumo de domingo. No domingo, a semana que termina hoje já conta como fechada (é a que o resumo manda).
 */
export function closedWeeks(today: string, n = 8): ClosedWeek[] {
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const last = addDays(today, -dow);
  const ddmm = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
  return Array.from({ length: n }, (_, i) => {
    const end = addDays(last, -7 * i);
    const start = addDays(end, -6);
    return { start, end, label: `${ddmm(start)} a ${ddmm(end)}` };
  });
}
