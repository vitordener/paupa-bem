// Testes da prévia do resumo de domingo: node --no-warnings lib/weekPreview.test.ts
import { weekForPreview, weekPreview, type PreviewData } from "./weekPreview.ts";

let fails = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "OK  " : "FAIL"} ${m}`); if (!c) fails++; };
const e = (date: string, amount: number, categoryId: string) => ({ kind: "expense" as const, amount, date, categoryId });
const i = (date: string, amount: number) => ({ kind: "income" as const, amount, date, categoryId: "sal" });
const nb = (s: string) => s.replace(/ /g, " ");

const base: PreviewData = {
  categories: [
    { id: "ali", name: "Alimentação", weeklyLimit: 300 },
    { id: "del", name: "Delivery", weeklyLimit: 80 },
    { id: "tra", name: "Transporte", weeklyLimit: null },
    { id: "sal", name: "Salário", weeklyLimit: null },
  ],
  limit: 500,
  limitHistory: [],
  items: [
    // semana de 16/11 a 22/11
    e("2026-11-16", 120.5, "ali"), e("2026-11-18", 95, "del"), e("2026-11-20", 60, "tra"), e("2026-11-22", 40, "ali"), i("2026-11-20", 4800),
    // semana anterior (09/11 a 15/11)
    e("2026-11-10", 200, "ali"), e("2026-11-15", 50, "tra"),
    // fora: 08/11 e 23/11
    e("2026-11-08", 999, "ali"), e("2026-11-23", 999, "ali"),
  ],
};

const w = weekForPreview(base, "2026-11-22");
ok(w.expense === 315.5 && w.income === 4800 && w.tx_count === 5, `números da semana ${w.expense} / ${w.income} / ${w.tx_count}`);
ok(w.prev_expense === 250, `semana anterior ${w.prev_expense}`);
ok(w.top_category === "Alimentação" && w.top_amount === 160.5, `maior gasto ${w.top_category} ${w.top_amount}`);
ok(w.weekly_limit === 500, "sem histórico: teto de hoje");
ok(JSON.stringify(w.category_limits) === JSON.stringify([{ name: "Delivery", limit: 80, spent: 95 }, { name: "Alimentação", limit: 300, spent: 160.5 }]),
  "tetos por categoria, do mais estourado ao mais folgado");

const m = weekPreview(base, "2026-11-22");
ok(m.title === "Sua semana (16/11 a 22/11)", m.title);
ok(nb(m.body) === "Você gastou R$ 315,50 (26% a mais que a semana anterior). Ficou dentro do teto de R$ 500,00 (sobraram R$ 184,50). "
  + "Tetos por categoria: Delivery passou R$ 15,00; Alimentação ficou dentro (sobraram R$ 139,50). Maior gasto: Alimentação (R$ 160,50).", nb(m.body));
ok(m.url === "/?mes=2026-11", "abre o mês da semana");

// Histórico do teto: vale o da semana; antes do primeiro registro, sem teto.
const hist = { ...base, limitHistory: [{ week: "2026-11-09", amount: 300 }, { week: "2026-11-23", amount: 500 }] };
ok(weekForPreview(hist, "2026-11-22").weekly_limit === 300, "histórico: teto que valia na semana");
ok(weekForPreview({ ...base, limitHistory: [{ week: "2026-11-23", amount: 500 }] }, "2026-11-22").weekly_limit === null, "histórico: antes do primeiro teto, sem teto");

// Semana sem nada / só entrada / semana anterior sem gasto.
ok(nb(weekPreview(base, "2026-11-01").body).startsWith("Nenhuma movimentação lançada nesta semana."), "semana vazia");
const onlyIncome = weekPreview({ ...base, items: [i("2026-11-20", 100)] }, "2026-11-22");
ok(nb(onlyIncome.body) === "Nenhum gasto nesta semana e você recebeu R$ 100,00. Boa!", nb(onlyIncome.body));
ok(weekForPreview({ ...base, items: [e("2026-11-20", 10, "ali"), i("2026-11-12", 50)] }, "2026-11-22").prev_expense === null, "semana anterior só com entrada: sem comparação");
// Categoria apagada: entra no total, não no maior gasto.
const gone = weekForPreview({ ...base, items: [e("2026-11-20", 70, "x"), e("2026-11-20", 30, "tra")] }, "2026-11-22");
ok(gone.expense === 100 && gone.top_category === "Transporte", "categoria desconhecida fora do maior gasto");

if (fails) { console.log(`\n${fails} falha(s)`); process.exit(1); }
console.log("\nTudo certo.");
