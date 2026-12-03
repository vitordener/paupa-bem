-- Compras parceladas: cada parcela é um lançamento no seu mês, ligadas pelo mesmo grupo.
alter table public.transactions
  add column installment_group uuid,
  add column installment_number smallint,
  add column installment_total smallint,
  add constraint transactions_installment_check check (
    (installment_group is null and installment_number is null and installment_total is null)
    or (installment_group is not null and installment_total between 2 and 48
        and installment_number between 1 and installment_total)
  );
create unique index transactions_installment_key on public.transactions (installment_group, installment_number)
  where installment_group is not null;
comment on column public.transactions.installment_group is 'Parcelas da mesma compra têm o mesmo grupo.';
