-- Aviso de orçamento: notificação quando os gastos de uma categoria chegam a 80% e a 100% do limite do mês.
-- Cada aviso vai uma vez só por categoria, mês e nível.
create table public.budget_alerts (
  user_id     uuid not null references auth.users(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  month       date not null check (extract(day from month) = 1),
  level       smallint not null check (level in (80, 100)),
  sent_at     timestamptz not null default now(),
  primary key (user_id, category_id, month, level)
);
comment on table public.budget_alerts is 'Avisos de orçamento já enviados (80% e 100% do limite), para não repetir.';
create index budget_alerts_category_idx on public.budget_alerts (category_id);
alter table public.budget_alerts enable row level security;
revoke all on public.budget_alerts from anon, authenticated;
-- Sem políticas: só o próprio banco (trigger) e o servidor mexem nela.

-- Depois de lançamentos novos ou editados: vê se alguma categoria com limite passou de 80% ou 100% no mês atual
-- e pede à função de notificações para avisar (chamada assíncrona: nunca atrasa nem quebra o lançamento).
create function public.budget_alerts_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date;
  v_alerts jsonb;
begin
  with touched as (
    select distinct n.user_id, n.category_id from new_rows n
    where n.type = 'expense' and n.date >= v_month and n.date < (v_month + interval '1 month')::date
      and exists (select 1 from public.push_subscriptions s where s.user_id = n.user_id)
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
revoke execute on function public.budget_alerts_check() from public, anon, authenticated;

create trigger budget_alerts_after_insert after insert on public.transactions
  referencing new table as new_rows for each statement execute function public.budget_alerts_check();
create trigger budget_alerts_after_update after update on public.transactions
  referencing new table as new_rows for each statement execute function public.budget_alerts_check();
