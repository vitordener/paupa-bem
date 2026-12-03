-- Lançamentos recorrentes: uma regra mensal que gera lançamentos automaticamente.
create table public.recurring_transactions (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null default auth.uid() references auth.users(id) on delete cascade,
  description          text not null check (char_length(btrim(description)) between 1 and 120),
  category_id          uuid not null references public.categories(id) on delete restrict,
  amount               numeric(12,2) not null check (amount > 0),
  type                 text not null check (type in ('income', 'expense')),
  day_of_month         smallint not null check (day_of_month between 1 and 31),
  -- Primeiro mês da regra (sempre dia 1). Os meses já gerados ficam em last_generated_month,
  -- assim um lançamento excluído pelo usuário não é recriado.
  start_month          date not null check (extract(day from start_month) = 1),
  last_generated_month date check (last_generated_month is null or extract(day from last_generated_month) = 1),
  created_at           timestamptz not null default now()
);
comment on table public.recurring_transactions is 'Regras de lançamentos mensais (aluguel, salário, assinaturas).';
create index recurring_transactions_user_idx on public.recurring_transactions (user_id);
create index recurring_transactions_category_idx on public.recurring_transactions (category_id);

alter table public.recurring_transactions enable row level security;
revoke all on public.recurring_transactions from anon;
grant select, insert, update, delete on public.recurring_transactions to authenticated;
create policy "recurring_select_own" on public.recurring_transactions
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "recurring_insert_own" on public.recurring_transactions
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "recurring_update_own" on public.recurring_transactions
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "recurring_delete_own" on public.recurring_transactions
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Mesma validação de categoria dos lançamentos (dono e tipo).
create function public.recurring_check_category() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_cat public.categories%rowtype;
begin
  select * into v_cat from public.categories c where c.id = new.category_id;
  if not found or v_cat.user_id <> new.user_id then
    raise exception 'Categoria inválida.' using errcode = 'foreign_key_violation';
  end if;
  if v_cat.kind <> new.type then
    raise exception 'A categoria não corresponde ao tipo do lançamento.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger recurring_check_category before insert or update on public.recurring_transactions
  for each row execute function public.recurring_check_category();

-- Lançamentos gerados guardam a regra de origem (se a regra for excluída, o lançamento fica).
alter table public.transactions add column recurring_id uuid references public.recurring_transactions(id) on delete set null;
create unique index transactions_recurring_date_key on public.transactions (recurring_id, date) where recurring_id is not null;

-- Gera os lançamentos que já venceram até p_today (data local do usuário).
-- Roda com as permissões de quem chama (RLS vale). Idempotente.
create function public.generate_recurring_transactions(p_today date) returns integer
language plpgsql security invoker set search_path = '' as $$
declare
  r       record;
  m       date;
  occ     date;
  created integer := 0;
  -- Não aceita datas muito à frente do relógio do servidor (fuso horário: no máximo 1 dia).
  v_today date := least(p_today, current_date + 1);
begin
  for r in
    select * from public.recurring_transactions where user_id = (select auth.uid()) for update
  loop
    m := coalesce((r.last_generated_month + interval '1 month')::date, r.start_month);
    loop
      -- Dia da ocorrência no mês m; meses mais curtos usam o último dia (ex.: dia 31 → 30/04).
      occ := least(m + (r.day_of_month - 1), (m + interval '1 month' - interval '1 day')::date);
      exit when occ > v_today;
      insert into public.transactions (user_id, description, category_id, date, amount, type, recurring_id)
      values (r.user_id, r.description, r.category_id, occ, r.amount, r.type, r.id)
      on conflict (recurring_id, date) where recurring_id is not null do nothing;
      update public.recurring_transactions set last_generated_month = m where id = r.id;
      created := created + 1;
      m := (m + interval '1 month')::date;
    end loop;
  end loop;
  return created;
end $$;
revoke all on function public.generate_recurring_transactions(date) from public, anon;
grant execute on function public.generate_recurring_transactions(date) to authenticated;

-- Excluir categoria: também move as regras recorrentes.
create or replace function public.delete_category(p_id uuid, p_move_to uuid default null) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if p_move_to is not null then
    if p_move_to = p_id then
      raise exception 'Escolha outra categoria para receber os lançamentos.' using errcode = 'check_violation';
    end if;
    update public.transactions set category_id = p_move_to where category_id = p_id;
    update public.recurring_transactions set category_id = p_move_to where category_id = p_id;
  end if;
  delete from public.categories where id = p_id;
  if not found then
    raise exception 'Categoria não encontrada.' using errcode = 'no_data_found';
  end if;
end $$;
