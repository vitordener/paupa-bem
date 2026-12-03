// Leitura de extratos bancários (OFX e CSV) e sugestões para importar como lançamentos.
// Funções puras: recebem texto e devolvem linhas; quem chama decide o que salvar.

export type StatementLine = {
  date: string; // AAAA-MM-DD
  description: string;
  /** Positivo = entrou dinheiro; negativo = saiu. */
  amount: number;
};

export type ParsedStatement = {
  format: "ofx" | "csv";
  lines: StatementLine[];
  /** Fatura de cartão no formato em que compras vêm positivas (ex.: Nubank cartão). */
  positiveIsExpense: boolean;
};

export class StatementError extends Error {}

const MAX_LINES = 2000;

/** Texto do arquivo: UTF-8 ou, se vier com acentos quebrados, Windows-1252 (comum em OFX). */
export function decodeStatement(bytes: ArrayBuffer) {
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  if (!utf8.includes("�")) return utf8.replace(/^﻿/, "");
  return new TextDecoder("windows-1252").decode(bytes);
}

/** "1.234,56", "-45,90", "R$ -1.234,56", "(45,90)", "-45.90", "1,234.56" -> número com sinal. */
export function parseMoney(raw: string): number | null {
  let s = raw.trim().replace(/R\$|\s| /g, "");
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  if (s.startsWith("-")) { negative = !negative; s = s.slice(1); } else if (s.startsWith("+")) s = s.slice(1);
  if (s.endsWith("-")) { negative = !negative; s = s.slice(0, -1); }
  if (/D$/i.test(s)) { negative = true; s = s.slice(0, -1); } else if (/C$/i.test(s)) s = s.slice(0, -1);
  const lastComma = s.lastIndexOf(","), lastDot = s.lastIndexOf(".");
  if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", "."); // 1.234,56
  else if (lastDot > lastComma && lastComma >= 0) s = s.replace(/,/g, ""); // 1,234.56
  else if (lastDot >= 0 && !/\.\d{1,2}$/.test(s)) s = s.replace(/\./g, ""); // 1.234 (mil)
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const v = Math.round(Number(s) * 100) / 100;
  return negative ? -v : v;
}

/** "03/12/2026", "03/12/26", "2026-12-03", "20261203", "03-12-2026" -> "2026-12-03". */
export function parseDay(raw: string): string | null {
  const s = raw.trim();
  let y: number, m: number, d: number;
  let r = s.match(/^(\d{4})-(\d{2})-(\d{2})/) ?? s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (r) [y, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else if ((r = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/))) [d, m, y] = [Number(r[1]), Number(r[2]), Number(r[3]) < 100 ? 2000 + Number(r[3]) : Number(r[3])];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (y < 1990 || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
}

const clean = (s: string) => s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

function parseOfx(text: string): ParsedStatement {
  const lines: StatementLine[] = [];
  const tag = (block: string, name: string) => block.match(new RegExp(`<${name}>([^<\\r\\n]*)`, "i"))?.[1]?.trim() ?? "";
  for (const m of text.matchAll(/<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>)/gi)) {
    const block = m[1];
    const date = parseDay(tag(block, "DTPOSTED"));
    const amount = parseMoney(tag(block, "TRNAMT"));
    const name = clean(tag(block, "NAME")), memo = clean(tag(block, "MEMO"));
    const description = memo && name && !memo.toLowerCase().includes(name.toLowerCase()) ? `${name} - ${memo}` : memo || name || "Sem descrição";
    if (date && amount) lines.push({ date, description: description.slice(0, 120), amount });
  }
  // Cartão de crédito em OFX (CREDITCARDMSGSRSV1) já vem com compras negativas.
  return { format: "ofx", lines, positiveIsExpense: false };
}

