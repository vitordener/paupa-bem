// Texto do resumo do mês (sem dependências, para testar com node e usar também no app).
const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export type Summary = { user_id: string; income: number; expense: number; prev_expense: number | null; top_category: string | null; top_amount: number | null; tx_count: number };

/** Resumo do mês `month` (AAAA-MM). `partial`: mês ainda em andamento (título "até agora" e sem comparar com o anterior). */
export function monthlyMessage(s: Summary, month: string, partial: boolean) {
  const monthIdx = Number(month.slice(5, 7)) - 1;
  const name = MONTHS[monthIdx];
  const prevName = MONTHS[(monthIdx + 11) % 12];
  const title = partial ? `Resumo de ${name} (até agora)` : `Resumo de ${name}`;
  const income = Number(s.income), expense = Number(s.expense);
  if (s.tx_count === 0) {
    return { title, body: `Nenhuma movimentação em ${name}. Que tal lançar seus gastos para acompanhar o mês?`, url: `/?mes=${month}` };
  }
  const parts: string[] = [];
  let spent = `Você gastou ${money(expense)}`;
  const prev = s.prev_expense === null ? null : Number(s.prev_expense);
  if (!partial && prev && prev > 0 && expense > 0) {
    const diff = Math.round(((expense - prev) / prev) * 100);
    if (diff !== 0) spent += ` (${Math.abs(diff)}% ${diff > 0 ? "a mais" : "a menos"} que ${prevName})`;
  }
  parts.push(`${spent} e recebeu ${money(income)}.`);
  const left = income - expense;
  parts.push(left >= 0 ? `Sobrou ${money(left)}.` : `Faltou ${money(-left)}.`);
  if (s.top_category && s.top_amount) parts.push(`Maior gasto: ${s.top_category} (${money(Number(s.top_amount))}).`);
  return { title, body: parts.join(" "), url: `/?mes=${month}` };
}

/** Até quantos meses fechados para trás a prévia aceita. */
export const PREVIEW_MONTHS = 12;

const monthIndex = (ym: string) => Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1;
const monthOf = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;

/**
 * Mês pedido na prévia (AAAA-MM), a partir de hoje (AAAA-MM-DD). Sem pedido ou com pedido inválido: o mês atual, até agora
 * (o teste de sempre). Mês atual ou futuro: o atual, até agora. Mês fechado: completo, até 12 para trás; mais antigo dá null.
 */
export function previewMonth(requested: unknown, today: string): { month: string; partial: boolean } | null {
  const current = monthIndex(today);
  if (typeof requested !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(requested)) return { month: monthOf(current), partial: true };
  const i = monthIndex(requested);
  if (i >= current) return { month: monthOf(current), partial: true };
  return current - i > PREVIEW_MONTHS ? null : { month: monthOf(i), partial: false };
}
