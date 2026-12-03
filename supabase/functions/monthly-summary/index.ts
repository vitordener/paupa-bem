// Envia o resumo do mês por notificação (Web Push).
//  - {"mode":"cron"} com o cabeçalho x-cron-secret: todo dia 1º, resumo do mês que acabou, para todos.
//  - {"mode":"test"} com o login do usuário: resumo do mês atual (até agora), só para os aparelhos dele.
//  - {"mode":"budget","alerts":[...]} com o cabeçalho x-cron-secret: aviso de orçamento (80% ou 100% do limite),
//    pedido pelo próprio banco quando um lançamento faz a categoria passar do nível.
import { createClient } from "npm:@supabase/supabase-js@2.49.1";
import webpush from "npm:web-push@3.6.7";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Ano e mês de hoje no horário de Brasília. */
function brazilToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(new Date());
  return { y: Number(parts.find(p => p.type === "year")!.value), m: Number(parts.find(p => p.type === "month")!.value) };
}

type Summary = { user_id: string; income: number; expense: number; prev_expense: number | null; top_category: string | null; top_amount: number | null; tx_count: number };

function message(s: Summary, monthIdx: number, month: string, partial: boolean) {
  const name = MONTHS[monthIdx];
  const prevName = MONTHS[(monthIdx + 11) % 12];
  const title = partial ? `Resumo de ${name} (até agora)` : `Resumo de ${name}`;
  const income = Number(s.income), expense = Number(s.expense);
  if (s.tx_count === 0) {
    return { title, body: `Nenhuma movimentação em ${name}. Que tal lançar seus gastos para acompanhar o mês?`, url: `/?mes=${month}` };
  }
  const parts: string[] = [];
  let spent = `Você gastou ${money(expense)}`;
  const prev = s.prev_expense === null ? null : Number(s.prev_expense);
  if (!partial && prev && prev > 0 && expense > 0) {
    const diff = Math.round(((expense - prev) / prev) * 100);
    if (diff !== 0) spent += ` (${Math.abs(diff)}% ${diff > 0 ? "a mais" : "a menos"} que ${prevName})`;
  }
  parts.push(`${spent} e recebeu ${money(income)}.`);
  const left = income - expense;
  parts.push(left >= 0 ? `Sobrou ${money(left)}.` : `Faltou ${money(-left)}.`);
  if (s.top_category && s.top_amount) parts.push(`Maior gasto: ${s.top_category} (${money(Number(s.top_amount))}).`);
  return { title, body: parts.join(" "), url: `/?mes=${month}` };
}

type BudgetAlert = { user_id: string; category: string; spent: number; limit: number; level: number; month: string };

function budgetMessage(a: BudgetAlert) {
  const spent = Number(a.spent), limit = Number(a.limit);
  const name = MONTHS[Number(a.month.slice(5, 7)) - 1];
  const url = `/?mes=${a.month}`;
  if (a.level >= 100) {
    const over = spent - limit;
    return {
      title: `Limite de ${a.category} atingido`,
      body: over > 0.005
        ? `Você gastou ${money(spent)} de ${money(limit)} em ${name}: ${money(over)} acima do limite.`
        : `Você gastou todo o limite de ${money(limit)} em ${name}.`,
      url,
    };
  }
  return {
    title: `${a.category}: ${Math.floor((spent / limit) * 100)}% do limite`,
    body: `Você já gastou ${money(spent)} de ${money(limit)} em ${name}. Restam ${money(Math.max(limit - spent, 0))}.`,
    url,
  };
}

type Sub = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: cfg, error: cfgError } = await admin.rpc("push_config").single<{ vapid_public: string; vapid_private: string; cron_secret: string }>();
  if (cfgError || !cfg?.vapid_private) return json({ error: "config" }, 500);

  const body = await req.json().catch(() => ({}));
  webpush.setVapidDetails("https://paupa-bem.onrender.com", cfg.vapid_public, cfg.vapid_private);
  const stats = { sent: 0, removed: 0, failed: 0 };
  const send = async (sub: Sub, message: { title: string; body: string; url: string }, tag?: string) => {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(tag ? { ...message, tag } : message), { TTL: 60 * 60 * 24 });
      stats.sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      // Aparelho desinstalou ou bloqueou: remove a inscrição.
      if (code === 404 || code === 410) { await admin.from("push_subscriptions").delete().eq("id", sub.id); stats.removed++; }
      else stats.failed++;
    }
  };

  if (body.mode === "budget") {
    if (req.headers.get("x-cron-secret") !== cfg.cron_secret) return json({ error: "unauthorized" }, 401);
    const alerts = (Array.isArray(body.alerts) ? body.alerts : []).slice(0, 200) as BudgetAlert[];
    const users = [...new Set(alerts.map(a => a.user_id))];
    if (!users.length) return json(stats);
    const { data: subs, error: subsError } = await admin.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").in("user_id", users);
    if (subsError) return json({ error: "subscriptions" }, 500);
    for (const a of alerts) {
      const msg = budgetMessage(a);
      for (const sub of (subs as Sub[]).filter(x => x.user_id === a.user_id)) await send(sub, msg, `orcamento-${a.month}-${a.category}`);
    }
    return json(stats);
  }

  let onlyUser: string | null = null;
  let partial = false;
  if (body.mode === "cron") {
    if (req.headers.get("x-cron-secret") !== cfg.cron_secret) return json({ error: "unauthorized" }, 401);
  } else if (body.mode === "test") {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: auth } = await admin.auth.getUser(jwt);
    if (!auth?.user) return json({ error: "unauthorized" }, 401);
    onlyUser = auth.user.id;
    partial = true;
  } else {
    return json({ error: "mode" }, 400);
  }

  // Mês do resumo: o que acabou (agendado) ou o atual (teste).
  const today = brazilToday();
  const target = partial ? today : today.m === 1 ? { y: today.y - 1, m: 12 } : { y: today.y, m: today.m - 1 };
  const month = `${target.y}-${String(target.m).padStart(2, "0")}`;

  const { data: summaries, error } = await admin.rpc("monthly_push_summaries", { p_month: `${month}-01`, p_user: onlyUser });
  if (error) return json({ error: "summary" }, 500);

  let subsQuery = admin.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth");
  if (onlyUser) subsQuery = subsQuery.eq("user_id", onlyUser);
  const { data: subs, error: subsError } = await subsQuery;
  if (subsError) return json({ error: "subscriptions" }, 500);

  const byUser = new Map((summaries as Summary[]).map(s => [s.user_id, s]));
  for (const sub of (subs ?? []) as Sub[]) {
    const s = byUser.get(sub.user_id);
    if (s) await send(sub, message(s, target.m - 1, month, partial));
  }
  return json({ month, ...stats });
});
