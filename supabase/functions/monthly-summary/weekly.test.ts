// Testes do resumo de domingo: node --no-warnings supabase/functions/monthly-summary/weekly.test.ts
import { categoryLimitsSentence, lastSunday, previewEnd, weeklyMessage, type Week } from "./weekly.ts";

let fails = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "OK  " : "FAIL"} ${m}`); if (!c) fails++; };
const n = (s: string) => s.replace(/ /g, " ");

const base: Week = { user_id: "u", expense: 313.4, income: 0, prev_expense: 250, top_category: "Alimentação", top_amount: 289.9, tx_count: 2, weekly_limit: 300 };
const m = weeklyMessage({ ...base, category_limits: [{ name: "Transporte", spent: 23.5, limit: 10 }, { name: "Alimentação", spent: 289.9, limit: 300 }] }, "2026-11-22");
ok(m.title === "Sua semana (16/11 a 22/11)", m.title);
ok(n(m.body) === "Você gastou R$ 313,40 (25% a mais que a semana anterior). Passou R$ 13,40 do teto de R$ 300,00. Tetos por categoria: Transporte passou R$ 13,50; Alimentação ficou dentro (sobraram R$ 10,10). Maior gasto: Alimentação (R$ 289,90).", n(m.body));
ok(!weeklyMessage({ ...base, category_limits: null }, "2026-11-22").body.includes("Tetos por categoria"), "sem tetos por categoria: frase some");
ok(n(categoryLimitsSentence([{ name: "A", spent: 50, limit: 50 }])) === "Tetos por categoria: A chegou ao teto.", "chegou ao teto");
const many = categoryLimitsSentence(["A", "B", "C", "D", "E"].map(x => ({ name: x, spent: 1, limit: 10 })));
ok(n(many).endsWith("; e mais 2."), "no máximo 3: " + n(many));
ok(n(categoryLimitsSentence([{ name: "A", spent: "12.5" as unknown as number, limit: "10.00" as unknown as number }])) === "Tetos por categoria: A passou R$ 2,50.", "números vindos como texto do banco");
ok(weeklyMessage({ ...base, tx_count: 0 }, "2026-11-22").body.startsWith("Nenhuma movimentação"), "semana vazia continua igual");

// Prévia: qual semana mandar (hoje é sexta, 04/12/2026; última semana fechada termina em 29/11)
const T = "2026-12-04";
ok(lastSunday(T) === "2026-11-29" && lastSunday("2026-11-29") === "2026-11-29", "último domingo (domingo é ele mesmo)");
ok(previewEnd(undefined, T) === "2026-11-29", "sem pedido: última semana fechada");
ok(previewEnd("errado", T) === "2026-11-29" && previewEnd("2026-13-45", T) === "2026-11-29", "pedido inválido: última semana fechada");
ok(previewEnd("2026-11-22", T) === "2026-11-22", "domingo pedido");
ok(previewEnd("2026-11-17", T) === "2026-11-22", "terça vira o domingo da semana");
ok(previewEnd("2026-12-02", T) === "2026-11-29" && previewEnd("2027-03-01", T) === "2026-11-29", "semana aberta ou futura: última fechada");
ok(previewEnd("2026-09-13", T) === "2026-09-13", "12ª semana para trás ainda vale");
ok(previewEnd("2026-09-06", T) === null, "13ª semana para trás: recusa");
ok(previewEnd(undefined, "2026-11-29") === "2026-11-29", "no domingo, a semana que termina hoje");

if (fails) { console.log(`\n${fails} falha(s)`); process.exit(1); }
console.log("\nTudo certo.");
