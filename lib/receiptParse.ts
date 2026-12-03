// Acha valor, data e estabelecimento no texto lido de um comprovante (cupom fiscal, maquininha, Pix).
// O OCR erra letras e números com frequência: as regras abaixo são tolerantes e preferem não chutar.

export type ReceiptGuess = { amount: number | null; date: string | null; merchant: string | null };

const MONTHS: Record<string, number> = {
  JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6, JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12,
};

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

/** Valores em reais numa linha: "1.234,56", "45,90", "45.90", "1O,5O" (O lido no lugar de 0). */
function amountsIn(line: string) {
  const fixed = line.replace(/(?<=\d)[Oo]|[Oo](?=\d)/g, "0");
  const found: number[] = [];
  for (const m of fixed.matchAll(/(?<![\d.,])(\d{1,3}(?:\.\d{3})+|\d+)\s?[,.]\s?(\d{2})(?![\d])/g)) {
    const v = Number(`${m[1].replace(/\./g, "")}.${m[2]}`);
    if (Number.isFinite(v) && v > 0 && v < 1_000_000) found.push(Math.round(v * 100) / 100);
  }
  return found;
}

// Do mais confiável para o menos: o valor final da compra ou da transferência.
const TOTAL_KEYS = [
  /VALOR\s*A\s*PAGAR/, /TOTAL\s*A\s*PAGAR/, /VALOR\s*TOTAL/, /VALOR\s*APROVADO/,
  /^\s*TOTAL\b/, /\bTOTAL\b/,
  /VALOR\s*(DO|DA)?\s*(PIX|PAGAMENTO|TRANSFERENCIA|COMPRA)/, /^\s*VALOR\b/,
];
// Linhas com valores que não são o total.
const SKIP = /SUBTOTAL|TROCO|DESCONTO|ACRESCIMO|TRIBUTO|IMPOSTO|LEI\s*12|APROX|SALDO|LIMITE|TARIFA|JUROS|QTD|QUANT|ITENS|DINHEIRO/;

export function findAmount(lines: string[]) {
  const up = lines.map(norm);
  for (const key of TOTAL_KEYS) {
    for (let i = 0; i < up.length; i++) {
      if (!key.test(up[i]) || SKIP.test(up[i])) continue;
      // O valor pode estar na mesma linha ou na seguinte.
      const same = amountsIn(lines[i]);
      if (same.length) return same[same.length - 1];
      const next = i + 1 < lines.length && !SKIP.test(up[i + 1]) ? amountsIn(lines[i + 1]) : [];
      if (next.length) return next[0];
    }
  }
  // Sem palavra-chave: o maior valor marcado com R$.
  const withCurrency = lines.filter((l, i) => /R\s?\$/.test(l) && !SKIP.test(up[i])).flatMap(amountsIn);
  return withCurrency.length ? Math.max(...withCurrency) : null;
}

function validDate(year: number, m: number, d: number, today: string) {
  const y = year < 100 ? year + 2000 : year;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  const iso = dt.toISOString().slice(0, 10);
  // Comprovante não vem do futuro (aceita um dia de folga por fuso).
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + 1);
  return iso <= limit.toISOString().slice(0, 10) ? iso : null;
}

export function findDate(text: string, today: string) {
  const t = text.replace(/(?<=\d)[Oo]|[Oo](?=\d)/g, "0");
  // 03/12/2026, 03-12-26, 03.12.2026
  for (const m of t.matchAll(/(?<!\d)(\d{1,2})\s?[/.-]\s?(\d{1,2})\s?[/.-]\s?(\d{4}|\d{2})(?!\d)/g)) {
    const v = validDate(Number(m[3]), Number(m[2]), Number(m[1]), today);
    if (v) return v;
  }
  // 03 DEZ 2026, 3 de dezembro de 2026, 03/DEZ/2026
  for (const m of norm(t).matchAll(/(?<!\d)(\d{1,2})\s?(?:DE\s+|\/|-)?\s?(JAN|FEV|MAR|ABR|MAI|JUN|JUL|AGO|SET|OUT|NOV|DEZ)[A-Z]*\.?\s?(?:DE\s+|\/|-)?\s?(\d{4})/g)) {
    const v = validDate(Number(m[3]), MONTHS[m[2]], Number(m[1]), today);
    if (v) return v;
  }
  return null;
}

const NOT_NAME = /CNPJ|CPF|\bIE\b|INSCRI|CUPOM|DOCUMENTO|EXTRATO|NFC|NOTA\s*FISCAL|\bSAT\b|COMPROVANTE|AUTENTICA|CONSUMIDOR|PROTOCOLO|CHAVE|\bRUA\b|\bAV\b|AVENIDA|\bCEP\b|BAIRRO|\bTEL|FONE|WWW|HTTP|\bDATA\b|\bHORA\b|\bVIA\b|\bPIX\b|TRANSFER|PAGAMENTO|AGENCIA|\bCONTA\b|BANCO|INSTITUI|\bTIPO\b|CREDITO|DEBITO|VALOR|TOTAL/;

function titleCase(s: string) {
  const small = new Set(["de", "da", "do", "das", "dos", "e"]);
  return s.toLowerCase().split(" ")
    .map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
}

function looksLikeName(line: string) {
  const clean = line.replace(/[^\p{L}\d&'.\- ]/gu, " ").replace(/\s+/g, " ").trim();
  const letters = (clean.match(/\p{L}/gu) ?? []).length;
  const chars = clean.replace(/\s/g, "").length;
  return letters >= 4 && letters / Math.max(1, chars) > 0.8 && !NOT_NAME.test(norm(clean)) ? clean : null;
}

export function findMerchant(lines: string[]) {
  const up = lines.map(norm);
  // Pix/transferência/boleto: "Para", "Destino", "Recebedor", "Favorecido", "Beneficiário", "Nome".
  const LABEL = /^\s*(PARA|DESTINO|DESTINATARIO|RECEBEDOR|FAVORECIDO|BENEFICIARIO|QUEM\s*RECEBEU|NOME)\b\s*:?\s*/;
  for (let i = 0; i < lines.length; i++) {
    const m = up[i].match(LABEL);
    if (!m) continue;
    const rest = lines[i].slice(m[0].length);
    const name = looksLikeName(rest) ?? (lines[i + 1] && !LABEL.test(up[i + 1]) ? looksLikeName(lines[i + 1]) : null)
      ?? (lines[i + 2] && LABEL.test(up[i + 1]) ? looksLikeName(lines[i + 2]) : null);
    if (name) return titleCase(name).slice(0, 60);
  }
  // Cupom: o nome da loja costuma ser uma das primeiras linhas.
  for (const line of lines.slice(0, 4)) {
    const name = looksLikeName(line);
    if (name) return titleCase(name).slice(0, 60);
  }
  return null;
}

export function parseReceipt(text: string, today: string): ReceiptGuess {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  return { amount: findAmount(lines), date: findDate(text, today), merchant: findMerchant(lines) };
}
