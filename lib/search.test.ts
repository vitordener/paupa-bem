// Testes da busca: node --no-warnings lib/search.test.ts
import { matchSearch, parseSearch, previousRange, totalsByCategory, withoutPeriod, type SearchItem } from "./search.ts";

let fails = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "OK  " : "FAIL"} ${m}`); if (!c) fails++; };

const items: (SearchItem & { id: string })[] = [
  { id: "mercado", text: "Mercado Extra Alimentação Nubank", kind: "expense", amount: 289.9, date: "2026-11-15" },
  { id: "uber", text: "Uber 99 Transporte Carteira", kind: "expense", amount: 23.5, date: "2026-11-16" },
  { id: "salario", text: "Salário Salário Itaú", kind: "income", amount: 4800, date: "2026-11-05" },
  { id: "aluguel", text: "Aluguel Moradia Itaú", kind: "expense", amount: 1500, date: "2026-12-10" },
  { id: "tv", text: "TV parcela 3/10 Compras Nubank", kind: "expense", amount: 150, date: "2025-12-03" },
  { id: "transf", text: "Transferência reserva Itaú Nubank", kind: "transfer", amount: 100, date: "2026-11-15" },
];
const ids = (q: string) => items.filter(i => matchSearch(parseSearch(q), i)).map(i => i.id).join(",");
const eq = (q: string, want: string) => { const got = ids(q); ok(got === want, `"${q}" → ${got}${got === want ? "" : ` (esperado ${want})`}`); };

eq("", "mercado,uber,salario,aluguel,tv,transf");
eq("mercado", "mercado");
eq("alimentacao", "mercado");          // sem acento acha com acento
eq("ALIMENTAÇÃO", "mercado");
eq("itau", "salario,aluguel,transf");  // conta
eq("nubank compras", "tv");            // várias palavras: todas precisam bater
eq("> 1000", "salario,aluguel");
eq(">1500", "salario");                // estritamente acima
eq(">= 1500", "salario,aluguel");
eq("acima de 200", "mercado,salario,aluguel");
eq("até 100", "uber,transf");
eq("abaixo de 100", "uber");
eq("menos de R$ 23,50", "");
eq("100-300", "mercado,tv,transf");
eq("entre 1.000 e 5.000", "salario,aluguel");
eq("de 300 a 100", "mercado,tv,transf"); // ordem invertida
eq("150", "tv");
eq("289", "mercado");                  // sem centavos: parte inteira
eq("289,90", "mercado");
eq("R$ 289,9", "mercado");
eq("289,00", "");
eq("99", "uber");                      // número no nome
eq("1.500", "aluguel");
eq("1500,00", "aluguel");
eq("15/11", "mercado,transf");
eq("3/10", "tv");                      // parcela
eq("15/11/2026", "mercado,transf");
eq("15/11/25", "");
eq("novembro", "mercado,uber,salario,transf");
eq("dezembro itau", "aluguel");
eq("2025", "tv");                      // ano
eq("saidas", "mercado,uber,aluguel,tv");
eq("saídas > 200", "mercado,aluguel");
eq("entradas", "salario");
eq("transferencias", "transf");
eq("nubank novembro > 50", "mercado,transf");
eq("xyz", "");

const labels = parseSearch("saídas acima de 100 novembro 15/11 89,90").labels;
ok(JSON.stringify(labels) === JSON.stringify(["Só saídas", "Valor acima de R$ 100,00", "Valor R$ 89,90", "Dia 15/11", "Novembro"]), "rótulos: " + labels.join(" | "));
ok(parseSearch("mercado").labels.length === 0, "texto puro não mostra rótulos");
ok(parseSearch("2025").labels[0] === "Ano 2025 ou valor R$ 2.025,00", "rótulo de ano");

// Períodos relativos a hoje (hoje = sexta, 04/12/2026).
const T = "2026-12-04";
const at = (q: string) => items.filter(i => matchSearch(parseSearch(q, T), i)).map(i => i.id).join(",");
const eqT = (q: string, want: string) => { const got = at(q); ok(got === want, `"${q}" (hoje ${T}) → ${got}${got === want ? "" : ` (esperado ${want})`}`); };
eqT("este mês", "aluguel");
eqT("esse mes", "aluguel");
eqT("mês passado", "mercado,uber,salario,transf");
eqT("saídas do mês passado", "mercado,uber");
eqT("últimos 30 dias", "mercado,uber,salario,transf"); // 05/11 a 04/12
eqT("últimos 29 dias", "mercado,uber,transf");
eqT("nos últimos 30 dias > 50", "mercado,salario,transf");
eqT("últimos 3 meses", "mercado,uber,salario,transf");
eqT("última 1 semana", "");
eqT("este ano", "mercado,uber,salario,aluguel,transf");
eqT("ano passado", "tv");
eqT("semana passada", "");
eqT("esta semana", "");                              // 30/11 a 06/12
eqT("hoje", "");
eqT("últimos 0 dias", "");                           // 0 não é período: vira busca por texto
eqT("este mês mercado", "");
eqT("ultimos 20 dias novembro", "mercado,uber,transf"); // 15/11 a 04/12, só novembro
const per = parseSearch("saídas últimos 30 dias", T);
ok(JSON.stringify(per.period) === JSON.stringify({ from: "2026-11-05", to: "2026-12-04" }), "período: " + JSON.stringify(per.period));
ok(per.labels.join(" | ") === "Só saídas | Últimos 30 dias (05/11 a 04/12)", "rótulo: " + per.labels.join(" | "));
ok(parseSearch("este mês", T).labels[0] === "Este mês (dezembro)", "rótulo este mês");
ok(parseSearch("mês passado", "2026-01-10").labels[0] === "Mês passado (dezembro)", "mês passado em janeiro: " + parseSearch("mês passado", "2026-01-10").labels[0]);
ok(JSON.stringify(parseSearch("mês passado", "2026-01-10").period) === JSON.stringify({ from: "2025-12-01", to: "2025-12-31" }), "mês passado vira o ano");
ok(parseSearch("esta semana", T).labels[0] === "Esta semana (30/11 a 06/12)", "rótulo semana: " + parseSearch("esta semana", T).labels[0]);
ok(JSON.stringify(parseSearch("últimos 3 meses", "2026-05-31").period) === JSON.stringify({ from: "2026-03-01", to: "2026-05-31" }), "3 meses no fim do mês: " + JSON.stringify(parseSearch("últimos 3 meses", "2026-05-31").period));
ok(JSON.stringify(parseSearch("este mês mês passado", T).period) === JSON.stringify({ from: "2026-12-01", to: "2026-11-30" }), "dois períodos sem dia em comum");
ok(parseSearch("mercado", T).period === null, "sem período: null");

// Total por categoria.
const tot = totalsByCategory([
  { categoryId: "ali", kind: "expense", amount: 289.9 }, { categoryId: "tra", kind: "expense", amount: 23.5 },
  { categoryId: "ali", kind: "expense", amount: 30.1 }, { categoryId: "sal", kind: "income", amount: 4800 },
  { categoryId: "tra", kind: "expense", amount: 0.1 }, { categoryId: "tra", kind: "expense", amount: 0.2 },
]);
ok(tot.expense.map(r => `${r.categoryId}:${r.amount}:${r.count}:${Math.round(r.share * 1000)}`).join() === "ali:320:2:931,tra:23.8:3:69", "saídas por categoria: " + tot.expense.map(r => `${r.categoryId}:${r.amount}:${r.count}:${Math.round(r.share * 1000)}`).join());
ok(tot.income.length === 1 && tot.income[0].share === 1, "entradas por categoria");
ok(totalsByCategory([]).expense.length === 0, "lista vazia");
// Período anterior.
const pr = (a: string, b: string) => JSON.stringify(previousRange(a, b));
ok(pr("2026-12-01", "2026-12-31") === '{"from":"2026-11-01","to":"2026-11-30","label":"novembro"}', "mês → mês anterior: " + pr("2026-12-01", "2026-12-31"));
ok(pr("2026-01-01", "2026-01-31") === '{"from":"2025-12-01","to":"2025-12-31","label":"dezembro"}', "janeiro → dezembro");
ok(pr("2026-01-01", "2026-12-31") === '{"from":"2025-01-01","to":"2025-12-31","label":"2025"}', "ano → ano anterior");
ok(pr("2026-09-01", "2026-11-30") === '{"from":"2026-06-01","to":"2026-08-31","label":"jun. a ago."}', "3 meses inteiros: " + pr("2026-09-01", "2026-11-30"));
ok(pr("2026-11-05", "2026-12-04") === '{"from":"2026-10-06","to":"2026-11-04","label":"06/10 a 04/11"}', "30 dias: " + pr("2026-11-05", "2026-12-04"));
ok(pr("2026-01-02", "2026-01-05") === '{"from":"2025-12-29","to":"2026-01-01","label":"29/12/2025 a 01/01"}', "vira o ano: " + pr("2026-01-02", "2026-01-05"));
ok(pr("2026-12-04", "2026-12-04") === '{"from":"2026-12-03","to":"2026-12-03","label":"03/12"}', "um dia");
ok(pr("2026-11-30", "2026-12-06") === '{"from":"2026-11-23","to":"2026-11-29","label":"23/11 a 29/11"}', "semana");
const wp = withoutPeriod(parseSearch("saídas últimos 30 dias > 10", T));
ok(wp.parts.length === 2 && !wp.fixedDate && wp.period === null, "sem período: tira só o período");
ok(withoutPeriod(parseSearch("novembro", T)).fixedDate && withoutPeriod(parseSearch("15/11", T)).fixedDate && withoutPeriod(parseSearch("2025", T)).fixedDate, "datas fixas");
if (fails) { console.log(`\n${fails} falha(s)`); process.exit(1); }
console.log("\nTudo certo.");
