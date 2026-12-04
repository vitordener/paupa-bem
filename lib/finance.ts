// Tipos e funções puras do PoupaBem (sem acesso a banco ou navegador).

export type Kind = "income" | "expense";

export type Category = {
  id: string;
  name: string;
  kind: Kind;
  /** Limite de gastos por mês (só despesas). null = sem limite. */
  monthlyLimit: number | null;
  /** Teto de gastos por semana (segunda a domingo), só para despesas. */
  weeklyLimit: number | null;
};

export type CategoryPatch = { name?: string; monthlyLimit?: number | null; weeklyLimit?: number | null };

export type Transaction = {
  id: string;
  title: string;
  categoryId: string;
  date: string; // AAAA-MM-DD
  amount: number;
  kind: Kind;
  /** Regra recorrente que gerou este lançamento (null = lançamento avulso). */
  recurringId: string | null;
  /** Conta/carteira (null = sem conta). */
  accountId: string | null;
  /** Parcela de uma compra parcelada (null = à vista). */
  installment: Installment | null;
  /** Foto do comprovante (caminho no armazenamento; null = sem foto). */
  receipt: string | null;
  /** Compra dividida em várias categorias: as partes têm o mesmo grupo (null/ausente = não dividida). */
  split?: string | null;
};

export type Installment = { group: string; number: number; total: number };

/** Conta ou carteira (Nubank, dinheiro, poupança...) ou cartão de crédito. */
export type Account = {
  id: string;
  name: string;
  /** Saldo antes dos lançamentos registrados no PoupaBem (num cartão, negativo = já devia). */
  opening: number;
  kind: "account" | "card";
  /** Só cartões: dia de fechamento e de vencimento da fatura. */
  closingDay: number | null;
  dueDay: number | null;
};

/** Situação do cartão hoje. Valores positivos = dinheiro devido. */
export type CardStatement = {
  /** Quanto deve no total. */
  debt: number;
  /** Compras da fatura aberta (ainda não fechou). */
  openTotal: number;
  /** Parcelas (e compras com data futura) das próximas faturas. */
  futureTotal: number;
  /** Fechamento da fatura aberta e o vencimento dela. */
  closesOn: string;
  openDueOn: string;
  /** Quanto falta pagar das faturas já fechadas (0 = em dia). */
  dueAmount: number;
  /** Vencimento da última fatura fechada. */
  dueOn: string;
  overdue: boolean;
};

/**
 * Fatura do cartão. Uma compra entra na fatura que fecha depois da data dela
 * (comprou no dia do fechamento → vai para a próxima). Pagamentos (transferências
 * para o cartão) abatem primeiro as faturas fechadas.
 */
export function cardStatement(card: Account, balance: number, transactions: Transaction[], today: string): CardStatement {
  const closing = card.closingDay ?? 1, due = card.dueDay ?? 10;
  const month = today.slice(0, 7);
  let closeMonth = month;
  if (occurrenceDate(month, closing) <= today) closeMonth = shiftMonth(month, 1);
  const closesOn = occurrenceDate(closeMonth, closing);
  const lastClose = occurrenceDate(shiftMonth(closeMonth, -1), closing);
  const dueMonthOf = (cm: string) => (due > closing ? cm : shiftMonth(cm, 1));
  let open = 0, future = 0;
  for (const t of transactions) {
    if (t.accountId !== card.id || t.date < lastClose) continue;
    const v = t.kind === "expense" ? t.amount : -t.amount;
    if (t.date < closesOn) open += v; else future += v;
  }
  const r = (v: number) => Math.round(v * 100) / 100;
  const debt = r(Math.max(0, -balance));
  const dueAmount = r(Math.max(0, debt - Math.max(0, open) - Math.max(0, future)));
  const dueOn = occurrenceDate(dueMonthOf(shiftMonth(closeMonth, -1)), due);
  return {
    debt, openTotal: r(Math.max(0, open)), futureTotal: r(Math.max(0, future)), closesOn, openDueOn: occurrenceDate(dueMonthOf(closeMonth), due),
    dueAmount, dueOn, overdue: dueAmount > 0 && today > dueOn,
  };
}

export type AccountInput = Omit<Account, "id">;

