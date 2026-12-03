// Testes do relatório anual. Rode com:  npm run test:report
import { reportYears, yearReport } from "./report.ts";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(ok ? "OK  " : "FAIL", name, ok ? "" : `\n     veio     ${JSON.stringify(got)}\n     esperado ${JSON.stringify(want)}`);
};
let n = 0;
const tx = (date: string, amount: number, kind: "income" | "expense", categoryId = "ali", title = "x") => ({ id: String(n++), title, categoryId, date, amount, kind });
const names = new Map([["ali", "Alimentação"], ["mor", "Moradia"], ["sal", "Salário"], ["c1", "C1"], ["c2", "C2"], ["c3", "C3"]]);

const txs = [
  tx("2025-12-10", 1000, "expense"),
  tx("2026-03-05", 5000, "income", "sal"), tx("2026-03-10", 1500, "expense", "mor", "Aluguel"), tx("2026-03-12", 300.1, "expense", "ali"),
  tx("2026-04-05", 5000, "income", "sal"), tx("2026-04-10", 1500, "expense", "mor", "Aluguel"), tx("2026-04-20", 2400, "expense", "ali", "Mercado do mês"),
  tx("2026-06-02", 0.3, "expense", "ali"),
  tx("2027-01-01", 99, "expense"),
];
const rep = yearReport(txs, 2026, names, "2026-06-15");
eq("totais", [rep.income, rep.expense, rep.net, rep.count], [10000, 5700.4, 4299.6, 7]);
eq("sobrou %", Math.round(rep.savedShare! * 1000) / 10, 43);
eq("meses: março a junho (4), média", [rep.monthsCounted, rep.avgExpense], [4, 1425.1]);
eq("mês a mês", rep.months.slice(2, 6).map(m => [m.month, m.income, m.expense, m.net]),
  [["2026-03", 5000, 1800.1, 3199.9], ["2026-04", 5000, 3900, 1100], ["2026-05", 0, 0, 0], ["2026-06", 0, 0.3, -0.3]]);
eq("categorias", rep.categories.map(c => [c.name, c.amount, Math.round(c.share * 100)]), [["Alimentação", 2700.4, 47], ["Moradia", 3000, 53]].sort((a, b) => (b[1] as number) - (a[1] as number)));
eq("destaques", [rep.biggest?.title, rep.priciest?.month, rep.bestMonth?.month], ["Mercado do mês", "2026-04", "2026-03"]);
eq("vs ano anterior", Math.round(rep.vsPrevious! * 1000) / 1000, 4.7);

const past = yearReport(txs, 2025, names, "2026-06-15");
eq("ano passado: média em 1 mês (dez)", [past.monthsCounted, past.avgExpense, past.vsPrevious, past.savedShare], [1, 1000, null, null]);
const empty = yearReport(txs, 2024, names, "2026-06-15");
eq("ano vazio", [empty.count, empty.monthsCounted, empty.avgExpense, empty.biggest, empty.categories.length], [0, 0, 0, null, 0]);
const future = yearReport(txs, 2027, names, "2026-06-15");
eq("ano futuro (parcelas): sem média", [future.expense, future.monthsCounted], [99, 0]);

const many = [1, 2, 3, 4].map(i => tx("2026-05-01", i * 10, "expense", ["ali", "c1", "c2", "c3"][i - 1]));
eq("agrupa o resto", yearReport(many, 2026, names, "2026-06-15", 3).categories.map(c => [c.name, c.amount]), [["C3", 40], ["C2", 30], ["Outras 2 categorias", 30]]);
eq("anos", reportYears(txs, "2026-06-15"), [2027, 2026, 2025]);

if (failed) process.exit(1);
