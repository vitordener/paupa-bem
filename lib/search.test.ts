// Testes da busca: node --no-warnings lib/search.test.ts
import { matchSearch, parseSearch, type SearchItem } from "./search.ts";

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

if (fails) { console.log(`\n${fails} falha(s)`); process.exit(1); }
console.log("\nTudo certo.");
