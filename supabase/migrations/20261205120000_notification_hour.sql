-- Horário dos avisos: resumo do mês e contas a vencer de manhã (9h) ou à noite (20h), horário de Brasília.
-- O aviso de orçamento continua na hora do lançamento.
alter table public.notification_prefs add column send_hour smallint not null default 9 check (send_hour in (9, 20));

-- p_hour: só quem escolheu esse horário (null = todos, como antes).
drop function public.monthly_push_summaries(date, uuid);
create function public.monthly_push_summaries(p_month date, p_user uuid default null, p_hour integer default null)
returns table (user_id uuid, income numeric, expense numeric, prev_expense numeric, top_category text, top_amount numeric, tx_count integer)
language sql stable security invoker set search_path = '' as $$
  with users as (
    select distinct s.user_id from public.push_subscriptions s
    left join public.notification_prefs np on np.user_id = s.user_id
    -- No envio agendado, só quem quer o resumo e no horário escolhido; o teste (p_user) sempre manda.
    where (p_user is null and coalesce(np.monthly_summary, true) and (p_hour is null or coalesce(np.send_hour, 9) = p_hour))
       or s.user_id = p_user
  ),
  cur as (
    select t.user_id, t.type, t.category_id, t.amount from public.transactions t
    join users u on u.user_id = t.user_id
    where t.date >= p_month and t.date < (p_month + interval '1 month')::date
  ),
  prev as (
    select t.user_id, sum(t.amount) as expense from public.transactions t
    join users u on u.user_id = t.user_id
    where t.type = 'expense' and t.date >= (p_month - interval '1 month')::date and t.date < p_month
    group by t.user_id
  ),
  top as (
    select distinct on (c.user_id) c.user_id, cat.name, sum(c.amount) as amount
    from cur c join public.categories cat on cat.id = c.category_id
    where c.type = 'expense'
    group by c.user_id, cat.name
    order by c.user_id, sum(c.amount) desc
  )
  select u.user_id,
    coalesce((select sum(amount) from cur where cur.user_id = u.user_id and type = 'income'), 0),
    coalesce((select sum(amount) from cur where cur.user_id = u.user_id and type = 'expense'), 0),
    prev.expense,
    top.name, top.amount,
    (select count(*)::integer from cur where cur.user_id = u.user_id)
  from users u
  left join prev on prev.user_id = u.user_id
  left join top on top.user_id = u.user_id
$$;
revoke execute on function public.monthly_push_summaries(date, uuid, integer) from public, anon, authenticated;
grant execute on function public.monthly_push_summaries(date, uuid, integer) to service_role;

drop function public.due_push_reminders(date, uuid);
create function public.due_push_reminders(p_today date, p_user uuid default null, p_hour integer default null)
returns table (user_id uuid, kind text, name text, amount numeric, due_date date, days integer)
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_target date;
  c record;
  v_close_month date; v_closes date; v_last_close date; v_due_on date;
  v_balance numeric; v_open numeric; v_future numeric; v_debt numeric; v_due numeric;
