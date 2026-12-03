// Busca da lista de movimentações: entende texto, valores, datas, meses e tipo.
//   "mercado"            nome, categoria ou conta (sem ligar para acentos)
//   "> 100", "acima de 100", "até 50", "100-200", "entre 100 e 200"   faixa de valor
//   "150" ou "R$ 89,90"  valor exato (ou o número no nome, como "Uber 99")
//   "15/11", "15/11/2025", "novembro", "2025"    data
//   "saídas", "entradas", "transferências"       tipo
// Cada parte precisa bater (E); dentro de uma parte, basta um jeito de bater (OU).

export type SearchKind = "income" | "expense" | "transfer";
export type SearchItem = { text: string; kind: SearchKind; amount: number; date: string };

type Part =
  | { type: "range"; min: number | null; max: number | null; strictMin: boolean; strictMax: boolean }
  | { type: "number"; raw: string; value: number; cents: boolean; year: number | null }
  | { type: "day"; raw: string; day: number; month: number; year: number | null }
  | { type: "month"; raw: string; month: number }
  | { type: "kind"; raw: string; kind: SearchKind }
  | { type: "word"; raw: string };

export type ParsedSearch = { parts: Part[]; labels: string[] };

const MONTHS = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MONTH_LABELS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
const KINDS: Record<string, SearchKind> = {
  entrada: "income", entradas: "income", receita: "income", receitas: "income",
  saida: "expense", saidas: "expense", despesa: "expense", despesas: "expense", gasto: "expense", gastos: "expense",
  transferencia: "transfer", transferencias: "transfer",
};
const KIND_LABELS: Record<SearchKind, string> = { income: "Só entradas", expense: "Só saídas", transfer: "Só transferências" };

/** Minúsculas, sem acentos e com espaços simples. */
export const normalize = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

// Número no jeito brasileiro: 1.500,00 / 1500,5 / 1500.50 / 1500
const NUM = String.raw`\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?`;
const END = String.raw`(?![\d/.,]*\d)`;

function toNumber(raw: string) {
  const s = /\.\d{3}(?:,|$)/.test(raw) ? raw.replace(/\./g, "").replace(",", ".") : raw.replace(",", ".");
  return Number(s);
}
const hasCents = (raw: string) => /[.,]\d{1,2}$/.test(raw) && !/\.\d{3}$/.test(raw);
const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/ /g, " ");

export function parseSearch(query: string): ParsedSearch {
  let q = ` ${normalize(query)} `;
  const parts: Part[] = [];
  const labels: [number, string][] = []; // [ordem, texto]: tipo, depois valor, depois data
  const take = (re: RegExp, f: (m: RegExpExecArray) => void) => {
    q = q.replace(re, (...args) => { f(args as unknown as RegExpExecArray); return " "; });
  };
  const range = (min: number | null, max: number | null, strictMin = false, strictMax = false, label = "") => {
    parts.push({ type: "range", min, max, strictMin, strictMax });
    labels.push([1, label]);
  };

  // Faixas: "entre 100 e 200", "de 100 a 200", "100-200".
  const between = (m: RegExpExecArray) => {
    let a = toNumber(m[1]), b = toNumber(m[2]);
    if (a > b) [a, b] = [b, a];
    range(a, b, false, false, `Valor entre ${money(a)} e ${money(b)}`);
  };
  take(new RegExp(String.raw`\b(?:entre|de)\s+(?:r\$\s*)?(${NUM})\s+(?:e|a|ate)\s+(?:r\$\s*)?(${NUM})${END}`, "g"), between);
  take(new RegExp(String.raw`(?<![\w.,/])(?:r\$\s*)?(${NUM})\s*-\s*(?:r\$\s*)?(${NUM})${END}`, "g"), between);
  // Comparações: "> 100", ">= 100", "acima de 100", "ate 50"...
  take(new RegExp(String.raw`(>=|<=|>|<|acima de|mais de|maior que|a partir de|no minimo|abaixo de|menos de|menor que|ate|no maximo)\s*(?:r\$\s*)?(${NUM})${END}`, "g"), m => {
    const v = toNumber(m[2]);
    switch (m[1]) {
      case ">": case "acima de": case "mais de": case "maior que": range(v, null, true, false, `Valor acima de ${money(v)}`); break;
      case ">=": case "a partir de": case "no minimo": range(v, null, false, false, `Valor a partir de ${money(v)}`); break;
      case "<": case "abaixo de": case "menos de": case "menor que": range(null, v, false, true, `Valor abaixo de ${money(v)}`); break;
      default: range(null, v, false, false, `Valor até ${money(v)}`);
    }
  });
  // Datas: "15/11" ou "15/11/2025" (também casa com parcela "3/10").
  take(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?(?![\d/])/g, m => {
    const day = Number(m[1]), month = Number(m[2]);
    const year = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null;
    parts.push({ type: "day", raw: m[0], day, month, year });
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      labels.push([2, `Dia ${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}${year ? `/${year}` : ""}`]);
    }
  });
  // Valores soltos: "R$ 89,90", "150".
  take(new RegExp(String.raw`(?:r\$\s*)?(?<![\w.,])(${NUM})${END}(?![\w])`, "g"), m => {
    const value = toNumber(m[1]);
    const cents = hasCents(m[1]);
    const year = !cents && /^(19|20)\d\d$/.test(m[1]) ? value : null;
    parts.push({ type: "number", raw: m[1], value, cents, year });
    labels.push([1, year ? `Ano ${year} ou valor ${money(value)}` : `Valor ${money(value)}`]);
  });
  for (const word of q.split(" ").filter(Boolean)) {
    const month = MONTHS.indexOf(word);
    if (month >= 0) { parts.push({ type: "month", raw: word, month: month + 1 }); labels.push([2, MONTH_LABELS[month]]); continue; }
    if (KINDS[word]) { parts.push({ type: "kind", raw: word, kind: KINDS[word] }); labels.push([0, KIND_LABELS[KINDS[word]]]); continue; }
    parts.push({ type: "word", raw: word.replace(/^r\$$/, "") });
  }
  return { parts: parts.filter(p => p.type !== "word" || p.raw), labels: labels.sort((a, b) => a[0] - b[0]).map(l => l[1]) };
}

const cents = (v: number) => Math.round(v * 100);

function matchPart(p: Part, item: SearchItem, text: string) {
  switch (p.type) {
    case "word": return text.includes(p.raw);
    case "kind": return item.kind === p.kind || text.includes(p.raw);
    case "range": {
      const a = cents(item.amount);
      if (p.min !== null && (p.strictMin ? a <= cents(p.min) : a < cents(p.min))) return false;
      if (p.max !== null && (p.strictMax ? a >= cents(p.max) : a > cents(p.max))) return false;
      return true;
    }
    case "number": {
      const sameValue = p.cents ? cents(item.amount) === cents(p.value) : Math.floor(item.amount + 1e-9) === p.value;
      return sameValue || (p.year !== null && item.date.startsWith(String(p.year))) || text.includes(p.raw);
    }
    case "day": {
      const [y, m, d] = item.date.split("-").map(Number);
      return (d === p.day && m === p.month && (p.year === null || y === p.year)) || text.includes(p.raw);
    }
    case "month": return Number(item.date.slice(5, 7)) === p.month || text.includes(p.raw);
  }
}

/** Se a movimentação bate com a busca (busca vazia: tudo bate). */
export function matchSearch(search: ParsedSearch, item: SearchItem) {
  if (!search.parts.length) return true;
  const text = normalize(item.text);
  return search.parts.every(p => matchPart(p, item, text));
}
