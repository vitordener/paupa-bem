// Utilidades dos testes de tela (Playwright). Rodam contra o app já aberto em E2E_URL, no modo demonstração
// (sem .env.local): os dados de exemplo têm datas fixas, então o relógio do navegador fica parado em
// sexta, 04/12/2026, 12h (Brasília). Assim o resultado não depende do dia em que o teste roda.
import { createRequire } from "module";

// Carregado pelo jeito antigo (require) para achar também um Playwright instalado globalmente (NODE_PATH).
const { chromium, devices } = createRequire(import.meta.url)("playwright");

const URL = process.env.E2E_URL || "http://localhost:3100/";
const TODAY = new Date("2026-12-04T12:00:00-03:00");

let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? "OK  " : "FAIL"} ${msg}`); if (!cond) failures++; };
/** Texto da tela sem espaços especiais (o "R$" usa espaço não separável). */
const norm = s => s.replace(/ /g, " ").replace(/\s+/g, " ").trim();

const VIEWPORTS = {
  desktop: { viewport: { width: 1360, height: 1000 } },
  celular: { ...devices["iPhone 13"] },
};

const READY = 'button[title^="Importar extrato"]:not([disabled])';

/**
 * Abre o app num contexto novo com o relógio fixo e junta os erros do navegador em `errors`.
 * `login`: {email, password} para o modo real (tela de entrada); `init`: função que roda antes do app em cada página.
 */
async function openApp(browser, options, errors, { login, init } = {}) {
  const context = await browser.newContext({ ...options, timezoneId: "America/Sao_Paulo", locale: "pt-BR" });
  await context.clock.setFixedTime(TODAY);
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => m.type() === "error" && errors.push(m.text()));
  await page.goto(URL);
  if (login) {
    await page.fill("input[type=email]", login.email);
    await page.fill("input[type=password]", login.password);
    await page.locator("form button[type=submit]").click();
  }
  await page.waitForSelector(READY);
  return { context, page };
}

/** Recarrega a página e espera o app ficar pronto. */
async function reloadApp(page) {
  await page.reload();
  await page.waitForSelector(READY);
}

/** Modo demonstração: muda os dados guardados no navegador (`fn` recebe o objeto e o altera) e recarrega. */
async function editDemo(page, fn) {
  await page.evaluate(source => {
    const key = "poupabem-demo-v2";
    const data = JSON.parse(localStorage.getItem(key));
    new Function("d", `(${source})(d)`)(data);
    localStorage.setItem(key, JSON.stringify(data));
  }, fn.toString());
  await reloadApp(page);
}

/** Sem rolagem lateral (nada passando da largura da tela). */
async function fitsWidth(page) {
  const [scroll, width] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  return scroll <= width;
}

/** Roda o teste e sai com código 1 se algo falhou. */
function run(name, fn) {
  (async () => {
    const browser = await chromium.launch();
    try { await fn(browser); } catch (e) { console.error(e); failures++; } finally { await browser.close(); }
    console.log(failures ? `\n${name}: ${failures} falha(s)` : `\n${name}: tudo certo.`);
    process.exit(failures ? 1 : 0);
  })();
}

export { ok, norm, openApp, reloadApp, editDemo, fitsWidth, run, VIEWPORTS };
