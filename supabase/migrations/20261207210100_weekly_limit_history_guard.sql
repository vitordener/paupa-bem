-- Apagar a conta remove o teto em cascata: o gatilho do histórico não deve registrar nada (o usuário já não existe).
create or replace function public.weekly_limit_history_track() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_week date := date_trunc('week', (now() at time zone 'America/Sao_Paulo')::date)::date;
  v_user uuid := coalesce(new.user_id, old.user_id);
  v_amount numeric := case when tg_op = 'DELETE' then null else new.amount end;
begin
  -- Conta sendo apagada (o teto sai em cascata): não há o que registrar.
  if tg_op = 'DELETE' and not exists (select 1 from auth.users u where u.id = v_user) then
    return null;
  end if;
  insert into public.weekly_limit_history (user_id, week, amount, updated_at)
  values (v_user, v_week, v_amount, now())
  on conflict (user_id, week) do update set amount = excluded.amount, updated_at = excluded.updated_at;
  return null;
end $$;
