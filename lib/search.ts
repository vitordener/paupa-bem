// Busca da lista de movimentações: entende texto, valores, datas, meses e tipo.
//   "mercado"            nome, categoria ou conta (sem ligar para acentos)
//   "> 100", "acima de 100", "até 50", "100-200", "entre 100 e 200"   faixa de valor
//   "150" ou "R$ 89,90"  valor exato (ou o número no nome, como "Uber 99")
//   "15/11", "15/11/2025", "novembro", "2025"    data
//   "saídas", "entradas", "transferências"       tipo
//   "este mês", "mês passado", "últimos 30 dias", "esta semana", "hoje"...   período relativo a hoje
//     (guardado como texto, então um atalho salvo com "este mês" sempre mostra o mês corrente)
// Cada parte precisa bater (E); dentro de uma parte, basta um jeito de bater (OU).

export type SearchKind = "income" | "expense" | "transfer";
export type SearchItem = { text: string; kind: SearchKind; amount: number; date: string };

type Part =
  | { type: "range"; min: number | null; max: number | null; strictMin: boolean; strictMax: boolean }
  | { type: "number"; raw: string; value: number; cents: boolean; year: number | null }
  | { type: "day"; raw: string; day: number; month: number; year: number | null }
  | { type: "month"; raw: string; month: number }
  | { type: "kind"; raw: string; kind: SearchKind }
  | { type: "period"; from: string; to: string }
  | { type: "word"; raw: string };

/** period: o intervalo de datas pedido na busca ("este mês", "últimos 30 dias"...), ou null. */
export type ParsedSearch = { parts: Part[]; labels: string[]; period: { from: string; to: string } | null };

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

