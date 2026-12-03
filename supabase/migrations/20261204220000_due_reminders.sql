-- Aviso de conta a vencer: 2 dias antes, notificação da fatura do cartão e das despesas mensais (recorrentes).

-- Dia `p_day` do mês de `p_month` (dia 31 em fevereiro vira o último dia).
create function public.month_day(p_month date, p_day integer) returns date
language sql immutable set search_path = '' as $$
  select (date_trunc('month', p_month)::date + (least(p_day,
    extract(day from (date_trunc('month', p_month) + interval '1 month - 1 day'))::integer) - 1))
$$;

-- O que vence em `p_today + 2` para quem tem notificações (mesma conta da fatura que o app mostra).
create function public.due_push_reminders(p_today date, p_user uuid default null)
returns table (user_id uuid, kind text, name text, amount numeric, due_date date)
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_target date := p_today + 2;
  c record;
  v_close_month date; v_closes date; v_last_close date; v_due_on date;
  v_balance numeric; v_open numeric; v_future numeric; v_debt numeric; v_due numeric;
begin
  -- Faturas de cartão.
  for c in
    select a.* from public.accounts a
    where a.kind = 'card' and (p_user is null or a.user_id = p_user)
      and exists (select 1 from public.push_subscriptions s where s.user_id = a.user_id)
  loop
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
      user_id := c.user_id; kind := 'card'; name := c.name; amount := v_due; due_date := v_due_on;
      return next;
    end if;
  end loop;

  -- Despesas mensais que não são no cartão (essas já entram na fatura).
  return query
    select r.user_id, 'recurring'::text, r.description, r.amount, v_target
    from public.recurring_transactions r
    left join public.accounts a on a.id = r.account_id
    where r.type = 'expense' and (p_user is null or r.user_id = p_user)
      and coalesce(a.kind, 'account') <> 'card'
      and r.start_month <= date_trunc('month', v_target)::date
      and public.month_day(v_target, r.day_of_month) = v_target
      and exists (select 1 from public.push_subscriptions s where s.user_id = r.user_id);
end $$;
revoke execute on function public.due_push_reminders(date, uuid) from public, anon, authenticated;
grant execute on function public.due_push_reminders(date, uuid) to service_role;

-- Todo dia às 12:07 UTC (9h07 em Brasília).
select cron.schedule('poupabem-contas-a-vencer', '7 12 * * *', $cron$
  select net.http_post(
    url := 'https://uvbtdwzygyfegjwozhns.supabase.co/functions/v1/monthly-summary',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_cron_secret')),
    body := '{"mode":"due"}'::jsonb,
    timeout_milliseconds := 60000
  )
$cron$);
