// Relatório anual: números do ano inteiro a partir dos lançamentos (transferências não entram).

export type ReportTx = { id: string; title: string; categoryId: string; date: string; amount: number; kind: "income" | "expense" };
export type ReportMonth = { month: string; income: number; expense: number; net: number };
export type ReportCategory = { id: string | null; name: string; amount: number; share: number; count: number };

export type YearReport = {
  year: number;
  months: ReportMonth[];
  income: number;
  expense: number;
  net: number;
  /** Quanto do que entrou sobrou (null sem entradas). */
  savedShare: number | null;
  /** Gasto médio por mês, nos meses contados (do primeiro com lançamento até o último do ano, ou até o mês atual). */
  avgExpense: number;
  monthsCounted: number;
  categories: ReportCategory[];
  biggest: ReportTx | null;
  priciest: ReportMonth | null;
  bestMonth: ReportMonth | null;
  /** Variação dos gastos contra o ano anterior (0,12 = 12% a mais); null sem dados do ano anterior. */
  vsPrevious: number | null;
  count: number;
};

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Anos com lançamentos, do mais recente para o mais antigo (o atual sempre aparece). */
export function reportYears(transactions: { date: string }[], today: string) {
  const years = new Set(transactions.map(t => Number(t.date.slice(0, 4))));
  years.add(Number(today.slice(0, 4)));
  return [...years].sort((a, b) => b - a);
}

export function yearReport(
  transactions: ReportTx[], year: number, names: Map<string, string>, today: string, maxCategories = 8,
): YearReport {
  const y = String(year);
  const inYear = transactions.filter(t => t.date.startsWith(y));
  const months: ReportMonth[] = Array.from({ length: 12 }, (_, i) => ({ month: `${y}-${String(i + 1).padStart(2, "0")}`, income: 0, expense: 0, net: 0 }));
  for (const t of inYear) {
    const m = months[Number(t.date.slice(5, 7)) - 1];
    if (t.kind === "income") m.income += t.amount; else m.expense += t.amount;
  }
  for (const m of months) { m.income = r2(m.income); m.expense = r2(m.expense); m.net = r2(m.income - m.expense); }

  const income = r2(months.reduce((s, m) => s + m.income, 0));
  const expense = r2(months.reduce((s, m) => s + m.expense, 0));
  const net = r2(income - expense);

  // Meses contados para a média: do primeiro mês com lançamento até dezembro (ou até o mês atual, no ano corrente).
  const lastIdx = y === today.slice(0, 4) ? Number(today.slice(5, 7)) - 1 : y < today.slice(0, 4) ? 11 : -1;
  const firstIdx = months.findIndex(m => m.income || m.expense);
  const monthsCounted = firstIdx < 0 || lastIdx < firstIdx ? 0 : lastIdx - firstIdx + 1;
  const counted = months.slice(Math.max(firstIdx, 0), lastIdx + 1).filter(() => monthsCounted > 0);

  // Gastos por categoria (as maiores; o resto vira "Outras categorias").
  const byCat = new Map<string, { amount: number; count: number }>();
  for (const t of inYear) {
    if (t.kind !== "expense") continue;
    const c = byCat.get(t.categoryId) ?? { amount: 0, count: 0 };
    c.amount += t.amount; c.count++;
    byCat.set(t.categoryId, c);
  }
  const sorted = [...byCat.entries()]
    .map(([id, v]) => ({ id: id as string | null, name: names.get(id) ?? "Sem categoria", amount: r2(v.amount), count: v.count, share: expense ? v.amount / expense : 0 }))
    .sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  let categories = sorted;
  if (sorted.length > maxCategories) {
    const rest = sorted.slice(maxCategories - 1);
    const amount = r2(rest.reduce((s, c) => s + c.amount, 0));
    categories = [...sorted.slice(0, maxCategories - 1), {
      id: null, name: `Outras ${rest.length} categorias`, amount, count: rest.reduce((s, c) => s + c.count, 0), share: expense ? amount / expense : 0,
    }];
  }

  const expenses = inYear.filter(t => t.kind === "expense");
  const biggest = expenses.reduce<ReportTx | null>((b, t) => (!b || t.amount > b.amount ? t : b), null);
  const withData = counted.filter(m => m.income || m.expense);
  const priciest = withData.filter(m => m.expense > 0).reduce<ReportMonth | null>((b, m) => (!b || m.expense > b.expense ? m : b), null);
  const bestMonth = withData.filter(m => m.net > 0).reduce<ReportMonth | null>((b, m) => (!b || m.net > b.net ? m : b), null);

  const prevExpense = transactions.filter(t => t.kind === "expense" && t.date.startsWith(String(year - 1))).reduce((s, t) => s + t.amount, 0);
  const vsPrevious = prevExpense > 0 && expense > 0 ? (expense - prevExpense) / prevExpense : null;

  return {
    year, months, income, expense, net,
    savedShare: income > 0 ? net / income : null,
    avgExpense: monthsCounted ? r2(counted.reduce((s, m) => s + m.expense, 0) / monthsCounted) : 0,
    monthsCounted, categories, biggest, priciest, bestMonth, vsPrevious, count: inYear.length,
  };
}
