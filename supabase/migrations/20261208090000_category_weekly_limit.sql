-- Teto da semana por categoria: limite de segunda a domingo só para uma categoria de despesa (ex.: Delivery).
-- Independente do teto geral da semana e do limite mensal da categoria.
alter table public.categories
  add column weekly_limit numeric(12,2),
  add constraint categories_weekly_limit_positive check (weekly_limit is null or (weekly_limit > 0 and weekly_limit < 1000000000)),
  add constraint categories_weekly_limit_expense_only check (weekly_limit is null or kind = 'expense');
comment on column public.categories.weekly_limit is 'Teto de gastos por semana (segunda a domingo), só para despesas. Nulo = sem teto.';

-- Avisos do teto por categoria já enviados (80% e 100%), um por categoria, semana e nível.
create table public.weekly_category_limit_alerts (
  user_id     uuid not null references auth.users(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  week        date not null check (extract(isodow from week) = 1),   -- a segunda-feira da semana
  level       smallint not null check (level in (80, 100)),
  sent_at     timestamptz not null default now(),
  primary key (category_id, week, level)
);
create index weekly_category_limit_alerts_user_idx on public.weekly_category_limit_alerts (user_id);
comment on table public.weekly_category_limit_alerts is 'Avisos do teto semanal por categoria já enviados (80% e 100%), para não repetir.';
alter table public.weekly_category_limit_alerts enable row level security;
revoke all on public.weekly_category_limit_alerts from anon, authenticated;
-- Sem políticas: só o próprio banco (gatilho) mexe nela.

-- O gatilho de avisos passa a olhar também o teto de cada categoria lançada nesta semana.
-- Os avisos (geral e por categoria) vão juntos numa chamada só; os de categoria levam category_id e category.
create or replace function public.weekly_limit_alerts_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_week date := date_trunc('week', v_today)::date;
  v_alerts jsonb;
  v_cat_alerts jsonb;
begin
  with touched as (
    select distinct n.user_id from new_rows n
    where n.type = 'expense' and n.date between v_week and v_today
      and exists (select 1 from public.push_subscriptions s where s.user_id = n.user_id)
      and not exists (select 1 from public.notification_prefs np where np.user_id = n.user_id and not np.budget)
  ),
  usage as (
    select t.user_id, w.amount as lim,
      (select coalesce(sum(x.amount), 0) from public.transactions x
        where x.user_id = t.user_id and x.type = 'expense' and x.date between v_week and v_today) as spent
    from touched t join public.weekly_limits w on w.user_id = t.user_id
  ),
  reached as (
    select u.*, l.level from usage u
    cross join lateral (values (80::smallint), (100::smallint)) as l(level)
    where u.spent >= u.lim * l.level / 100
  ),
  fresh as (
    insert into public.weekly_limit_alerts (user_id, week, level)
    select r.user_id, v_week, r.level from reached r
    on conflict do nothing
    returning user_id, level
  ),
  top as (
    -- Se passou direto de 100%, avisa só o 100%.
    select distinct on (f.user_id) f.user_id, f.level from fresh f order by f.user_id, f.level desc
  )
  select jsonb_agg(jsonb_build_object('user_id', t.user_id, 'spent', u.spent, 'limit', u.lim, 'level', t.level,
    'week', to_char(v_week, 'YYYY-MM-DD'), 'today', to_char(v_today, 'YYYY-MM-DD')))
  into v_alerts
  from top t join usage u on u.user_id = t.user_id;

  with touched as (
    select distinct n.user_id, n.category_id from new_rows n
    where n.type = 'expense' and n.date between v_week and v_today
      and exists (select 1 from public.push_subscriptions s where s.user_id = n.user_id)
      and not exists (select 1 from public.notification_prefs np where np.user_id = n.user_id and not np.budget)
  ),
  usage as (
    select t.user_id, c.id as category_id, c.name, c.weekly_limit as lim,
      (select coalesce(sum(x.amount), 0) from public.transactions x
        where x.user_id = t.user_id and x.category_id = c.id and x.type = 'expense' and x.date between v_week and v_today) as spent
    from touched t join public.categories c on c.id = t.category_id and c.user_id = t.user_id
    where c.weekly_limit is not null
  ),
  reached as (
    select u.*, l.level from usage u
    cross join lateral (values (80::smallint), (100::smallint)) as l(level)
    where u.spent >= u.lim * l.level / 100
  ),
  fresh as (
    insert into public.weekly_category_limit_alerts (user_id, category_id, week, level)
    select r.user_id, r.category_id, v_week, r.level from reached r
    on conflict do nothing
    returning category_id, level
  ),
  top as (
    select distinct on (f.category_id) f.category_id, f.level from fresh f order by f.category_id, f.level desc
  )
  select jsonb_agg(jsonb_build_object('user_id', u.user_id, 'category_id', u.category_id, 'category', u.name,
    'spent', u.spent, 'limit', u.lim, 'level', t.level,
    'week', to_char(v_week, 'YYYY-MM-DD'), 'today', to_char(v_today, 'YYYY-MM-DD')))
  into v_cat_alerts
  from top t join usage u on u.category_id = t.category_id;

  v_alerts := coalesce(v_alerts, '[]'::jsonb) || coalesce(v_cat_alerts, '[]'::jsonb);
  if jsonb_array_length(v_alerts) > 0 then
    perform net.http_post(
      url := 'https://uvbtdwzygyfegjwozhns.supabase.co/functions/v1/monthly-summary',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_cron_secret')),
      body := jsonb_build_object('mode', 'weekly-limit', 'alerts', v_alerts),
      timeout_milliseconds := 30000
    );
  end if;
  return null;
exception when others then
  -- Aviso é extra: qualquer problema aqui não pode impedir o lançamento.
  raise warning 'weekly_limit_alerts_check: %', sqlerrm;
  return null;
end $$;
revoke execute on function public.weekly_limit_alerts_check() from public, anon, authenticated;
