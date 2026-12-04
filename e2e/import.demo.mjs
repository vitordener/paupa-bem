// Importar extrato (OFX e CSV de fatura) no modo demonstração: node e2e/import.demo.mjs
import { fileURLToPath } from "url";
import { ok, norm, openApp, run, VIEWPORTS } from "./helpers.mjs";
const fixture = name => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

run("Importar extrato (demo)", async browser => {
  const errors = [];
  const { context, page: p } = await openApp(browser, VIEWPORTS.desktop, errors);
  const modal = p.locator(".import-modal");

  // Contas: Nubank (conta) e Cartão Nubank (fecha dia 3, vence dia 10).
  await p.getByRole("button", { name: "Adicionar conta" }).click();
  const m = p.locator(".modal");
  await m.locator('.am-new label:has-text("Nome") input').fill("Nubank");
  await m.getByRole("button", { name: "Adicionar conta" }).click(); await p.waitForTimeout(250);
  await m.getByRole("button", { name: "Cartão de crédito" }).click();
  await m.locator('.am-new label:has-text("Nome") input').fill("Cartão Nubank");
  await m.locator('.am-new label:has-text("Fecha") input').fill("3");
  await m.locator('.am-new label:has-text("Vence") input').fill("10");
  await m.getByRole("button", { name: "Adicionar cartão" }).click(); await p.waitForTimeout(250);
  await m.getByRole("button", { name: "Fechar" }).click();

  // Arquivo sem coluna de data.
  await p.getByRole("button", { name: "Importar", exact: true }).click();
  await modal.locator("input[type=file]").setInputFiles(fixture("ruim.csv"));
  ok((await modal.locator(".form-error").innerText()).includes("Data"), "CSV sem data: mensagem clara");

  // OFX em Windows-1252 na conta Nubank.
  await modal.locator("select").first().selectOption({ label: "Nubank" });
  await modal.locator("input[type=file]").setInputFiles(fixture("extrato.ofx"));
  await p.waitForSelector(".im-row");
  const rows = await p.locator(".im-row").evaluateAll(els => els.map(e => ({
    checked: e.querySelector("input").checked,
    title: e.querySelector(".im-info b").textContent,
    category: e.querySelector(".im-cat").selectedOptions[0].text,
    tag: e.querySelector(".im-tag")?.textContent ?? "",
  })));
  ok(rows.length === 5, "5 linhas lidas");
  ok(rows[2].title === "Pix recebido - Maria Conceição", "acentos do OFX (Windows-1252) corretos");
  // A demo já tem Internet R$ 109,90 em 01/12 e Supermercado R$ 286,40 em 02/12: mesma data e valor = já existe.
  ok(!rows[0].checked && rows[0].tag === "já existe", "Vivo de 01/12 (mesmo valor da Internet da demo) marcado como já existente");
  ok(!rows[1].checked && rows[1].tag === "já existe", "Supermercado de 02/12 marcado como já existente");
  ok(!rows[3].checked && rows[3].tag === "transferência?", "pagamento de fatura desmarcado");
  ok(rows[0].category === "Moradia" && rows[4].category === "Transporte", "categorias sugeridas (Vivo → Moradia, Uber → Transporte)");
  await p.locator(".im-row").nth(2).locator(".im-cat").selectOption({ label: "Renda extra" });
  const button = norm(await modal.locator(".primary-button").innerText());
  ok(button === "Importar 2 lançamentos", "botão: " + button);
  await modal.locator(".primary-button").click(); await p.waitForSelector(".im-done");
  await p.locator(".im-done .primary-button").click();
  const list = await p.locator(".transaction-list .transaction-row").allInnerTexts();
  ok(list.some(t => t.includes("Uber *Trip") && t.includes("Nubank")) && list.some(t => t.includes("Pix recebido") && t.includes("Renda extra")),
    "lançamentos importados aparecem com conta e categoria");

  // Reimportar o mesmo arquivo: tudo vira duplicado.
  await p.getByRole("button", { name: "Importar", exact: true }).click();
  await modal.locator("select").first().selectOption({ label: "Nubank" });
  await modal.locator("input[type=file]").setInputFiles(fixture("extrato.ofx")); await p.waitForSelector(".im-row");
  ok(norm(await modal.locator(".primary-button").innerText()) === "Marque o que importar", "reimportar o mesmo extrato não duplica");
  await p.getByRole("button", { name: "Fechar" }).click();

  // Fatura do cartão em CSV (compras de 28 e 29/11 e o pagamento de 30/11).
  await p.getByRole("button", { name: "Importar", exact: true }).click();
  await modal.locator("select").first().selectOption({ label: "Cartão Nubank" });
  await modal.locator("input[type=file]").setInputFiles(fixture("nubank-fatura.csv")); await p.waitForSelector(".im-row");
  const card = await p.locator(".im-row").evaluateAll(els => els.map(e => ({
    checked: e.querySelector("input").checked,
    category: e.querySelector(".im-cat").selectedOptions[0].text,
    amount: e.querySelector("strong").textContent,
  })));
  ok(card[0].amount.startsWith("−") && card[0].category === "Alimentação" && card[1].category === "Lazer" && !card[2].checked,
    "fatura: compras como despesa, pagamento desmarcado");
  await modal.locator(".primary-button").click(); await p.waitForSelector(".im-done");
  await p.locator(".im-done .primary-button").click();
  // Depois de importar, a lista vai para o mês do lançamento mais recente importado (29/11).
  ok(norm(await p.locator(".period-label b").innerText()) === "Novembro de 2026", "vai para novembro, o mês da fatura importada");
  await context.close();

  // Celular, tema escuro: a revisão do extrato cabe na tela.
  const { context: mobile, page: q } = await openApp(browser, { ...VIEWPORTS.celular, colorScheme: "dark" }, errors);
  await q.getByRole("button", { name: "Importar", exact: true }).click();
  await q.locator(".import-modal input[type=file]").setInputFiles(fixture("extrato.ofx")); await q.waitForSelector(".im-row");
  const [scroll, width] = await q.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  ok(scroll <= width, "celular: sem rolagem lateral");
  await mobile.close();

  ok(errors.length === 0, "sem erros no navegador" + (errors.length ? `: ${errors.join(" | ")}` : ""));
});
