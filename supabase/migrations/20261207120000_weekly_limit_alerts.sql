-- Aviso do teto da semana: notificação quando o gasto de segunda até hoje chega a 80% e a 100% do teto.
-- Cada aviso vai uma vez só por semana e nível. Segue a opção "Orçamento" das notificações.
create table public.weekly_limit_alerts (
  user_id uuid not null references auth.users(id) on delete cascade,
  week    date not null check (extract(isodow from week) = 1),   -- a segunda-feira da semana
  level   smallint not null check (level in (80, 100)),
  sent_at timestamptz not null default now(),
  primary key (user_id, week, level)
);
comment on table public.weekly_limit_alerts is 'Avisos do teto semanal já enviados (80% e 100%), para não repetir.';
alter table public.weekly_limit_alerts enable row level security;
revoke all on public.weekly_limit_alerts from anon, authenticated;
-- Sem políticas: só o próprio banco (trigger) e o servidor mexem nela.

-- Depois de lançamentos novos ou editados desta semana: vê se o gasto passou de 80% ou 100% do teto
-- e pede à função de notificações para avisar (chamada assíncrona: nunca atrasa nem quebra o lançamento).
create function public.weekly_limit_alerts_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_week date := date_trunc('week', v_today)::date;
  v_alerts jsonb;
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

  if v_alerts is not null then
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

create trigger weekly_limit_alerts_after_insert after insert on public.transactions
  referencing new table as new_rows for each statement execute function public.weekly_limit_alerts_check();
create trigger weekly_limit_alerts_after_update after update on public.transactions
  referencing new table as new_rows for each statement execute function public.weekly_limit_alerts_check();
