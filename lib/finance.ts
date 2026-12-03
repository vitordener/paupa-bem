// Tipos e funções puras do PoupaBem (sem acesso a banco ou navegador).

export type Kind = "income" | "expense";

export type Category = {
  id: string;
  name: string;
  kind: Kind;
  /** Limite de gastos por mês (só despesas). null = sem limite. */
  monthlyLimit: number | null;
};

export type CategoryPatch = { name?: string; monthlyLimit?: number | null };

export type Transaction = {
  id: string;
  title: string;
  categoryId: string;
  date: string; // AAAA-MM-DD
  amount: number;
  kind: Kind;
};

export type TransactionInput = Omit<Transaction, "id"> & { id?: string };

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
