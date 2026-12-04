// Envia o resumo do mês por notificação (Web Push).
//  - {"mode":"cron"} com o cabeçalho x-cron-secret: todo dia 1º, resumo do mês que acabou, para todos.
//  - {"mode":"test"} com o login do usuário: resumo do mês atual (até agora), só para os aparelhos dele.
//  - {"mode":"budget","alerts":[...]} com o cabeçalho x-cron-secret: aviso de orçamento (80% ou 100% do limite),
//    pedido pelo próprio banco quando um lançamento faz a categoria passar do nível.
//  - {"mode":"due"} com o cabeçalho x-cron-secret: todo dia, o que vence daqui a 1, 2 ou 3 dias, conforme a preferência
//    de cada pessoa (fatura do cartão e despesas mensais). Quem desligou um tipo de aviso não recebe (filtrado no banco).
//  - {"mode":"weekly-limit","alerts":[...]} com o cabeçalho x-cron-secret: aviso do teto da semana (80% ou 100%),
//    pedido pelo próprio banco quando um lançamento faz o gasto da semana passar do nível. Com "category":
//    o teto da semana só daquela categoria.
//  - {"mode":"weekly"} com o cabeçalho x-cron-secret: todo domingo, a semana (segunda a domingo) comparada com a anterior.
//  - {"mode":"purge"} com o cabeçalho x-cron-secret: todo dia, apaga da lixeira o que passou de 30 dias e as fotos sem uso.
//  - "hour" (9 ou 20) nos modos agendados: só para quem escolheu receber nesse horário (sem "hour" = 9).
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

/** Sem category: teto geral da semana. Com category: teto da semana só daquela categoria. */
type WeeklyLimitAlert = { user_id: string; spent: number; limit: number; level: number; week: string; today: string; category_id?: string; category?: string };

function weeklyLimitMessage(a: WeeklyLimitAlert) {
  const spent = Number(a.spent), limit = Number(a.limit);
  const daysLeft = 7 - ((new Date(`${a.today}T12:00:00Z`).getUTCDay() + 6) % 7);
  const until = daysLeft <= 1 ? "Hoje é o último dia da semana." : `Faltam ${daysLeft} dias até domingo, contando hoje.`;
  const url = "/";
  if (a.category) {
    const name = String(a.category).slice(0, 40);
    if (a.level >= 100) {
      const over = spent - limit;
      return {
        title: `${name}: teto da semana atingido`,
        body: over > 0.005
          ? `Você gastou ${money(spent)} em ${name} nesta semana: ${money(over)} acima do teto de ${money(limit)}. ${until}`
          : `Você gastou todo o teto de ${money(limit)} de ${name} desta semana. ${until}`,
        url,
      };
    }
    return {
      title: `${name}: ${Math.floor((spent / limit) * 100)}% do teto da semana`,
      body: `Você já gastou ${money(spent)} de ${money(limit)} em ${name} nesta semana. Restam ${money(Math.max(limit - spent, 0))} até domingo.`,
      url,
    };
  }
  if (a.level >= 100) {
    const over = spent - limit;
    return {
      title: "Teto da semana atingido",
      body: over > 0.005
        ? `Você gastou ${money(spent)} nesta semana: ${money(over)} acima do teto de ${money(limit)}. ${until}`
        : `Você gastou todo o teto de ${money(limit)} desta semana. ${until}`,
      url,
    };
  }
  const left = Math.max(limit - spent, 0);
  const perDay = daysLeft > 1 ? ` (cerca de ${money(Math.floor((left / daysLeft) * 100) / 100)}/dia)` : "";
  return {
    title: `Semana: ${Math.floor((spent / limit) * 100)}% do teto`,
    body: `Você já gastou ${money(spent)} de ${money(limit)} nesta semana. Restam ${money(left)} até domingo${perDay}.`,
    url,
  };
}

/** Data de hoje (AAAA-MM-DD) no horário de Brasília. */
const brazilDate = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