function splitCsvLine(line: string, sep: string) {
  const out: string[] = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out.map(v => v.trim());
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const findCol = (header: string[], ...names: RegExp[]) => {
  for (const re of names) { const i = header.findIndex(h => re.test(h)); if (i >= 0) return i; }
  return -1;
};

function parseCsv(text: string): ParsedStatement {
  const rows = text.split(/\r?\n/).filter(l => l.trim());
  // Separador: o que mais aparece na primeira linha que parece cabeçalho.
  const headerIdx = rows.findIndex(r => /data|date/i.test(r));
  if (headerIdx < 0) throw new StatementError("Não achei a linha de títulos do extrato (com a coluna Data).");
  const first = rows[headerIdx];
  const sep = [";", ",", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const header = splitCsvLine(first, sep).map(norm);

  const iDate = findCol(header, /^data( de)? (lancamento|movimento|transacao|compra)/, /^data$/, /^date$/, /data/);
  const iDesc = findCol(header, /^descricao$/, /^title$/, /historico/, /descri/, /lancamento/, /estabelecimento/, /^memo$/, /detalhe/, /^nome$/);
  const iAmount = findCol(header, /^valor( \(r\$\))?$/, /^amount$/, /^valor/, /^value$/, /quantia/);
  const iIn = findCol(header, /^(entrada|credito|creditos)( \(r\$\))?$/);
  const iOut = findCol(header, /^(saida|debito|debitos)( \(r\$\))?$/);
  if (iDate < 0) throw new StatementError("Não achei a coluna de data no extrato.");
  if (iAmount < 0 && (iIn < 0 || iOut < 0)) throw new StatementError("Não achei a coluna de valor no extrato.");

  const lines: StatementLine[] = [];
  for (const row of rows.slice(headerIdx + 1)) {
    const cells = splitCsvLine(row, sep);
    const date = parseDay(cells[iDate] ?? "");
    if (!date) continue; // linhas de saldo, totais e rodapé
    let amount: number | null;
    if (iAmount >= 0) amount = parseMoney(cells[iAmount] ?? "");
    else {
      const inV = parseMoney(cells[iIn] ?? "") ?? 0, outV = parseMoney(cells[iOut] ?? "") ?? 0;
      amount = Math.round((Math.abs(inV) - Math.abs(outV)) * 100) / 100;
    }
    if (!amount) continue;
    const description = clean(iDesc >= 0 ? cells[iDesc] ?? "" : "") || "Sem descrição";
    if (/^saldo\b/i.test(norm(description))) continue;
    lines.push({ date, description: description.slice(0, 120), amount });
  }
  // Fatura do cartão Nubank (date,title,amount): compras positivas, pagamentos negativos.
  const positiveIsExpense = header.includes("title") && header.includes("amount");
  return { format: "csv", lines, positiveIsExpense };
}

export function parseStatement(text: string): ParsedStatement {
  const parsed = /<OFX>|OFXHEADER|<STMTTRN>/i.test(text) ? parseOfx(text) : parseCsv(text);
  if (parsed.lines.length === 0) throw new StatementError("Não encontrei movimentações nesse arquivo.");
  if (parsed.lines.length > MAX_LINES) throw new StatementError(`O arquivo tem mais de ${MAX_LINES} movimentações. Exporte um período menor.`);
  return parsed;
}

// ---------------------------------------------------------------- Sugestões

/** Parece pagamento da fatura, transferência para si mesmo ou aplicação: não é receita nem despesa. */
export function looksLikeTransfer(description: string) {
  return /pagamento (de |da )?fatura|fatura (do )?cart|pagamento recebido|aplicacao|resgate|transferencia (entre contas|propria)|mesma titularidade|cdb|tesouro|poupanca/.test(norm(description));
}

const KEYWORDS: [RegExp, string][] = [
  [/ifood|rappi|restaurante|lanchonete|padaria|mercado|supermerc|atacad|acougue|hortifruti|pizz|burger|bar |cafe|assai|carrefour|extra |pao de acucar/, "Alimentação"],
  [/uber|99 ?app|99pop|99 tecnologia|posto|combustivel|shell|ipiranga|petrobras|estacionamento|pedagio|sem parar|onibus|metro|cabify/, "Transporte"],
  [/farmacia|drogaria|droga|raia|pacheco|hospital|clinica|laborat|medic|odonto|dentista|unimed|hapvida|amil/, "Saúde"],
  [/aluguel|condominio|energia|enel|equatorial|cemig|copel|light |saneago|sabesp|agua|gas |internet|vivo|claro|tim |oi fibra|net servicos/, "Moradia"],
  [/netflix|spotify|disney|prime video|amazon prime|hbo|max |youtube|cinema|ingresso|steam|playstation|xbox/, "Lazer"],
  [/escola|faculdade|curso|udemy|alura|livraria|material escolar|mensalidade/, "Educação"],
  [/amazon|mercado ?livre|mercadolivre|shopee|magalu|magazine|americanas|shein|aliexpress|renner|riachuelo|c&a|loja/, "Compras"],
  [/salario|folha|pagamento de salario|proventos/, "Salário"],
  [/rendimento|dividendo|juros sobre|jcp/, "Investimentos"],
];

const words = (s: string) => norm(s).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w.length >= 3 && !/^\d+$/.test(w));

export type CategoryInfo = { id: string; name: string; kind: "income" | "expense" };
export type PastTransaction = { title: string; categoryId: string; kind: "income" | "expense" };

export type CategoryMatch = { id: string; source: "rule" | "history" | "keyword"; pattern?: string };

/**
 * Categoria que combina com a descrição, ou null se nada combinar:
 * 1) regra da pessoa; 2) lançamentos antigos com descrição parecida (igual vale mais); 3) palavras-chave.
 */
export function findCategory(
  description: string, kind: "income" | "expense", categories: CategoryInfo[], past: PastTransaction[],
  rules: Omit<ImportRule, "id">[] = [],
): CategoryMatch | null {
  const options = categories.filter(c => c.kind === kind);
  const valid = (id: string | null | undefined) => !!id && options.some(c => c.id === id);
  const rule = matchRule(description, kind, rules);
  if (rule && valid(rule.categoryId)) return { id: rule.categoryId!, source: "rule", pattern: rule.pattern };

  const target = new Set(words(description));
  if (target.size) {
    const exact = normalizePattern(description);
    const score = new Map<string, number>();
    for (const t of past) {
      if (t.kind !== kind) continue;
      const common = words(t.title).filter(w => target.has(w)).length;
      if (!common) continue;
      const bonus = normalizePattern(t.title) === exact ? 5 : 0;
      score.set(t.categoryId, (score.get(t.categoryId) ?? 0) + common + bonus);
    }
    const best = [...score.entries()].filter(([id]) => valid(id)).sort((a, b) => b[1] - a[1])[0];
    if (best) return { id: best[0], source: "history" };
  }
  const text = ` ${norm(description)} `;
  for (const [re, name] of KEYWORDS) {
    const cat = options.find(c => norm(c.name) === norm(name));
    if (cat && re.test(text)) return { id: cat.id, source: "keyword" };
  }
  return null;
}

/** Categoria sugerida na importação: a que combinar ou, sem nada, "Outros". */
export function suggestCategory(description: string, kind: "income" | "expense", categories: CategoryInfo[], past: PastTransaction[]) {
  const found = findCategory(description, kind, categories, past);
  if (found) return found.id;
  const options = categories.filter(c => c.kind === kind);
  return (options.find(c => norm(c.name) === "outros") ?? options[0])?.id ?? "";
}

/** Já existe um lançamento igual (mesma data, valor e tipo; e mesma conta, quando informada)? */
export function isDuplicate(
  line: { date: string; amount: number; kind: "income" | "expense" },
  existing: { date: string; amount: number; kind: "income" | "expense"; accountId: string | null }[],
  accountId: string | null,
) {
  return existing.some(t => t.date === line.date && t.kind === line.kind && Math.abs(t.amount - line.amount) < 0.005
    && (!accountId || !t.accountId || t.accountId === accountId));
}

// ---------------------------------------------------------------- Regras da pessoa

/** "Quando a descrição tiver `pattern`, usar `categoryId`" (null = não importar). */
export type ImportRule = { id: string; pattern: string; kind: "income" | "expense"; categoryId: string | null };

/** Forma guardada do texto da regra: minúsculas, sem acento, espaços simples. */
export const normalizePattern = (s: string) => norm(s).replace(/\s+/g, " ").trim().slice(0, 60);

/** Regra que vale para a descrição (a de texto mais longo, que é a mais específica). */
export function matchRule<R extends Omit<ImportRule, "id">>(description: string, kind: "income" | "expense", rules: R[]): R | null {
  const text = normalizePattern(description);
  let best: R | null = null;
  for (const r of rules) {
    if (r.kind === kind && r.pattern.length >= 2 && text.includes(r.pattern) && (!best || r.pattern.length > best.pattern.length)) best = r;
  }
  return best;
}

const PREFIX = /^(compra (no |com )?(debito|credito|cartao)|pagamento de boleto( efetuado)?|pagamento efetuado|pix (enviado|recebido|transf)|pix|transferencia (enviada|recebida)( pelo pix)?|transf|ted|doc|debito automatico|deb aut)\b\s*/;

/** Texto sugerido para a regra: o nome do estabelecimento ou da pessoa, sem prefixos do banco nem números. */
export function suggestPattern(description: string) {
  const full = normalizePattern(description);
  // "Compra no débito - LOJA" -> "LOJA"; "EMPRESA - Salário" -> "EMPRESA".
  const parts = full.split(/\s+-\s+/).filter(p => p.replace(PREFIX, "").trim());
  let s = (parts[0] ?? full).replace(PREFIX, "");
  const star = s.indexOf("*");
  if (star >= 2) s = s.slice(0, star);
  s = s.split(",")[0].replace(/(^|\s)[\d./-]+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
  return (s.length >= 2 ? s : full).slice(0, 40).trim();
}
