// Prévia do resumo de domingo nas notificações, no modo real (com .env.local e uma conta de teste):
//   E2E_EMAIL=... E2E_PASSWORD=... node e2e/notifications.real.mjs
// O navegador de teste não recebe notificação de verdade: o teste finge as notificações ativadas neste aparelho
// e responde no lugar da função monthly-summary, conferindo o que o app manda para ela.
import { ok, norm, openApp, run, VIEWPORTS } from "./helpers.mjs";

const login = { email: process.env.E2E_EMAIL, password: process.env.E2E_PASSWORD };
if (!login.email || !login.password) {
  console.log("Notificações (real): pulado. Informe E2E_EMAIL e E2E_PASSWORD de uma conta de teste.");
  process.exit(0);
}

/** Roda no navegador antes do app: permissão concedida e uma inscrição de push já existente. */
const fakePush = () => {
  Object.defineProperty(window, "Notification", { value: { permission: "granted", requestPermission: async () => "granted" }, configurable: true });
  window.PushManager = window.PushManager || function () {};
  const sub = { endpoint: "https://push.example/teste", unsubscribe: async () => true, toJSON: () => ({}) };
  const reg = { pushManager: { getSubscription: async () => sub } };
  Object.defineProperty(navigator, "serviceWorker", {
    value: { getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg), addEventListener() {} }, configurable: true,
  });
};

run("Notificações (real)", async browser => {
  const errors = [];
  for (const [tag, options] of Object.entries(VIEWPORTS)) {
    const { context, page } = await openApp(browser, options, errors, { login, init: fakePush });
    const calls = [];
    let reply = { sent: 1, removed: 0, failed: 0 };
    await page.route("**/functions/v1/monthly-summary", async route => {
      const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
      if (route.request().method() === "OPTIONS") return route.fulfill({ status: 200, headers: cors });
      calls.push({ body: route.request().postDataJSON(), auth: route.request().headers()["authorization"] ?? "" });
      await route.fulfill({ status: 200, contentType: "application/json", headers: cors, body: JSON.stringify(reply) });
    });

    await page.getByRole("button", { name: "Notificações e avisos" }).click();
    const button = page.getByRole("button", { name: "Receber esta prévia nos meus aparelhos" });
    await button.waitFor();
    ok(await page.getByText("Ativado neste aparelho").isVisible(), `${tag}: notificações ativadas neste aparelho`);

    // Hoje (fixo) é sexta, 04/12/2026: a última semana fechada vai de 23/11 a 29/11.
    const select = page.getByLabel("Semana da prévia");
    const weeks = await select.locator("option").allTextContents();
    ok(weeks.length === 8 && weeks[0] === "Última semana (23/11 a 29/11)" && weeks[7] === "05/10 a 11/10", `${tag}: 8 semanas para escolher`);
    // A prévia aparece aqui mesmo, calculada com os lançamentos da conta.
    const card = page.getByLabel("Notificação da semana escolhida");
    ok(/^P Sua semana \(23\/11 a 29\/11\) \S/.test(norm(await card.innerText())), `${tag}: prévia da última semana na tela`);

    await button.click();
    await page.getByText("O resumo de 23/11 a 29/11 deve chegar").waitFor();
    ok(calls[0]?.body.mode === "weekly-test" && calls[0]?.body.end === "2026-11-29", `${tag}: pede a última semana`);
    ok(/^Bearer \S+/.test(calls[0]?.auth ?? ""), `${tag}: vai com o login do usuário`);

    await select.selectOption({ label: "16/11 a 22/11" });
    ok(norm(await card.innerText()).startsWith("P Sua semana (16/11 a 22/11)"), `${tag}: prévia muda com a semana`);
    await button.click();
    await page.getByText("O resumo de 16/11 a 22/11 deve chegar").waitFor();
    ok(calls[1]?.body.end === "2026-11-22", `${tag}: pede a semana escolhida`);

    // Resumo do mês: escolhe novembro e manda com o mês pedido.
    await page.getByRole("radio", { name: "Dia 1º (mês)" }).click();
    ok(norm(await page.getByLabel("Notificação do mês escolhido").innerText()).startsWith("P Resumo de novembro"), `${tag}: prévia do mês na tela`);
    await button.click();
    await page.getByText("O resumo de novembro de 2026 deve chegar").waitFor();
    ok(calls[2]?.body.mode === "test" && calls[2]?.body.month === "2026-11", `${tag}: pede o mês escolhido`);

    // Nenhum aparelho recebeu: mostra o erro em vez de "Enviado!".
    reply = { sent: 0, removed: 0, failed: 0 };
    await button.click();
    await page.getByText("Não foi possível enviar a prévia agora").waitFor();
    ok(await button.isEnabled(), `${tag}: sem aparelho recebendo, mostra o erro e libera o botão`);
    await context.close();
  }
  ok(errors.length === 0, "sem erros no navegador" + (errors.length ? `: ${errors.join(" | ")}` : ""));
});
