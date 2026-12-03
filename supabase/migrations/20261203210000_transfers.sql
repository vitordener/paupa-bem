-- Transferências entre contas: dinheiro que muda de lugar, sem ser receita nem despesa.
create table public.transfers (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- Se uma conta for excluída, a transferência fica e só aquele lado some (como os lançamentos "sem conta").
  from_account_id uuid references public.accounts(id) on delete set null,
  to_account_id   uuid references public.accounts(id) on delete set null,
  amount          numeric(12,2) not null check (amount > 0),
  date            date not null,
  note            text check (note is null or char_length(note) <= 120),
  created_at      timestamptz not null default now(),
  check (from_account_id is null or to_account_id is null or from_account_id <> to_account_id)
);
comment on table public.transfers is 'Transferências entre contas do usuário.';
create index transfers_user_idx on public.transfers (user_id);
create index transfers_from_idx on public.transfers (from_account_id);
create index transfers_to_idx on public.transfers (to_account_id);

alter table public.transfers enable row level security;
revoke all on public.transfers from anon;
grant select, insert, update, delete on public.transfers to authenticated;
create policy "transfers_select_own" on public.transfers
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "transfers_insert_own" on public.transfers
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "transfers_update_own" on public.transfers
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "transfers_delete_own" on public.transfers
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Contas informadas precisam ser do usuário. Ao criar, as duas são obrigatórias
-- (depois podem virar null quando uma conta é excluída).
create function public.transfers_check_accounts() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' and (new.from_account_id is null or new.to_account_id is null) then
    raise exception 'Escolha as duas contas.' using errcode = 'not_null_violation';
  end if;
  if (new.from_account_id is not null and not exists (
        select 1 from public.accounts a where a.id = new.from_account_id and a.user_id = new.user_id))
     or (new.to_account_id is not null and not exists (
        select 1 from public.accounts a where a.id = new.to_account_id and a.user_id = new.user_id)) then
    raise exception 'Conta inválida.' using errcode = 'foreign_key_violation';
  end if;
  return new;
end $$;
create trigger transfers_check_accounts before insert or update on public.transfers
  for each row execute function public.transfers_check_accounts();
