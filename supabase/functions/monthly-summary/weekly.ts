// Texto do resumo de domingo (sem dependências, para testar com node).
const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export type Week = {
  user_id: string; expense: number; income: number; prev_expense: number | null; top_category: string | null; top_amount: number | null;
  tx_count: number; weekly_limit: number | null;
  /** Categorias com teto semanal: gasto e teto, da mais estourada para a mais folgada. */
  category_limits?: { name: string; spent: number; limit: number }[] | null;
};

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Domingo que fecha a semana: hoje, se for domingo; senão, o último domingo. */
export function lastSunday(today: string) {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.toISOString().slice(0, 10);
}

/** Até quantas semanas fechadas para trás a prévia aceita. */
export const PREVIEW_WEEKS = 12;

/**
 * Domingo da semana pedida na prévia: sem pedido (ou pedido inválido de formato), a última semana fechada.
 * Qualquer dia vira o domingo da sua semana; semana ainda aberta vira a última fechada; mais antiga que o limite dá null.
 */
export function previewEnd(requested: unknown, today: string): string | null {
  const last = lastSunday(today);
  if (typeof requested !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(requested) || Number.isNaN(Date.parse(`${requested}T12:00:00Z`))) return last;
  const d = new Date(`${requested}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + ((7 - d.getUTCDay()) % 7)); // domingo que fecha a semana (segunda a domingo)
  let end = d.toISOString().slice(0, 10);
  if (end > last) end = last;
  const oldest = new Date(`${last}T12:00:00Z`);
  oldest.setUTCDate(oldest.getUTCDate() - 7 * (PREVIEW_WEEKS - 1));
  return end < oldest.toISOString().slice(0, 10) ? null : end;
}

/** "Delivery passou R$ 20,00; Lazer ficou dentro (sobraram R$ 15,00)". No máximo 3, depois "e mais N". */
export function categoryLimitsSentence(list: Week["category_limits"]) {
  const items = (list ?? []).map(c => ({ name: String(c.name).slice(0, 40), spent: Number(c.spent), limit: Number(c.limit) })).filter(c => c.limit > 0);
  if (!items.length) return "";
  const describe = (c: typeof items[number]) => {
    const diff = Math.round((c.spent - c.limit) * 100) / 100;
    return diff > 0 ? `${c.name} passou ${money(diff)}` : diff === 0 ? `${c.name} chegou ao teto` : `${c.name} ficou dentro (sobraram ${money(-diff)})`;
  };
  const shown = items.slice(0, 3).map(describe);
  const rest = items.length - shown.length;
  return `Tetos por categoria: ${shown.join("; ")}${rest > 0 ? `; e mais ${rest}` : ""}.`;
}

export function weeklyMessage(w: Week, end: string) {
  const start = new Date(`${end}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 6);
  const title = `Sua semana (${ddmm(start.toISOString().slice(0, 10))} a ${ddmm(end)})`;
  const url = `/?mes=${end.slice(0, 7)}`;
  const expense = Number(w.expense), income = Number(w.income);
  if (w.tx_count === 0) return { title, body: "Nenhuma movimentação lançada nesta semana. Que tal lançar seus gastos para não perder o controle?", url };
  if (expense === 0) return { title, body: `Nenhum gasto nesta semana${income > 0 ? ` e você recebeu ${money(income)}` : ""}. Boa!`, url };
  let spent = `Você gastou ${money(expense)}`;
  const prev = w.prev_expense === null ? 0 : Number(w.prev_expense);
  if (prev > 0) {
    const diff = Math.round(((expense - prev) / prev) * 100);
    spent += diff === 0 ? " (o mesmo que a semana anterior)" : ` (${Math.abs(diff)}% ${diff > 0 ? "a mais" : "a menos"} que a semana anterior)`;
  }
  const parts = [`${spent}.`];
  const limit = w.weekly_limit === null ? 0 : Number(w.weekly_limit);
  if (limit > 0) {
    parts.push(expense <= limit
      ? `Ficou dentro do teto de ${money(limit)} (sobraram ${money(limit - expense)}).`
      : `Passou ${money(expense - limit)} do teto de ${money(limit)}.`);
  }
  const cats = categoryLimitsSentence(w.category_limits);
  if (cats) parts.push(cats);
  if (w.top_category && w.top_amount) parts.push(`Maior gasto: ${w.top_category} (${money(Number(w.top_amount))}).`);
  return { title, body: parts.join(" "), url };
}