/** Transferência entre contas (não é receita nem despesa). Um lado vira null se a conta for excluída. */
export type Transfer = {
  id: string;
  fromId: string | null;
  toId: string | null;
  amount: number;
  date: string; // AAAA-MM-DD
  note: string | null;
};

export type TransferInput = Omit<Transfer, "id"> & { id?: string };

/** Saldo de cada conta: saldo inicial + receitas − despesas ± transferências (todo o histórico). */
export function accountBalances(accounts: Account[], transactions: Transaction[], transfers: Transfer[] = []) {
  const map = new Map(accounts.map(a => [a.id, a.opening]));
  const add = (id: string | null, v: number) => { if (id && map.has(id)) map.set(id, map.get(id)! + v); };
  for (const t of transactions) add(t.accountId, t.kind === "income" ? t.amount : -t.amount);
  for (const tr of transfers) { add(tr.fromId, -tr.amount); add(tr.toId, tr.amount); }
  for (const [id, v] of map) map.set(id, Math.round(v * 100) / 100);
  return map;
}

export type TransactionInput = Omit<Transaction, "id" | "recurringId" | "installment" | "split"> & { id?: string };

/** Uma parte de uma compra dividida. */
export type SplitPart = { categoryId: string; amount: number };
/** Compra dividida: dados comuns, as partes e os lançamentos que ela substitui (o original ou a divisão anterior). */
export type SplitInput = Omit<TransactionInput, "categoryId" | "amount" | "id"> & { parts: SplitPart[]; replaceIds: string[] };

/** Quanto falta distribuir (negativo = passou do total), em centavos exatos. */
export function splitRemainder(total: number, amounts: number[]) {
  return (Math.round(total * 100) - amounts.reduce((s, v) => s + Math.round(v * 100), 0)) / 100;
}

/** Parcelas de uma compra: mesmo dia nos meses seguintes; centavos que sobram ficam na 1ª parcela. */
export function splitInstallments(input: TransactionInput, count: number) {
  const cents = Math.round(input.amount * 100);
  const base = Math.floor(cents / count), extra = cents - base * count;
  const day = Number(input.date.slice(8, 10));
  return Array.from({ length: count }, (_, i) => ({
    ...input,
    date: occurrenceDate(shiftMonth(input.date.slice(0, 7), i), day),
    amount: (base + (i === 0 ? extra : 0)) / 100,
    number: i + 1,
  }));
}

/** Regra de lançamento mensal (aluguel, salário, assinatura...). */
export type RecurringRule = {
  id: string;
  title: string;
  categoryId: string;
  amount: number;
  kind: Kind;
  /** Dia do mês (1–31). Em meses mais curtos, vale o último dia. */
  day: number;
  /** Primeiro mês da regra (AAAA-MM). */
  startMonth: string;
  /** Último mês já gerado (AAAA-MM) ou null. */
  lastGenerated: string | null;
  accountId: string | null;
};

export type RecurringInput = Pick<RecurringRule, "title" | "categoryId" | "amount" | "kind" | "day" | "startMonth" | "accountId">;
export type RecurringPatch = Partial<Pick<RecurringRule, "title" | "categoryId" | "amount" | "day" | "accountId">>;

/** Meta de economia. */
export type Goal = {
  id: string;
  name: string;
  target: number;
  /** Mês limite (AAAA-MM) ou null = sem prazo. */
  deadline: string | null;
};

export type GoalInput = Omit<Goal, "id">;

/** Movimento de uma meta: positivo = guardou, negativo = retirou. */
export type GoalEntry = { id: string; goalId: string; amount: number; date: string };

export type GoalStatus =
  | { kind: "reached" }
  | { kind: "open"; remaining: number }
  | { kind: "plan"; remaining: number; perMonth: number; monthsLeft: number }
  | { kind: "late"; remaining: number };

/** Meses de `from` até `to` (AAAA-MM), contando os dois. */
export function monthsInclusive(from: string, to: string) {
  const [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm) + 1;
}

