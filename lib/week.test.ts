// Testes do resumo da semana: node --no-warnings lib/week.test.ts
import { limitForWeek, mondayOf, recordLimit, weekHistory, weekSummary, type WeekItem } from "./week.ts";

let fails = 0;
const ok = (c: boolean, m: string) => { console.log(`${c ? "OK  " : "FAIL"} ${m}`); if (!c) fails++; };
const e = (date: string, amount: number, categoryId = "a"): WeekItem => ({ kind: "expense", amount, date, categoryId });

// quinta, 03/12/2026: semana de 30/11 (seg) a 06/12 (dom)
const items = [
  e("2026-11-30", 50, "mercado"), e("2026-12-02", 20.1, "uber"), e("2026-12-02", 30, "mercado"), e("2026-12-03", 10.2, "uber"),
  e("2026-12-05", 999, "futuro"),                       // depois de hoje: não conta no gasto
  e("2026-11-23", 100, "x"), e("2026-11-26", 20, "x"),  // semana passada até quinta = 120
  e("2026-11-28", 80, "x"),                              // sábado passado: só no total
  e("2026-11-22", 500, "y"),                             // retrasada: fora
  { kind: "income", amount: 4800, date: "2026-12-01", categoryId: "sal" },
];
const w = weekSummary(items, "2026-12-03");
ok(w.start === "2026-11-30" && w.end === "2026-12-06", `semana ${w.start} a ${w.end}`);
ok(w.spent === 110.3, `gasto até hoje ${w.spent}`);
ok(w.prevSame === 120 && w.prevTotal === 200, `semana passada ${w.prevSame} / ${w.prevTotal}`);
ok(w.change === -8, `variação ${w.change}%`);
ok(w.top?.categoryId === "mercado" && w.top.amount === 80, `maior: ${w.top?.categoryId} ${w.top?.amount}`);
ok(w.count === 5, `movimentações até hoje: ${w.count}`);
ok(w.days.map(d => d.spent).join() === "50,0,50.1,10.2,0,999,0" && w.days[5].future && !w.days[3].future, "dias da semana");
ok(w.days.map(d => d.prev).join() === "100,0,0,20,0,80,0", "dias da semana passada");

const sunday = weekSummary(items, "2026-12-06");
ok(sunday.start === "2026-11-30" && sunday.spent === 1109.3 && sunday.prevSame === 200, "domingo fecha a semana inteira");
const monday = weekSummary([e("2026-11-30", 5)], "2026-11-30");
ok(monday.start === "2026-11-30" && monday.change === null && monday.prevSame === 0, "segunda sem semana passada: sem %");
const empty = weekSummary([], "2026-12-03");
ok(empty.spent === 0 && empty.top === null && empty.change === null, "semana vazia");
const year = weekSummary([e("2026-12-28", 7)], "2027-01-01");
ok(year.start === "2026-12-28" && year.spent === 7, "virada de ano");


// Histórico: semanas fechadas antes desta, desde a semana do primeiro lançamento.
const hist = weekHistory([
  e("2026-10-14", 40), e("2026-10-18", 10),            // semana de 12/10
  e("2026-11-02", 300), e("2026-11-08", 25.5),         // semana de 02/11
  e("2026-11-29", 70),                                  // domingo passado
  e("2026-12-01", 999),                                 // esta semana: fora
  { kind: "income", amount: 4800, date: "2026-11-05", categoryId: "sal" },
], "2026-12-03");
ok(hist.length === 7 && hist[0].start === "2026-10-12" && hist[6].start === "2026-11-23" && hist[6].end === "2026-11-29", `7 semanas desde o primeiro lançamento: ${hist[0]?.start} a ${hist.at(-1)?.end}`);
ok(hist.map(h => h.spent).join() === "50,0,0,325.5,0,0,70", `gasto por semana: ${hist.map(h => h.spent).join()}`);
const young = weekHistory([e("2026-11-20", 30), e("2026-11-24", 12)], "2026-12-03");
ok(young.length === 2 && young[0].start === "2026-11-16" && young.map(h => h.spent).join() === "30,12", "começa no primeiro lançamento");
ok(weekHistory([e("2026-12-01", 5)], "2026-12-03").length === 0 && weekHistory([], "2026-12-03").length === 0, "sem semana fechada: vazio");
const long = weekHistory([e("2026-01-05", 1), e("2026-11-29", 9)], "2026-12-03");
ok(long.length === 8 && long[0].start === "2026-10-05" && long.at(-1)!.spent === 9, "no máximo 8 semanas");
ok(weekHistory([e("2026-11-01", 5)], "2026-11-30", 3).map(h => h.start).join() === "2026-11-09,2026-11-16,2026-11-23", "segunda-feira: até a semana anterior");
// Teto de cada semana.
const changes = recordLimit(recordLimit(recordLimit([], "2026-11-04", 300), "2026-11-19", 200), "2026-11-20", 250);
ok(JSON.stringify(changes) === '[{"week":"2026-11-02","amount":300},{"week":"2026-11-16","amount":250}]', "última mudança da semana fica: " + JSON.stringify(changes));
ok(limitForWeek(changes, "2026-10-26") === null && limitForWeek(changes, "2026-11-02") === 300 && limitForWeek(changes, "2026-11-09") === 300
  && limitForWeek(changes, "2026-11-16") === 250 && limitForWeek(changes, "2026-11-30") === 250, "teto por semana");
const removed = recordLimit(changes, "2026-11-25", null);
ok(limitForWeek(removed, "2026-11-23") === null && limitForWeek(removed, "2026-11-16") === 250, "remover vale dali em diante");
ok(mondayOf("2026-12-06") === "2026-11-30" && mondayOf("2026-11-30") === "2026-11-30", "segunda-feira da semana");
if (fails) { console.log(`\n${fails} falha(s)`); process.exit(1); }
console.log("\nTudo certo.");
