-- Tabela de lançamentos. Cada linha pertence a um usuário (auth.users) e só ele a acessa (RLS).
create table public.transactions (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  description text not null check (char_length(btrim(description)) between 1 and 120),
  category    text not null default 'Outros' check (char_length(category) between 1 and 40),
  date        date not null,
  amount      numeric(12,2) not null check (amount > 0),
  type        text not null check (type in ('income', 'expense')),
  created_at  timestamptz not null default now()
);

comment on table public.transactions is 'Lançamentos financeiros (receitas e despesas) de cada usuário.';

create index transactions_user_date_idx on public.transactions (user_id, date desc, created_at desc);

alter table public.transactions enable row level security;

-- Visitantes sem login não acessam nada; usuários logados só acessam as próprias linhas.
revoke all on public.transactions from anon;
grant select, insert, update, delete on public.transactions to authenticated;

create policy "transactions_select_own" on public.transactions
  for select to authenticated using ((select auth.uid()) = user_id);

create policy "transactions_insert_own" on public.transactions
  for insert to authenticated with check ((select auth.uid()) = user_id);

create policy "transactions_update_own" on public.transactions
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy "transactions_delete_own" on public.transactions
  for delete to authenticated using ((select auth.uid()) = user_id);
