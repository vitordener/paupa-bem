-- Preferências de notificação (por conta): quais avisos receber e com quantos dias de antecedência.
create table public.notification_prefs (
  user_id         uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  monthly_summary boolean not null default true,
  budget          boolean not null default true,
  due             boolean not null default true,
  due_days        smallint not null default 2 check (due_days between 1 and 3),
  updated_at      timestamptz not null default now()
);
comment on table public.notification_prefs is 'Quais notificações a pessoa quer (sem linha = tudo ligado, 2 dias antes).';
alter table public.notification_prefs enable row level security;
revoke all on public.notification_prefs from anon;
grant select, insert, update on public.notification_prefs to authenticated;
revoke delete, truncate, references, trigger on public.notification_prefs from authenticated;
create policy "notification_prefs_select_own" on public.notification_prefs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "notification_prefs_insert_own" on public.notification_prefs
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "notification_prefs_update_own" on public.notification_prefs
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Resumo do mês: respeita a preferência.
create or replace function public.monthly_push_summaries(p_month date, p_user uuid default null)
returns table (user_id uuid, income numeric, expense numeric, prev_expense numeric, top_category text, top_amount numeric, tx_count integer)
language sql stable security invoker set search_path = '' as $$
  with users as (
    select distinct s.user_id from public.push_subscriptions s
    left join public.notification_prefs np on np.user_id = s.user_id
    -- No envio agendado, só quem quer o resumo; o teste (p_user) sempre manda.
    where (p_user is null and coalesce(np.monthly_summary, true)) or s.user_id = p_user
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

-- Aviso de orçamento: respeita a preferência.
create or replace function public.budget_alerts_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date;
  v_alerts jsonb;
begin
  with touched as (
    select distinct n.user_id, n.category_id from new_rows n
    where n.type = 'expense' and n.date >= v_month and n.date < (v_month + interval '1 month')::date
      and exists (select 1 from public.push_subscriptions s where s.user_id = n.user_id)
      and not exists (select 1 from public.notification_prefs np where np.user_id = n.user_id and not np.budget)
  ),
  usage as (
    select t.user_id, t.category_id, c.name, c.monthly_limit as lim,
      (select coalesce(sum(x.amount), 0) from public.transactions x
        where x.user_id = t.user_id and x.category_id = t.category_id and x.type = 'expense'
          and x.date >= v_month and x.date < (v_month + interval '1 month')::date) as spent
    from touched t join public.categories c on c.id = t.category_id
    where c.monthly_limit is not null and c.monthly_limit > 0
  ),
  reached as (
    select u.*, l.level from usage u
    cross join lateral (values (80::smallint), (100::smallint)) as l(level)
    where u.spent >= u.lim * l.level / 100
  ),
  fresh as (
    insert into public.budget_alerts (user_id, category_id, month, level)
    select r.user_id, r.category_id, v_month, r.level from reached r
    on conflict do nothing
    returning user_id, category_id, level
  ),
  top as (
    -- Se passou direto de 100%, avisa só o 100%.
    select distinct on (f.user_id, f.category_id) f.user_id, f.category_id, f.level
    from fresh f order by f.user_id, f.category_id, f.level desc
  )
  select jsonb_agg(jsonb_build_object('user_id', t.user_id, 'category', u.name, 'spent', u.spent, 'limit', u.lim,
    'level', t.level, 'month', to_char(v_month, 'YYYY-MM')))
  into v_alerts
  from top t join usage u on u.user_id = t.user_id and u.category_id = t.category_id;

  if v_alerts is not null then
    perform net.http_post(
      url := 'https://uvbtdwzygyfegjwozhns.supabase.co/functions/v1/monthly-summary',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_cron_secret')),
      body := jsonb_build_object('mode', 'budget', 'alerts', v_alerts),
      timeout_milliseconds := 30000
    );
  end if;
  return null;
exception when others then
  -- Aviso é extra: qualquer problema aqui não pode impedir o lançamento.
  raise warning 'budget_alerts_check: %', sqlerrm;
  return null;
end $$;

-- Contas a vencer: respeita a preferência e a antecedência (1 a 3 dias); devolve também os dias.
drop function public.due_push_reminders(date, uuid);
create function public.due_push_reminders(p_today date, p_user uuid default null)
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
      and coalesce(a.kind, 'account') <> 'card'
      and r.start_month <= date_trunc('month', p_today + d.lead)::date
      and public.month_day(p_today + d.lead, r.day_of_month) = p_today + d.lead
      and exists (select 1 from public.push_subscriptions s where s.user_id = r.user_id);
end $$;
revoke execute on function public.due_push_reminders(date, uuid) from public, anon, authenticated;
grant execute on function public.due_push_reminders(date, uuid) to service_role;
