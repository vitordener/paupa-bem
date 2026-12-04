// Testes da prévia do resumo do mês: node --no-warnings lib/monthPreview.test.ts
import { closedMonths, monthForPreview, monthPreview } from "./monthPreview.ts";
import type { PreviewData } from "./weekPreview.ts";

let fails = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "OK  " : "FAIL"} ${m}`); if (!c) fails++; };
const nb = (s: string) => s.replace(/ /g, " ");
const e = (date: string, amount: number, categoryId: string) => ({ kind: "expense" as const, amount, date, categoryId });
const i = (date: string, amount: number) => ({ kind: "income" as const, amount, date, categoryId: "sal" });

const d: PreviewData = {
  categories: [{ id: "ali", name: "Alimentação", weeklyLimit: null }, { id: "tra", name: "Transporte", weeklyLimit: null }],
  limit: null, limitHistory: [],
  items: [
    i("2026-11-05", 4800), e("2026-11-15", 289.9, "ali"), e("2026-11-16", 23.5, "tra"), e("2026-11-30", 100, "tra"),
    e("2026-10-10", 500, "ali"), i("2026-10-05", 4800),
    e("2026-12-01", 999, "ali"),
  ],
};

const s = monthForPreview(d, "2026-11");
ok(s.income === 4800 && s.expense === 413.4 && s.tx_count === 4, `novembro ${s.income} / ${s.expense} / ${s.tx_count}`);
ok(s.prev_expense === 500 && s.top_category === "Alimentação" && s.top_amount === 289.9, "outubro e maior gasto");
const m = monthPreview(d, "2026-11");
ok(m.title === "Resumo de novembro", m.title);
ok(nb(m.body) === "Você gastou R$ 413,40 (17% a menos que outubro) e recebeu R$ 4.800,00. Sobrou R$ 4.386,60. Maior gasto: Alimentação (R$ 289,90).", nb(m.body));
ok(monthForPreview(d, "2026-10").prev_expense === null, "sem gasto no mês anterior: sem comparação");
ok(nb(monthPreview(d, "2026-09").body).startsWith("Nenhuma movimentação em setembro."), "mês vazio");

const cm = closedMonths("2026-12-04");
ok(cm.length === 12 && cm[0].month === "2026-11" && cm[0].label === "novembro de 2026" && cm[11].month === "2025-12", `meses ${cm[0].label} ... ${cm[11].label}`);
ok(closedMonths("2027-01-31", 2).map(c => c.month).join() === "2026-12,2026-11", "virada do ano");

if (fails) { console.log(`\n${fails} falha(s)`); process.exit(1); }
console.log("\nTudo certo.");
