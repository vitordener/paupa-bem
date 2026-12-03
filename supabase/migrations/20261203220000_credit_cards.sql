-- Cartão de crédito: um tipo de conta com dia de fechamento e de vencimento da fatura.
-- Compras = despesas lançadas no cartão; pagar a fatura = transferência de uma conta para o cartão.
-- O saldo do cartão é negativo quando há dívida (opening_balance negativo = quanto já devia).
alter table public.accounts
  add column kind text not null default 'account' check (kind in ('account', 'card')),
  add column closing_day smallint check (closing_day between 1 and 31),
  add column due_day smallint check (due_day between 1 and 31),
  add constraint accounts_card_days check (
    (kind = 'card' and closing_day is not null and due_day is not null)
    or (kind = 'account' and closing_day is null and due_day is null)
  );
comment on column public.accounts.kind is 'account = conta/carteira; card = cartão de crédito.';
comment on column public.accounts.closing_day is 'Dia de fechamento da fatura (só cartões).';
comment on column public.accounts.due_day is 'Dia de vencimento da fatura (só cartões).';

-- Uma conta não vira cartão (nem o contrário) depois de criada: os lançamentos mudariam de sentido.
create function public.accounts_lock_kind() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kind <> old.kind then
    raise exception 'Não é possível mudar o tipo da conta.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger accounts_lock_kind before update on public.accounts
  for each row execute function public.accounts_lock_kind();
