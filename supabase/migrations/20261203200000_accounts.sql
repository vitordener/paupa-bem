-- Contas e carteiras (Nubank, dinheiro, poupança...). Cada lançamento pode dizer de qual conta saiu/entrou.
create table public.accounts (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name            text not null check (char_length(btrim(name)) between 1 and 40),
  -- Saldo antes dos lançamentos registrados no PoupaBem (pode ser negativo: cheque especial).
  opening_balance numeric(12,2) not null default 0,
  created_at      timestamptz not null default now()
);
comment on table public.accounts is 'Contas e carteiras do usuário.';
create index accounts_user_idx on public.accounts (user_id);
create unique index accounts_user_name_key on public.accounts (user_id, lower(name));

alter table public.accounts enable row level security;
revoke all on public.accounts from anon;
grant select, insert, update, delete on public.accounts to authenticated;
create policy "accounts_select_own" on public.accounts
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "accounts_insert_own" on public.accounts
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "accounts_update_own" on public.accounts
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "accounts_delete_own" on public.accounts
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Conta é opcional: excluir a conta deixa os lançamentos "sem conta".
alter table public.transactions add column account_id uuid references public.accounts(id) on delete set null;
alter table public.recurring_transactions add column account_id uuid references public.accounts(id) on delete set null;
create index transactions_account_idx on public.transactions (account_id);
create index recurring_transactions_account_idx on public.recurring_transactions (account_id);

-- A conta precisa ser do mesmo usuário.
create function public.check_account_owner() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.account_id is not null and not exists (
    select 1 from public.accounts a where a.id = new.account_id and a.user_id = new.user_id
  ) then
    raise exception 'Conta inválida.' using errcode = 'foreign_key_violation';
  end if;
  return new;
end $$;
create trigger transactions_check_account before insert or update of account_id, user_id on public.transactions
  for each row execute function public.check_account_owner();
create trigger recurring_check_account before insert or update of account_id, user_id on public.recurring_transactions
  for each row execute function public.check_account_owner();

-- Lançamentos recorrentes passam a levar a conta da regra.
create or replace function public.generate_recurring_transactions(p_today date) returns integer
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
      insert into public.transactions (user_id, description, category_id, date, amount, type, recurring_id, account_id)
      values (r.user_id, r.description, r.category_id, occ, r.amount, r.type, r.id, r.account_id)
      on conflict (recurring_id, date) where recurring_id is not null do nothing;
      update public.recurring_transactions set last_generated_month = m where id = r.id;
      created := created + 1;
      m := (m + interval '1 month')::date;
    end loop;
  end loop;
  return created;
end $$;
