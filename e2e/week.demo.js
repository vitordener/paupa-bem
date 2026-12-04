// Cartão "Esta semana" no modo demonstração: node e2e/week.demo.js
const { ok, norm, openApp, run, VIEWPORTS } = require("./helpers");

run("Esta semana (demo)", async browser => {
  const errors = [];
  for (const [tag, options] of Object.entries(VIEWPORTS)) {
    const { context, page } = await openApp(browser, options, errors);
    const text = norm(await page.locator(".week-panel").innerText());
    // Demo: Supermercado R$ 286,40 (02/12) e Internet R$ 109,90 (01/12) nesta semana; nada na semana passada.
    ok(text.includes("R$ 396,30 gastos até hoje"), `${tag}: total da semana`);
    ok(text.includes("Maior gasto: Alimentação (R$ 286,40)"), `${tag}: maior gasto`);
    ok(text.includes("Na semana passada, até sexta, você não tinha gastado nada."), `${tag}: comparação com a semana passada`);
    ok(text.includes("Segunda, 30/11 a domingo, 06/12"), `${tag}: semana de segunda a domingo`);
    const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    ok(scroll <= width, `${tag}: sem rolagem lateral`);
    await context.close();
  }
  ok(errors.length === 0, "sem erros no navegador" + (errors.length ? `: ${errors.join(" | ")}` : ""));
});
