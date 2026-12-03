// Planilha CSV no formato que o Excel brasileiro abre direto:
// separador ";", vírgula decimal, datas dd/mm/aaaa e BOM UTF-8 (para os acentos).

export type CsvRow = {
  date: string; // AAAA-MM-DD
  title: string;
  type: "Receita" | "Despesa" | "Transferência";
  category: string;
  account: string;
  /** Receita positiva, despesa negativa; transferência positiva. */
  amount: number;
  installment: string;
};

export const CSV_HEADER = ["Data", "Descrição", "Tipo", "Categoria", "Conta", "Valor (R$)", "Parcela"];

const brDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
/** 1234.5 -> "1234,50" (sem separador de milhar, para o Excel ler como número). */
export const csvNumber = (v: number) => (v < 0 ? "-" : "") + Math.abs(v).toFixed(2).replace(".", ",");

/** Texto seguro: aspas quando preciso e sem virar fórmula no Excel (=, +, -, @). */
export function csvText(v: string) {
  let s = v;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildCsv(rows: CsvRow[]) {
  const lines = [CSV_HEADER.join(";")];
  for (const r of rows) {
    lines.push([brDate(r.date), csvText(r.title), r.type, csvText(r.category), csvText(r.account), csvNumber(r.amount), r.installment].join(";"));
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

/** Baixa o arquivo no navegador. */
export function downloadCsv(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "poupabem-dezembro-2026.csv" ou "poupabem-todo-periodo.csv". */
export function csvFilename(label: string) {
  const slug = label.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `poupabem-${slug}.csv`;
}
