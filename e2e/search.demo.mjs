// Busca com período, resumo por categoria e comparação no modo demonstração: node e2e/search.demo.mjs
import { ok, norm, openApp, fitsWidth, run, VIEWPORTS } from "./helpers.mjs";

run("Busca e categorias (demo)", async browser => {
  const errors = [];
  for (const [tag, options] of Object.entries(VIEWPORTS)) {
    const { context, page } = await openApp(browser, options, errors);
    const search = page.getByLabel("Buscar movimentação");
    const rows = page.locator(".transaction-list .transaction-row");
    const subtitle = page.locator(".transactions-panel .panel-heading p");

    // Período relativo na busca: "mês passado" troca o mês da lista por novembro.
    await search.fill("mês passado");
    await page.waitForTimeout(200);
    const dates = (await page.locator(".transaction-list .transaction-info span").allInnerTexts()).map(norm);
    ok(dates.length > 0 && dates.every(d => d.includes("/11/2026")), `${tag}: "mês passado" mostra só novembro (${dates.length})`);
    ok(norm(await subtitle.innerText()) === "Entradas e saídas de 01/11 a 30/11, pelo período da busca.", `${tag}: subtítulo com o período`);
    await page.getByRole("button", { name: /Salvar esta busca/ }).click();
    await page.getByRole("button", { name: "mês passado", exact: true }).waitFor();
    ok(true, `${tag}: atalho "mês passado" salvo`);

    await search.fill("últimos 7 dias");
    await page.waitForTimeout(200);
    ok(norm(await subtitle.innerText()) === "Entradas e saídas de 28/11 a 04/12, pelo período da busca.", `${tag}: "últimos 7 dias" vai de 28/11 a 04/12`);

    // Resumo por categoria do mês, comparado com novembro.
    await search.fill("este mês");
    await page.waitForTimeout(200);
    const total = await rows.count();
    await page.getByRole("button", { name: "Por categoria" }).click();
    ok(norm(await page.locator(".list-cats-compare").innerText()) === "Comparado com novembro, com a mesma busca e filtros.", `${tag}: compara com novembro`);
    const cats = page.locator(".list-cats-group.expense .list-cat-row");
    const count = await cats.count();
    ok(count >= 2, `${tag}: ${count} categorias de saída`);
    const deltas = (await page.locator(".list-cat-delta").allInnerTexts()).map(norm);
    ok(deltas.length > 0 && deltas.every(d => /a mais|a menos|igual ao período anterior|nada nessa categoria antes/.test(d)), `${tag}: diferença por categoria (${deltas[0]})`);

    // Tocar na categoria filtra a lista; tocar de novo volta.
    const first = cats.first();
    const name = norm(await first.locator(".list-cat-name").innerText());
    const n = Number((await first.locator(".list-cat-count").innerText()).replace("×", ""));
    await first.click();
    await page.waitForTimeout(200);
    ok(await rows.count() === n && await first.getAttribute("aria-pressed") === "true", `${tag}: tocar em ${name} mostra só os ${n} dela`);
    await first.click();
    await page.waitForTimeout(200);
    ok(await rows.count() === total, `${tag}: tocar de novo volta a mostrar as ${total}`);
    await page.getByRole("button", { name: "Esconder categorias" }).click();
    ok(await page.locator("#list-cats").count() === 0, `${tag}: esconder categorias`);

    ok(await fitsWidth(page), `${tag}: sem rolagem lateral`);
    await context.close();
  }
  ok(errors.length === 0, "sem erros no navegador" + (errors.length ? `: ${errors.join(" | ")}` : ""));
});