type Due = { user_id: string; kind: "card" | "recurring"; name: string; amount: number; due_date: string; days: number };

function dueMessage(items: Due[]) {
  const d = items[0].due_date;
  const when = `dia ${d.slice(8, 10)}/${d.slice(5, 7)} (${WEEKDAYS[new Date(`${d}T12:00:00Z`).getUTCDay()]})`;
  const label = (i: Due) => (i.kind === "card" ? `Fatura do ${i.name}` : i.name);
  const url = `/?mes=${d.slice(0, 7)}`;
  const days = Number(items[0].days) || 2;
  const inDays = days === 1 ? "amanhã" : `em ${days} dias`;
  if (items.length === 1) {
    const i = items[0];
    return {
      title: `${label(i)} vence ${inDays}`,
      body: i.kind === "card" ? `Faltam ${money(Number(i.amount))} para pagar. Vencimento ${when}.` : `${money(Number(i.amount))}, ${when}.`,
      url,
    };
  }
  const sorted = [...items].sort((a, b) => Number(b.amount) - Number(a.amount));
  const shown = sorted.slice(0, 4).map(i => `${label(i)} ${money(Number(i.amount))}`);
  const rest = sorted.length - shown.length;
  const list = rest > 0 ? `${shown.join(", ")} e mais ${rest}` : `${shown.slice(0, -1).join(", ")} e ${shown.at(-1)}`;
  const total = items.reduce((s, i) => s + Number(i.amount), 0);
  return { title: `${items.length} contas vencem ${inDays}`, body: `${when[0].toUpperCase()}${when.slice(1)}: ${list}. Total ${money(total)}.`, url };
}

type Week = { user_id: string; expense: number; income: number; prev_expense: number | null; top_category: string | null; top_amount: number | null; tx_count: number; weekly_limit: number | null };

/** Domingo que fecha a semana: hoje, se for domingo; senão, o último domingo. */
function lastSunday(today: string) {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.toISOString().slice(0, 10);
}
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

