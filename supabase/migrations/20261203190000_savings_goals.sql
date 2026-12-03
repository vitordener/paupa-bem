-- Metas de economia: quanto a pessoa quer juntar, até quando, e o que já guardou.
create table public.goals (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name           text not null check (char_length(btrim(name)) between 1 and 60),
  target_amount  numeric(12,2) not null check (target_amount > 0),
  -- Mês limite (sempre dia 1) ou null = sem prazo.
  deadline_month date check (deadline_month is null or extract(day from deadline_month) = 1),
  created_at     timestamptz not null default now()
);
comment on table public.goals is 'Metas de economia (viagem, reserva de emergência...).';
create index goals_user_idx on public.goals (user_id);

-- Movimentos de uma meta: valor positivo = guardou, negativo = retirou.
create table public.goal_entries (
  id         uuid primary key default gen_random_uuid(),
  goal_id    uuid not null references public.goals(id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  amount     numeric(12,2) not null check (amount <> 0),
  date       date not null,
  created_at timestamptz not null default now()
);
comment on table public.goal_entries is 'Depósitos (+) e retiradas (-) das metas.';
create index goal_entries_goal_idx on public.goal_entries (goal_id);
create index goal_entries_user_idx on public.goal_entries (user_id);

alter table public.goals enable row level security;
alter table public.goal_entries enable row level security;
revoke all on public.goals, public.goal_entries from anon;
grant select, insert, update, delete on public.goals to authenticated;
-- Movimentos não são editados: exclui e lança de novo.
grant select, insert, delete on public.goal_entries to authenticated;

create policy "goals_select_own" on public.goals
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "goals_insert_own" on public.goals
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "goals_update_own" on public.goals
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "goals_delete_own" on public.goals
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy "goal_entries_select_own" on public.goal_entries
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "goal_entries_insert_own" on public.goal_entries
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "goal_entries_delete_own" on public.goal_entries
  for delete to authenticated using ((select auth.uid()) = user_id);

-- A meta precisa ser do mesmo usuário, e o total guardado nunca fica negativo.
create function public.goal_entries_check() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_goal_id uuid := coalesce(new.goal_id, old.goal_id);
  v_owner   uuid;
  v_total   numeric;
begin
  -- Trava a meta para que movimentos simultâneos não passem da conta.
  select g.user_id into v_owner from public.goals g where g.id = v_goal_id for update;
  if not found then
    -- Na inserção, meta de outro usuário (invisível pela RLS) ou inexistente.
    if tg_op = 'INSERT' then
      raise exception 'Meta inválida.' using errcode = 'foreign_key_violation';
    end if;
    return null; -- meta sendo excluída (cascade)
  end if;
  if tg_op = 'INSERT' and v_owner <> new.user_id then
    raise exception 'Meta inválida.' using errcode = 'foreign_key_violation';
  end if;
  select coalesce(sum(e.amount), 0) into v_total from public.goal_entries e where e.goal_id = v_goal_id;
  if v_total < 0 then
    raise exception 'Não dá para retirar mais do que está guardado na meta.' using errcode = 'check_violation';
  end if;
  return null;
end $$;
create trigger goal_entries_check after insert or delete on public.goal_entries
  for each row execute function public.goal_entries_check();