/** Situação da meta: quanto falta e quanto guardar por mês para chegar no prazo (contando o mês atual). */
export function goalStatus(goal: Goal, saved: number, month: string): GoalStatus {
  const remaining = Math.round((goal.target - saved) * 100) / 100;
  if (remaining <= 0) return { kind: "reached" };
  if (!goal.deadline) return { kind: "open", remaining };
  const monthsLeft = monthsInclusive(month, goal.deadline);
  if (monthsLeft <= 0) return { kind: "late", remaining };
  return { kind: "plan", remaining, monthsLeft, perMonth: Math.ceil((remaining / monthsLeft) * 100) / 100 };
}

/** "jul/2027" */
export function shortMonth(month: string) {
  const [y, m] = month.split("-").map(Number);
  return `${new Date(y, m - 1, 1).toLocaleDateString("pt-BR", { month: "short" }).replace(".", "")}/${y}`;
}

/** Data da ocorrência de um dia num mês (AAAA-MM), ajustando para o último dia em meses curtos. */
export function occurrenceDate(month: string, day: number) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return `${month}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

/** Ocorrências que já venceram (até `today`) e ainda não foram geradas. */
export function dueOccurrences(rule: RecurringRule, today: string) {
  const out: { month: string; date: string }[] = [];
  let month = rule.lastGenerated ? shiftMonth(rule.lastGenerated, 1) : rule.startMonth;
  for (let i = 0; i < 600; i++) {
    const date = occurrenceDate(month, rule.day);
    if (date > today) break;
    out.push({ month, date });
    month = shiftMonth(month, 1);
  }
  return out;
}

/** Próxima ocorrência ainda não gerada (pode ser neste mês ou depois). */
export function nextOccurrence(rule: RecurringRule) {
  const month = rule.lastGenerated ? shiftMonth(rule.lastGenerated, 1) : rule.startMonth;
  return occurrenceDate(month, rule.day);
}

export const DEFAULT_CATEGORIES: { name: string; kind: Kind }[] = [
  ...["Alimentação", "Moradia", "Transporte", "Saúde", "Lazer", "Compras", "Educação", "Outros"].map(name => ({ name, kind: "expense" as const })),
  ...["Salário", "Renda extra", "Investimentos", "Vendas", "Outros"].map(name => ({ name, kind: "income" as const })),
];

export const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Valor numérico no formato que o campo aceita: 1234.5 → "1.234,50". */
export const amountToInput = (value: number) =>
  value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Data de hoje no fuso do usuário, no formato AAAA-MM-DD. */
export function todayLocal() {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Converte o valor digitado em número.
 * Aceita "1.234,56", "1234,56", "1234.56", "1.234" (mil) e "R$ 50".
 * Retorna null quando o valor é inválido.
 */
export function parseAmount(raw: string): number | null {
  let s = raw.replace(/R\$/gi, "").replace(/\s/g, "");
  if (!s) return null;
  if (s.includes(",")) {
    // Formato brasileiro: ponto separa milhar e vírgula separa centavos.
    s = s.replace(/\./g, "").replace(",", ".");
  } else {
    const parts = s.split(".");
    // "1.234" ou "1.234.567" → pontos são separadores de milhar.
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) s = parts.join("");
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const value = Math.round(Number(s) * 100) / 100;
  return value > 0 ? value : null;
}

/** Valor que pode ser zero ou negativo (ex.: saldo inicial "-150,00"). Vazio = 0. */
export function parseSignedAmount(raw: string): number | null {
  const s = raw.replace(/R\$/gi, "").replace(/\s/g, "");
  if (!s) return 0;
  const negative = s.startsWith("-") || s.startsWith("−");
  const rest = negative ? s.slice(1) : s;
  if (/^0+([.,]0+)?$/.test(rest)) return 0;
  const value = parseAmount(rest);
  if (value === null) return null;
  return negative ? -value : value;
}

export const byDateDesc = (a: Transaction, b: Transaction) => b.date.localeCompare(a.date);

export const sumBy = (list: Transaction[], kind: Kind) =>
  list.filter(t => t.kind === kind).reduce((s, t) => s + t.amount, 0);

/** Ordem de exibição: alfabética, com "Outros" sempre por último. */
export function sortCategories(list: Category[]) {
  return [...list].sort((a, b) => {
    const ao = a.name.toLowerCase() === "outros", bo = b.name.toLowerCase() === "outros";
    if (ao !== bo) return ao ? 1 : -1;
    return a.name.localeCompare(b.name, "pt-BR");
  });
}

export const normalizeName = (name: string) => name.trim().replace(/\s+/g, " ");

// ---- Períodos (mês no formato AAAA-MM, ou "all") ----

export type Period = string;
export const ALL = "all";
export const currentMonth = () => todayLocal().slice(0, 7);

export function shiftMonth(month: string, delta: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  const name = new Date(y, m - 1, 1).toLocaleDateString("pt-BR", { month: "long" });
  return `${name[0].toUpperCase()}${name.slice(1)} de ${y}`;
}

export const monthName = (month: string) => monthLabel(month).split(" de ")[0].toLowerCase();

export function greetingFor(date: Date) {
  const h = date.getHours();
  if (h < 5) return "Boa noite";
  if (h < 12) return "Bom dia";
  if (h < 18) return "Boa tarde";
  return "Boa noite";
}

// ---- Evolução mês a mês ----

export type MonthPoint = { month: string; income: number; expense: number; net: number; balance: number };

/**
 * Até `maxMonths` meses terminando em `endMonth`, começando no primeiro mês com lançamentos.
 * `balance` = receitas − despesas acumuladas desde o início até o fim do mês.
 */
export function monthlySeries(transactions: Transaction[], endMonth: string, maxMonths = 12): MonthPoint[] {
  if (transactions.length === 0) return [];
  const first = transactions.reduce((min, t) => (t.date < min ? t.date : min), transactions[0].date).slice(0, 7);
  let start = shiftMonth(endMonth, -(maxMonths - 1));
  if (first > start) start = first;
  if (start > endMonth) return [];
  const byMonth = new Map<string, { income: number; expense: number }>();
  let before = 0;
  for (const t of transactions) {
    const m = t.date.slice(0, 7);
    const v = t.kind === "income" ? t.amount : -t.amount;
    if (m < start) { before += v; continue; }
    if (m > endMonth) continue;
    const e = byMonth.get(m) ?? { income: 0, expense: 0 };
    if (t.kind === "income") e.income += t.amount; else e.expense += t.amount;
    byMonth.set(m, e);
  }
  const out: MonthPoint[] = [];
  let balance = before;
  for (let m = start; m <= endMonth; m = shiftMonth(m, 1)) {
    const e = byMonth.get(m) ?? { income: 0, expense: 0 };
    const net = e.income - e.expense;
    balance += net;
    const r = (v: number) => Math.round(v * 100) / 100;
    out.push({ month: m, income: r(e.income), expense: r(e.expense), net: r(net), balance: r(balance) });
  }
  return out;
}

/** "dez/26" */
export function tinyMonth(month: string) {
  const [y, m] = month.split("-").map(Number);
  return `${new Date(y, m - 1, 1).toLocaleDateString("pt-BR", { month: "short" }).replace(".", "")}/${String(y).slice(2)}`;
}

// ---- Filtros da lista de movimentações ----

export type ListType = "all" | "income" | "expense" | "transfer";
export type ListFilters = {
  type: ListType;
  /** Faixa de valor (sempre positivo), inclusiva. */
  min: number | null;
  max: number | null;
  /** Intervalo de datas AAAA-MM-DD, inclusivo. */
  from: string | null;
  to: string | null;
};
export const NO_FILTERS: ListFilters = { type: "all", min: null, max: null, from: null, to: null };

/** Quantos filtros estão ligados (faixa de valor e intervalo de datas contam um cada). */
export function countFilters(f: ListFilters) {
  return (f.type !== "all" ? 1 : 0) + (f.min !== null || f.max !== null ? 1 : 0) + (f.from || f.to ? 1 : 0);
}

export function matchesFilters(kind: Exclude<ListType, "all">, amount: number, date: string, f: ListFilters) {
  if (f.type !== "all" && f.type !== kind) return false;
  if (f.min !== null && amount < f.min - 1e-9) return false;
  if (f.max !== null && amount > f.max + 1e-9) return false;
  if (f.from && date < f.from) return false;
  if (f.to && date > f.to) return false;
  return true;
}

/** Último dia do mês "AAAA-MM" → "AAAA-MM-DD". */
export function monthEnd(month: string) {
  const [y, m] = month.split("-").map(Number);
  return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
}