// Datas ISO (aaaa-mm-dd) sem fuso: contas feitas em UTC.
const iso = (d: Date) => d.toISOString().slice(0, 10);
const asDate = (s: string) => new Date(`${s}T00:00:00Z`);
const addDays = (s: string, n: number) => { const d = asDate(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const monthLast = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1-12
function addMonths(s: string, n: number) {
  const [y, m, d] = s.split("-").map(Number);
  const t = y * 12 + (m - 1) + n, ny = Math.floor(t / 12), nm = (t % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, monthLast(ny, nm))).padStart(2, "0")}`;
}
const mondayOf = (s: string) => addDays(s, -((asDate(s).getUTCDay() + 6) % 7));
const ddmm = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Períodos relativos a hoje: [regex, função que devolve de/até e o rótulo]. */
function periodOf(m: RegExpExecArray, today: string): { from: string; to: string; label: string } | null {
  const [y, mo] = today.split("-").map(Number);
  const monthOf = (yy: number, mm: number) => ({ from: `${yy}-${String(mm).padStart(2, "0")}-01`, to: `${yy}-${String(mm).padStart(2, "0")}-${monthLast(yy, mm)}` });
  const range = (from: string, to: string) => (from === to ? ddmm(from) : `${ddmm(from)} a ${ddmm(to)}`);
  if (m[1] === "hoje") return { from: today, to: today, label: `Hoje (${ddmm(today)})` };
  if (m[1] === "ontem") { const d = addDays(today, -1); return { from: d, to: d, label: `Ontem (${ddmm(d)})` }; }
  if (m[2]) { // este/esse mês, semana, ano
    if (m[2] === "semana") { const from = mondayOf(today), to = addDays(from, 6); return { from, to, label: `Esta semana (${range(from, to)})` }; }
    if (m[2] === "mes") return { ...monthOf(y, mo), label: `Este mês (${MONTH_LABELS[mo - 1].toLowerCase()})` };
    return { from: `${y}-01-01`, to: `${y}-12-31`, label: `Este ano (${y})` };
  }
  if (m[3]) { // semana/mês/ano passado(a)
    if (m[3] === "semana") { const from = addDays(mondayOf(today), -7), to = addDays(from, 6); return { from, to, label: `Semana passada (${range(from, to)})` }; }
    if (m[3] === "mes") { const pm = mo === 1 ? 12 : mo - 1, py = mo === 1 ? y - 1 : y; return { ...monthOf(py, pm), label: `Mês passado (${MONTH_LABELS[pm - 1].toLowerCase()})` }; }
    return { from: `${y - 1}-01-01`, to: `${y - 1}-12-31`, label: `Ano passado (${y - 1})` };
  }
  const n = Number(m[4]);
  if (!(n >= 1)) return null;
  const unit = m[5];
  const from = unit === "dia" ? addDays(today, -(Math.min(n, 3660) - 1))
    : unit === "semana" ? addDays(today, -(Math.min(n, 520) * 7 - 1))
    : addDays(addMonths(today, -Math.min(n, 120)), 1);
  const name = unit === "dia" ? (n === 1 ? "dia" : "dias") : unit === "semana" ? (n === 1 ? "semana" : "semanas") : (n === 1 ? "mês" : "meses");
  const lead = unit === "semana" ? (n === 1 ? "Última" : "Últimas") : (n === 1 ? "Último" : "Últimos");
  return { from, to: today, label: `${lead} ${n} ${name} (${range(from, today)})` };
}
const PERIOD_RE = /(?<![\w])(?:(?:em|de|n[oa]s?|d[oa]s?) )?(?:(hoje|ontem)|(?:este|esse|esta|essa|neste|nesse|nesta|nessa) (semana|mes|ano)|(semana|mes|ano) passad[oa]|ultim[oa]s? (\d{1,4}) (dia|semana|mes)(?:s|es)?)(?![\w])/g;

/** today: aaaa-mm-dd de hoje (padrão: a data local do aparelho). */
export function parseSearch(query: string, today: string = localToday()): ParsedSearch {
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

  // Períodos relativos a hoje: "este mês", "últimos 30 dias"... (antes dos números, por causa do "30").
  let period: { from: string; to: string } | null = null;
  q = q.replace(new RegExp(PERIOD_RE.source, "g"), (...args) => {
    const p = periodOf(args as unknown as RegExpExecArray, today);
    if (!p) return args[0] as string; // "últimos 0 dias": fica como texto
    parts.push({ type: "period", from: p.from, to: p.to });
    labels.push([2, p.label]);
    // Mais de um período: vale o pedaço em comum.
    period = period ? { from: p.from > period.from ? p.from : period.from, to: p.to < period.to ? p.to : period.to } : { from: p.from, to: p.to };
    return " ";
  });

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
  return { parts: parts.filter(p => p.type !== "word" || p.raw), labels: labels.sort((a, b) => a[0] - b[0]).map(l => l[1]), period };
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
    case "period": return item.date >= p.from && item.date <= p.to;
    case "month": return Number(item.date.slice(5, 7)) === p.month || text.includes(p.raw);
  }
}

/** Se a movimentação bate com a busca (busca vazia: tudo bate). */
export function matchSearch(search: ParsedSearch, item: SearchItem) {
  if (!search.parts.length) return true;
  const text = normalize(item.text);
  return search.parts.every(p => matchPart(p, item, text));
}

export type CategoryTotal = { categoryId: string; amount: number; count: number; share: number };

/**
 * Total por categoria do que a lista mostra, separado em saídas e entradas, do maior para o menor.
 * share: fatia da categoria no total daquele tipo (0 a 1).
 */
export function totalsByCategory(items: { categoryId: string; kind: "income" | "expense"; amount: number }[]) {
  const group = (kind: "income" | "expense") => {
    const map = new Map<string, { amount: number; count: number }>();
    let total = 0;
    for (const t of items) {
      if (t.kind !== kind) continue;
      const cur = map.get(t.categoryId) ?? { amount: 0, count: 0 };
      cur.amount += t.amount; cur.count += 1; total += t.amount;
      map.set(t.categoryId, cur);
    }
    const rows: CategoryTotal[] = [...map].map(([categoryId, v]) => ({
      categoryId, amount: Math.round(v.amount * 100) / 100, count: v.count, share: total > 0 ? v.amount / total : 0,
    }));
    return rows.sort((a, b) => b.amount - a.amount || b.count - a.count || a.categoryId.localeCompare(b.categoryId));
  };
  return { expense: group("expense"), income: group("income") };
}

/**
 * O período de mesmo tamanho logo antes de [from, to], para comparar.
 * Mês inteiro → mês anterior; meses inteiros → os mesmos meses antes; ano inteiro → ano anterior; senão, os N dias antes.
 * label: "outubro", "2025", "set. a nov." ou "06/10 a 04/11".
 */
export function previousRange(from: string, to: string): { from: string; to: string; label: string } {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const monthsSpan = (ty * 12 + tm) - (fy * 12 + fm) + 1;
  const pad = (n: number) => String(n).padStart(2, "0");
  if (fd === 1 && td === monthLast(ty, tm) && monthsSpan >= 1) {
    if (monthsSpan === 12 && fm === 1) return { from: `${fy - 1}-01-01`, to: `${fy - 1}-12-31`, label: String(fy - 1) };
    const start = addMonths(`${fy}-${pad(fm)}-01`, -monthsSpan);
    const [ey, em] = addMonths(`${fy}-${pad(fm)}-01`, -1).split("-").map(Number);
    const end = `${ey}-${pad(em)}-${pad(monthLast(ey, em))}`;
    const name = (s: string) => MONTH_LABELS[Number(s.slice(5, 7)) - 1].toLowerCase();
    const label = monthsSpan === 1 ? name(start) : `${name(start).slice(0, 3)}. a ${name(end).slice(0, 3)}.`;
    return { from: start, to: end, label };
  }
  const days = Math.round((asDate(to).getTime() - asDate(from).getTime()) / 86_400_000) + 1;
  const end = addDays(from, -1), start = addDays(from, -days);
  const ddmmyy = (s: string) => `${ddmm(s)}${s.slice(0, 4) === to.slice(0, 4) ? "" : `/${s.slice(0, 4)}`}`;
  return { from: start, to: end, label: start === end ? ddmmyy(start) : `${ddmmyy(start)} a ${ddmmyy(end)}` };
}

/** A busca sem as partes de período (para olhar o período anterior). fixedDate: a busca fixa datas ("novembro", "15/11"). */
export function withoutPeriod(search: ParsedSearch): ParsedSearch & { fixedDate: boolean } {
  return {
    parts: search.parts.filter(p => p.type !== "period"),
    labels: search.labels,
    period: null,
    fixedDate: search.parts.some(p => p.type === "month" || p.type === "day" || (p.type === "number" && p.year !== null)),
  };
}