function weeklyMessage(w: Week, end: string) {
  const start = new Date(`${end}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 6);
  const title = `Sua semana (${ddmm(start.toISOString().slice(0, 10))} a ${ddmm(end)})`;
  const url = `/?mes=${end.slice(0, 7)}`;
  const expense = Number(w.expense), income = Number(w.income);
  if (w.tx_count === 0) return { title, body: "Nenhuma movimentação lançada nesta semana. Que tal lançar seus gastos para não perder o controle?", url };
  if (expense === 0) return { title, body: `Nenhum gasto nesta semana${income > 0 ? ` e você recebeu ${money(income)}` : ""}. Boa!`, url };
  let spent = `Você gastou ${money(expense)}`;
  const prev = w.prev_expense === null ? 0 : Number(w.prev_expense);
  if (prev > 0) {
    const diff = Math.round(((expense - prev) / prev) * 100);
    spent += diff === 0 ? " (o mesmo que a semana anterior)" : ` (${Math.abs(diff)}% ${diff > 0 ? "a mais" : "a menos"} que a semana anterior)`;
  }
  const parts = [`${spent}.`];
  const limit = w.weekly_limit === null ? 0 : Number(w.weekly_limit);
  if (limit > 0) {
    parts.push(expense <= limit
      ? `Ficou dentro do teto de ${money(limit)} (sobraram ${money(limit - expense)}).`
      : `Passou ${money(expense - limit)} do teto de ${money(limit)}.`);
  }
  if (w.top_category && w.top_amount) parts.push(`Maior gasto: ${w.top_category} (${money(Number(w.top_amount))}).`);
  return { title, body: parts.join(" "), url };
}

type Sub = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string };

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: cfg, error: cfgError } = await admin.rpc("push_config").single<{ vapid_public: string; vapid_private: string; cron_secret: string }>();
  if (cfgError || !cfg?.vapid_private) return json({ error: "config" }, 500);

  const body = await req.json().catch(() => ({}));
  const hour = body.hour === 20 ? 20 : 9;
  if (body.mode === "purge") {
    if (req.headers.get("x-cron-secret") !== cfg.cron_secret) return json({ error: "unauthorized" }, 401);
    const { data: gone, error: purgeError } = await admin.rpc("purge_deleted_transactions");
    if (purgeError) return json({ error: "purge" }, 500);
    const paths = ((gone ?? []) as { receipt_path: string }[]).map(g => g.receipt_path);
    let removed = 0;
    for (let i = 0; i < paths.length; i += 100) {
      const { data } = await admin.storage.from("receipts").remove(paths.slice(i, i + 100));
      removed += data?.length ?? 0;
    }
    return json({ receipts: paths.length, removed });
  }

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

  if (body.mode === "weekly-limit") {
    if (req.headers.get("x-cron-secret") !== cfg.cron_secret) return json({ error: "unauthorized" }, 401);
    const alerts = (Array.isArray(body.alerts) ? body.alerts : []).slice(0, 200) as WeeklyLimitAlert[];
    const users = [...new Set(alerts.map(a => a.user_id))];
    if (!users.length) return json(stats);
    const { data: subs, error: subsError } = await admin.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").in("user_id", users);
    if (subsError) return json({ error: "subscriptions" }, 500);
    for (const a of alerts) {
      const msg = weeklyLimitMessage(a);
      for (const sub of (subs as Sub[]).filter(x => x.user_id === a.user_id)) await send(sub, msg, a.category_id ? `teto-semana-${a.week}-${a.category_id}` : `teto-semana-${a.week}`);
    }
    return json(stats);
  }

  if (body.mode === "due") {
    if (req.headers.get("x-cron-secret") !== cfg.cron_secret) return json({ error: "unauthorized" }, 401);
    const { data: due, error: dueError } = await admin.rpc("due_push_reminders", { p_today: brazilDate(), p_hour: hour });
    if (dueError) return json({ error: "due" }, 500);
    const byUser = new Map<string, Due[]>();
    for (const i of (due ?? []) as Due[]) byUser.set(i.user_id, [...(byUser.get(i.user_id) ?? []), i]);
    if (!byUser.size) return json(stats);
    const { data: subs, error: subsError } = await admin.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").in("user_id", [...byUser.keys()]);
    if (subsError) return json({ error: "subscriptions" }, 500);
    for (const sub of (subs ?? []) as Sub[]) {
      const items = byUser.get(sub.user_id)!;
      await send(sub, dueMessage(items), `vencimentos-${items[0].due_date}`);
    }
    return json({ users: byUser.size, ...stats });
  }

  if (body.mode === "weekly") {
    if (req.headers.get("x-cron-secret") !== cfg.cron_secret) return json({ error: "unauthorized" }, 401);
    const end = typeof body.end === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.end) ? lastSunday(body.end) : lastSunday(brazilDate());
    const { data: weeks, error: weekError } = await admin.rpc("weekly_push_summaries_v2", { p_end: end, p_hour: hour });
    if (weekError) return json({ error: "weekly" }, 500);
    const byUser = new Map(((weeks ?? []) as Week[]).map(w => [w.user_id, w]));
    if (!byUser.size) return json({ end, users: 0, ...stats });
    const { data: subs, error: subsError } = await admin.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").in("user_id", [...byUser.keys()]);
    if (subsError) return json({ error: "subscriptions" }, 500);
    for (const sub of (subs ?? []) as Sub[]) await send(sub, weeklyMessage(byUser.get(sub.user_id)!, end), `semana-${end}`);
    return json({ end, users: byUser.size, ...stats });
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

  const { data: summaries, error } = await admin.rpc("monthly_push_summaries", { p_month: `${month}-01`, p_user: onlyUser, p_hour: onlyUser ? null : hour });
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