begin
  -- Faturas de cartão.
  for c in
    select a.*, coalesce(np.due_days, 2)::integer as lead from public.accounts a
    left join public.notification_prefs np on np.user_id = a.user_id
    where a.kind = 'card' and (p_user is null or a.user_id = p_user) and coalesce(np.due, true)
      and (p_hour is null or coalesce(np.send_hour, 9) = p_hour)
      and exists (select 1 from public.push_subscriptions s where s.user_id = a.user_id)
  loop
    v_target := p_today + c.lead;
    v_close_month := date_trunc('month', p_today)::date;
    if public.month_day(v_close_month, c.closing_day) <= p_today then v_close_month := (v_close_month + interval '1 month')::date; end if;
    v_closes := public.month_day(v_close_month, c.closing_day);
    v_last_close := public.month_day((v_close_month - interval '1 month')::date, c.closing_day);
    -- Vencimento da última fatura fechada.
    v_due_on := public.month_day(case when c.due_day > c.closing_day then (v_close_month - interval '1 month')::date else v_close_month end, c.due_day);
    continue when v_due_on <> v_target;

    select c.opening_balance
      + coalesce((select sum(case when t.type = 'income' then t.amount else -t.amount end) from public.transactions t where t.account_id = c.id), 0)
      + coalesce((select sum(tr.amount) from public.transfers tr where tr.to_account_id = c.id), 0)
      - coalesce((select sum(tr.amount) from public.transfers tr where tr.from_account_id = c.id), 0)
      into v_balance;
    select coalesce(sum(case when t.type = 'expense' then t.amount else -t.amount end) filter (where t.date < v_closes), 0),
           coalesce(sum(case when t.type = 'expense' then t.amount else -t.amount end) filter (where t.date >= v_closes), 0)
      into v_open, v_future
      from public.transactions t where t.account_id = c.id and t.date >= v_last_close;
    v_debt := greatest(0, -v_balance);
    v_due := round(greatest(0, v_debt - greatest(0, v_open) - greatest(0, v_future)), 2);
    if v_due > 0 then
      user_id := c.user_id; kind := 'card'; name := c.name; amount := v_due; due_date := v_due_on; days := c.lead;
      return next;
    end if;
  end loop;

  -- Despesas mensais que não são no cartão (essas já entram na fatura).
  return query
    select r.user_id, 'recurring'::text, r.description, r.amount, p_today + d.lead, d.lead
    from public.recurring_transactions r
    left join public.accounts a on a.id = r.account_id
    left join public.notification_prefs np on np.user_id = r.user_id
    cross join lateral (select coalesce(np.due_days, 2)::integer as lead) d
    where r.type = 'expense' and (p_user is null or r.user_id = p_user) and coalesce(np.due, true)
      and (p_hour is null or coalesce(np.send_hour, 9) = p_hour)
      and coalesce(a.kind, 'account') <> 'card'
      and r.start_month <= date_trunc('month', p_today + d.lead)::date
      and public.month_day(p_today + d.lead, r.day_of_month) = p_today + d.lead
      and exists (select 1 from public.push_subscriptions s where s.user_id = r.user_id);
end $$;
revoke execute on function public.due_push_reminders(date, uuid, integer) from public, anon, authenticated;
grant execute on function public.due_push_reminders(date, uuid, integer) to service_role;

-- Agendamentos (UTC): 9h de Brasília = 12h UTC; 20h = 23h UTC (mesmo dia no Brasil).
select cron.schedule('poupabem-resumo-mensal', '0 12 1 * *', $cron$
  select net.http_post(
    url := 'https://uvbtdwzygyfegjwozhns.supabase.co/functions/v1/monthly-summary',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_cron_secret')),
    body := '{"mode":"cron","hour":9}'::jsonb,
    timeout_milliseconds := 60000
  )
$cron$);
select cron.schedule('poupabem-resumo-mensal-noite', '0 23 1 * *', $cron$
  select net.http_post(
    url := 'https://uvbtdwzygyfegjwozhns.supabase.co/functions/v1/monthly-summary',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_cron_secret')),
    body := '{"mode":"cron","hour":20}'::jsonb,
    timeout_milliseconds := 60000
  )
$cron$);
select cron.schedule('poupabem-contas-a-vencer', '7 12 * * *', $cron$
  select net.http_post(
    url := 'https://uvbtdwzygyfegjwozhns.supabase.co/functions/v1/monthly-summary',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_cron_secret')),
    body := '{"mode":"due","hour":9}'::jsonb,
    timeout_milliseconds := 60000
  )
$cron$);
select cron.schedule('poupabem-contas-a-vencer-noite', '7 23 * * *', $cron$
  select net.http_post(
    url := 'https://uvbtdwzygyfegjwozhns.supabase.co/functions/v1/monthly-summary',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_cron_secret')),
    body := '{"mode":"due","hour":20}'::jsonb,
    timeout_milliseconds := 60000
  )
$cron$);
