// Prévia dos resumos (domingo e dia 1º) no modo demonstração: node e2e/notifications.demo.mjs
// Sem conta online não há envio, mas a prévia aparece com o texto que chegaria no domingo.
import { ok, norm, openApp, editDemo, fitsWidth, run, VIEWPORTS } from "./helpers.mjs";

/** Gastos em Alimentação nas duas últimas semanas fechadas e em outubro, teto da semana de R$ 300 e de R$ 150 em Alimentação. */
const seed = d => {
  const food = d.categories.find(c => c.name === "Alimentação");
  food.weeklyLimit = 150;
  d.weeklyLimit = 300;
  const add = (date, amount) => d.transactions.push({ id: crypto.randomUUID(), title: "Prévia", categoryId: food.id, date, amount, kind: "expense",
    recurringId: null, accountId: null, installment: null, receipt: null });
  add("2026-11-24", 120); add("2026-11-28", 80);   // 23/11 a 29/11: R$ 200
  add("2026-11-18", 250);                          // 16/11 a 22/11: R$ 250
  add("2026-10-20", 600);                          // outubro: R$ 600 (novembro fica 25% menor)
};

run("Prévia dos resumos (demo)", async browser => {
  const errors = [];
  for (const [tag, options] of Object.entries(VIEWPORTS)) {
    const { context, page } = await openApp(browser, options, errors);
    const openModal = async () => {
      await page.getByRole("button", { name: "Notificações e avisos" }).click();
      await page.getByRole("heading", { name: "Prévia dos resumos" }).waitFor();
    };
    const card = page.getByLabel("Notificação da semana escolhida");
    const select = page.getByLabel("Semana da prévia");

    // Dados de exemplo como vêm: na última semana só houve entrada.
    await openModal();
    const weeks = await select.locator("option").allTextContents();
    ok(weeks.length === 8 && weeks[0] === "Última semana (23/11 a 29/11)" && weeks[7] === "05/10 a 11/10", `${tag}: 8 semanas para escolher`);
    ok(norm(await card.innerText()) === "P Sua semana (23/11 a 29/11) Nenhum gasto nesta semana e você recebeu R$ 650,00. Boa!", `${tag}: semana só com entrada`);
    ok(await page.getByRole("button", { name: "Receber esta prévia nos meus aparelhos" }).count() === 0, `${tag}: sem conta online, sem botão de envio`);
    ok(norm(await page.locator(".nt-preview-note").innerText()).startsWith("É assim que chega no domingo, com uma conta online"), `${tag}: explica como receber`);

    // Com gastos e tetos: o texto completo, igual ao da notificação.
    await editDemo(page, seed);
    await openModal();
    ok(norm(await card.innerText()) === "P Sua semana (23/11 a 29/11) Você gastou R$ 200,00 (20% a menos que a semana anterior). "
      + "Ficou dentro do teto de R$ 300,00 (sobraram R$ 100,00). Tetos por categoria: Alimentação passou R$ 50,00. Maior gasto: Alimentação (R$ 200,00).",
      `${tag}: última semana com teto geral e por categoria`);
    await select.selectOption({ label: "16/11 a 22/11" });
    ok(norm(await card.innerText()) === "P Sua semana (16/11 a 22/11) Você gastou R$ 250,00. Ficou dentro do teto de R$ 300,00 (sobraram R$ 50,00). "
      + "Tetos por categoria: Alimentação passou R$ 100,00. Maior gasto: Alimentação (R$ 250,00).", `${tag}: trocar a semana muda a prévia`);
    await select.selectOption({ label: "09/11 a 15/11" });
    ok(norm(await card.innerText()).endsWith("Nenhuma movimentação lançada nesta semana. Que tal lançar seus gastos para não perder o controle?"), `${tag}: semana vazia`);

    // Resumo do mês (dia 1º).
    await page.getByRole("radio", { name: "Dia 1º (mês)" }).click();
    const monthSelect = page.getByLabel("Mês da prévia");
    const months = await monthSelect.locator("option").allTextContents();
    ok(months.length === 12 && months[0] === "Último mês (novembro de 2026)" && months[11] === "dezembro de 2025", `${tag}: 12 meses para escolher`);
    const monthCard = page.getByLabel("Notificação do mês escolhido");
    ok(norm(await monthCard.innerText()) === "P Resumo de novembro Você gastou R$ 450,00 (25% a menos que outubro) e recebeu R$ 650,00. Sobrou R$ 200,00. "
      + "Maior gasto: Alimentação (R$ 450,00).", `${tag}: resumo de novembro`);
    await monthSelect.selectOption({ label: "setembro de 2026" });
    ok(norm(await monthCard.innerText()) === "P Resumo de setembro Nenhuma movimentação em setembro. Que tal lançar seus gastos para acompanhar o mês?", `${tag}: mês vazio`);
    ok(norm(await page.locator(".nt-preview-note").innerText()).startsWith("É assim que chega no dia 1º"), `${tag}: nota do dia 1º`);
    await page.getByRole("radio", { name: "Domingo (semana)" }).click();
    ok(norm(await card.innerText()).startsWith("P Sua semana (09/11 a 15/11)"), `${tag}: voltar para a semana mantém a escolhida`);

    ok(await fitsWidth(page), `${tag}: sem rolagem lateral`);
    await context.close();
  }
  ok(errors.length === 0, "sem erros no navegador" + (errors.length ? `: ${errors.join(" | ")}` : ""));
});
