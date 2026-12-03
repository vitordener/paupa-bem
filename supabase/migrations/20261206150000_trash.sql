-- Lixeira: lançamentos excluídos ficam 30 dias guardados e podem ser recuperados.
-- Cada exclusão (um lançamento, todas as parcelas ou uma compra dividida) é um "lote" que volta junto.
create table public.deleted_transactions (
  id         uuid primary key,              -- o mesmo id do lançamento
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  batch      uuid not null,
  data       jsonb not null,                -- a linha inteira, como estava
  deleted_at timestamptz not null default now()
);
create index deleted_transactions_user_idx on public.deleted_transactions (user_id, deleted_at desc);
create index deleted_transactions_batch_idx on public.deleted_transactions (batch);
alter table public.deleted_transactions enable row level security;
revoke all on public.deleted_transactions from anon;
grant select, insert, delete on public.deleted_transactions to authenticated;
revoke update, truncate, references, trigger on public.deleted_transactions from authenticated;
create policy "deleted_transactions_select_own" on public.deleted_transactions
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "deleted_transactions_insert_own" on public.deleted_transactions
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "deleted_transactions_delete_own" on public.deleted_transactions
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Exclui os lançamentos e guarda na lixeira, tudo ou nada. Devolve o lote.
create function public.trash_transactions(p_ids uuid[]) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_batch uuid := gen_random_uuid();
  v_count int;
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta para excluir.' using errcode = 'insufficient_privilege';
  end if;
  with gone as (delete from public.transactions t where t.id = any(coalesce(p_ids, '{}')) returning t.*)
  insert into public.deleted_transactions (id, user_id, batch, data)
    select g.id, g.user_id, v_batch, to_jsonb(g) from gone g;
  get diagnostics v_count = row_count;
  if v_count = 0 or v_count <> cardinality(p_ids) then
    raise exception 'Esse lançamento mudou ou já foi excluído. Recarregue a página.' using errcode = 'no_data_found';
  end if;
  return v_batch;
end $$;
revoke execute on function public.trash_transactions(uuid[]) from public, anon;
grant execute on function public.trash_transactions(uuid[]) to authenticated;

-- Recupera um lote. Conta ou despesa mensal que não existe mais fica em branco (como quando se exclui uma conta);
-- categoria que não existe mais impede a recuperação (o app avisa).
create function public.restore_transactions(p_batch uuid) returns setof public.transactions
language plpgsql security invoker set search_path = '' as $$
begin
  return query
    with back as (delete from public.deleted_transactions d where d.batch = p_batch returning d.data)
    insert into public.transactions (id, user_id, description, date, amount, type, created_at, category_id,
        recurring_id, account_id, installment_group, installment_number, installment_total, receipt_path, split_group)
      select r.id, r.user_id, r.description, r.date, r.amount, r.type, r.created_at, r.category_id,
        case when exists (select 1 from public.recurring_transactions x where x.id = r.recurring_id) then r.recurring_id end,
        case when exists (select 1 from public.accounts x where x.id = r.account_id) then r.account_id end,
        r.installment_group, r.installment_number, r.installment_total, r.receipt_path, r.split_group
      from back b, jsonb_populate_record(null::public.transactions, b.data) r
    returning *;
  if not found then
    raise exception 'Isso não está mais na lixeira.' using errcode = 'no_data_found';
  end if;
end $$;
revoke execute on function public.restore_transactions(uuid) from public, anon;
grant execute on function public.restore_transactions(uuid) to authenticated;

-- Limpeza diária: apaga o que passou de 30 dias e devolve as fotos que ficaram sem uso (a função de envio apaga do Storage).
create function public.purge_deleted_transactions() returns table (receipt_path text)
language sql volatile security invoker set search_path = '' as $$
  with gone as (
    delete from public.deleted_transactions d where d.deleted_at < now() - interval '30 days'
    returning d.data->>'receipt_path' as path
  )
  select distinct g.path from gone g
  where g.path is not null
    and not exists (select 1 from public.transactions t where t.receipt_path = g.path)
    and not exists (select 1 from public.deleted_transactions d where d.data->>'receipt_path' = g.path
                      and d.deleted_at >= now() - interval '30 days')
$$;
revoke execute on function public.purge_deleted_transactions() from public, anon, authenticated;
grant execute on function public.purge_deleted_transactions() to service_role;

select cron.schedule('poupabem-limpar-lixeira', '41 6 * * *', $cron$
  select net.http_post(
    url := 'https://uvbtdwzygyfegjwozhns.supabase.co/functions/v1/monthly-summary',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'poupabem_cron_secret')),
    body := '{"mode":"purge"}'::jsonb,
    timeout_milliseconds := 60000
  )
$cron$);
