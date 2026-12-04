-- Histórico do teto: o teto que valeu em cada semana, para que mudar o valor não reescreva as semanas passadas.
-- Uma linha por semana em que o teto foi definido, mudado ou removido (amount null = sem teto a partir daquela semana).
-- O teto de uma semana é o da linha mais recente com week <= aquela semana; antes da primeira linha, não havia teto.
create table public.weekly_limit_history (
  user_id    uuid not null references auth.users(id) on delete cascade,
  week       date not null check (extract(isodow from week) = 1),   -- a segunda-feira da semana
  amount     numeric(12,2) check (amount is null or (amount > 0 and amount < 1000000000)),
  updated_at timestamptz not null default now(),
  primary key (user_id, week)
);
comment on table public.weekly_limit_history is 'Teto semanal vigente a partir de cada semana (null = sem teto). Escrita só pelo gatilho de weekly_limits.';
alter table public.weekly_limit_history enable row level security;
revoke all on public.weekly_limit_history from anon, authenticated;
grant select on public.weekly_limit_history to authenticated;
create policy "weekly_limit_history_select_own" on public.weekly_limit_history
  for select to authenticated using ((select auth.uid()) = user_id);

-- Cada mudança no teto vale para a semana atual (horário de Brasília); a última mudança da semana é a que fica.
create function public.weekly_limit_history_track() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_week date := date_trunc('week', (now() at time zone 'America/Sao_Paulo')::date)::date;
  v_user uuid := coalesce(new.user_id, old.user_id);
  v_amount numeric := case when tg_op = 'DELETE' then null else new.amount end;
begin
  insert into public.weekly_limit_history (user_id, week, amount, updated_at)
  values (v_user, v_week, v_amount, now())
  on conflict (user_id, week) do update set amount = excluded.amount, updated_at = excluded.updated_at;
  return null;
end $$;
revoke execute on function public.weekly_limit_history_track() from public, anon, authenticated;

create trigger weekly_limit_history_after_change after insert or update of amount or delete on public.weekly_limits
  for each row execute function public.weekly_limit_history_track();

-- Quem já tem teto: começa a valer na semana em que foi salvo.
insert into public.weekly_limit_history (user_id, week, amount, updated_at)
select w.user_id, date_trunc('week', (w.updated_at at time zone 'America/Sao_Paulo')::date)::date, w.amount, w.updated_at
from public.weekly_limits w
on conflict do nothing;
