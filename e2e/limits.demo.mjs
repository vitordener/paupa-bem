// Teto da semana (geral e por categoria), sugestão pela média e histórico no modo demonstração: node e2e/limits.demo.mjs
import { ok, norm, openApp, reloadApp, editDemo, fitsWidth, run, VIEWPORTS } from "./helpers.mjs";

/** Um gasto antigo (10/11, R$ 650) para ter semanas fechadas com gasto. */
const oldExpense = d => {
  const c = d.categories.find(x => x.kind === "expense");
  d.transactions.push({ id: crypto.randomUUID(), title: "Antigo", categoryId: c.id, date: "2026-11-10", amount: 650, kind: "expense",
    recurringId: null, accountId: null, installment: null, receipt: null });
};

run("Tetos da semana (demo)", async browser => {
  const errors = [];
  for (const [tag, options] of Object.entries(VIEWPORTS)) {
    // Teto geral: definir, guardar no navegador e remover.
    {
      const { context, page } = await openApp(browser, options, errors);
      const W = page.locator(".week-panel");
      await W.getByRole("button", { name: "Definir teto da semana" }).click();
      ok(norm(await W.locator(".wk-limit-nosuggest").innerText()).startsWith("Depois de 2 semanas completas"), `${tag}: sem base, explica quando a sugestão aparece`);
      await W.getByLabel("Teto de gastos da semana (R$)").fill("500");
      await W.getByRole("button", { name: "Salvar" }).click();
      const t = norm(await W.locator(".wk-limit").innerText());
      ok(t.includes("R$ 396,30 de R$ 500,00") && t.includes("Restam R$ 103,70 até domingo · cerca de R$ 34,56/dia nos 3 dias"), `${tag}: teto geral`);
      ok(await W.locator(".wk-hist").count() === 0, `${tag}: com 1 semana fechada só, sem histórico`);
      await reloadApp(page);
      ok(norm(await W.locator(".wk-limit").innerText()).includes("de R$ 500,00"), `${tag}: teto guardado no navegador`);
      await W.getByRole("button", { name: "Mudar teto da semana" }).click();
      await W.getByRole("button", { name: "Remover teto" }).click();
      await W.getByRole("button", { name: "Definir teto da semana" }).waitFor();
      ok(true, `${tag}: remover teto`);
      await context.close();
    }

    // Sugestão pela média e histórico das semanas, com um gasto antigo.
    {
      const { context, page } = await openApp(browser, options, errors);
      const W = page.locator(".week-panel");
      await editDemo(page, oldExpense);
      await W.getByRole("button", { name: "Definir teto da semana" }).click();
      const G = W.getByRole("group", { name: "Sugestão de teto" });
      ok(norm(await G.locator("p").innerText()) === "Nas últimas 3 semanas, você gastou em média R$ 216,67 por semana (de R$ 0,00 a R$ 650,00).", `${tag}: média das semanas`);
      await G.getByRole("button").first().click();
      const value = await W.getByLabel("Teto de gastos da semana (R$)").inputValue();
      ok(value === "220,00", `${tag}: botão da média preenche ${value}`);
      await W.getByRole("button", { name: "Salvar" }).click();
      ok(norm(await W.locator(".wk-limit").innerText()).includes("de R$ 220,00"), `${tag}: teto pela sugestão salvo`);
      ok(norm(await W.locator(".wk-hist-title").innerText()) === "Últimas 3 semanas: você ainda não tinha teto nelas", `${tag}: histórico sem teto antes`);
      await editDemo(page, d => { d.weeklyLimitHistory.unshift({ week: "2026-11-09", amount: 600 }); });
      ok(norm(await W.locator(".wk-hist-title").innerText()) === "Últimas 3 semanas: dentro do teto em 2 de 3", `${tag}: cada semana com o seu teto`);
      await context.close();
    }

    // Teto por categoria.
    {
      const { context, page } = await openApp(browser, options, errors);
      const C = page.locator(".week-panel .wk-cats");
      await C.getByRole("button", { name: "Teto para uma categoria" }).click();
      await C.getByRole("combobox", { name: "Categoria" }).selectOption({ label: "Alimentação" });
      ok((await C.locator(".wk-limit-nosuggest").innerText()).includes("em Alimentação"), `${tag}: categoria sem base, explica`);
      await C.getByLabel("Teto da semana (R$)").fill("300");
      await C.getByRole("button", { name: "Salvar" }).click();
      const row = C.locator(".wk-cat").first();
      ok(norm(await row.innerText()) === "Alimentação R$ 286,40 de R$ 300,00 Restam R$ 13,60 até domingo (3 dias). Já usou mais de 80%.", `${tag}: teto de Alimentação`);
      ok((await row.getAttribute("class")).includes("warning"), `${tag}: amarelo acima de 80%`);
      await reloadApp(page);
      await C.getByRole("button", { name: "Mudar teto da semana de Alimentação" }).click();
      await C.getByLabel("Teto da semana de Alimentação (R$)").fill("250");
      await C.getByRole("button", { name: "Salvar" }).click();
      ok(norm(await row.innerText()).includes("Passou R$ 36,40 do teto."), `${tag}: mudar o teto (passou)`);
      ok((await row.getAttribute("class")).includes("over"), `${tag}: vermelho acima do teto`);
      await C.getByRole("button", { name: "Mudar teto da semana de Alimentação" }).click();
      await C.getByRole("button", { name: "Remover teto" }).click();
      ok(await C.locator(".wk-cat").count() === 0, `${tag}: remover teto da categoria`);
      ok(await fitsWidth(page), `${tag}: sem rolagem lateral`);
      await context.close();
    }
  }
  ok(errors.length === 0, "sem erros no navegador" + (errors.length ? `: ${errors.join(" | ")}` : ""));
});
