// Testes do resumo do mês: node --no-warnings supabase/functions/monthly-summary/monthly.test.ts
import { monthlyMessage, previewMonth, type Summary } from "./monthly.ts";

let fails = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "OK  " : "FAIL"} ${m}`); if (!c) fails++; };
const nb = (s: string) => s.replace(/ /g, " ");
const s = (o: Partial<Summary>): Summary => ({ user_id: "", income: 0, expense: 0, prev_expense: null, top_category: null, top_amount: null, tx_count: 1, ...o });

const full = monthlyMessage(s({ income: 4800, expense: 2340, prev_expense: 2660, top_category: "Alimentação", top_amount: 980 }), "2026-11", false);
ok(full.title === "Resumo de novembro" && full.url === "/?mes=2026-11", full.title);
ok(nb(full.body) === "Você gastou R$ 2.340,00 (12% a menos que outubro) e recebeu R$ 4.800,00. Sobrou R$ 2.460,00. Maior gasto: Alimentação (R$ 980,00).", nb(full.body));
const part = monthlyMessage(s({ income: 100, expense: 300, prev_expense: 50 }), "2026-12", true);
ok(part.title === "Resumo de dezembro (até agora)" && nb(part.body) === "Você gastou R$ 300,00 e recebeu R$ 100,00. Faltou R$ 200,00.", `até agora: ${nb(part.body)}`);
ok(nb(monthlyMessage(s({ expense: 10, prev_expense: 10 }), "2026-01", false).body).includes("Você gastou R$ 10,00 e"), "igual ao anterior: sem porcentagem");
ok(monthlyMessage(s({ tx_count: 0 }), "2026-01", false).body.startsWith("Nenhuma movimentação em janeiro."), "mês vazio");
ok(nb(monthlyMessage(s({ expense: 50, prev_expense: 100 }), "2026-01", false).body).includes("(50% a menos que dezembro)"), "janeiro compara com dezembro");

// Qual mês a prévia manda (hoje: 04/12/2026)
const T = "2026-12-04";
ok(JSON.stringify(previewMonth(undefined, T)) === '{"month":"2026-12","partial":true}', "sem pedido: mês atual até agora");
ok(JSON.stringify(previewMonth("2026-13", T)) === '{"month":"2026-12","partial":true}' && previewMonth("x", T)?.month === "2026-12", "pedido inválido: mês atual");
ok(JSON.stringify(previewMonth("2026-11", T)) === '{"month":"2026-11","partial":false}', "mês fechado completo");
ok(previewMonth("2027-02", T)?.partial === true && previewMonth("2026-12", T)?.month === "2026-12", "atual ou futuro: até agora");
ok(previewMonth("2025-12", T)?.month === "2025-12", "12º mês para trás vale");
ok(previewMonth("2025-11", T) === null, "13º mês para trás: recusa");
ok(previewMonth("2026-12", "2027-01-01")?.partial === false, "virada do ano");

if (fails) { console.log(`\n${fails} falha(s)`); process.exit(1); }
console.log("\nTudo certo.");
