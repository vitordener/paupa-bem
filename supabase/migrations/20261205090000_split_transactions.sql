-- Dividir um lançamento em várias categorias: cada parte é um lançamento normal
-- (orçamento, relatórios, fatura e avisos continuam funcionando), ligados pelo mesmo split_group.
alter table public.transactions add column split_group uuid;
alter table public.transactions add constraint transactions_split_not_installment
  check (split_group is null or installment_group is null);
create index transactions_split_group_idx on public.transactions (split_group) where split_group is not null;

-- Salva a compra dividida de uma vez: apaga os lançamentos que ela substitui (o original ou a divisão
-- anterior) e grava as partes. Uma parte só = lançamento comum (desfaz a divisão). Tudo ou nada.
create function public.save_split_transaction(
  p_replace uuid[], p_description text, p_date date, p_type text, p_account uuid, p_receipt text, p_parts jsonb
) returns setof public.transactions
language plpgsql security invoker set search_path = '' as $$
declare
  v_count int := jsonb_array_length(coalesce(p_parts, '[]'::jsonb));
  v_group uuid;
  v_recurring uuid;
  v_found int;
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta para salvar.' using errcode = 'insufficient_privilege';
  end if;
  if v_count < 1 or v_count > 10 then
    raise exception 'Divida em no máximo 10 categorias.' using errcode = 'check_violation';
  end if;
  if (select count(distinct x->>'category_id') from jsonb_array_elements(p_parts) x) <> v_count then
    raise exception 'Cada categoria só pode aparecer uma vez na divisão.' using errcode = 'check_violation';
  end if;

  p_replace := coalesce(p_replace, '{}');
  select count(*), (array_agg(t.recurring_id) filter (where t.recurring_id is not null))[1]
    into v_found, v_recurring
    from public.transactions t where t.id = any(p_replace) and t.installment_group is null;
  if v_found <> cardinality(p_replace) then
    raise exception 'Esse lançamento mudou ou foi excluído. Feche e abra de novo.' using errcode = 'no_data_found';
  end if;
  delete from public.transactions where id = any(p_replace);

  if v_count > 1 then v_group := gen_random_uuid(); end if;
  return query
    insert into public.transactions (description, category_id, date, amount, type, account_id, receipt_path, recurring_id, split_group)
    select p_description, (x->>'category_id')::uuid, p_date, (x->>'amount')::numeric, p_type, p_account, p_receipt, v_recurring, v_group
    from jsonb_array_elements(p_parts) with ordinality as e(x, n) order by n
    returning *;
end $$;
revoke execute on function public.save_split_transaction(uuid[], text, date, text, uuid, text, jsonb) from public, anon;
grant execute on function public.save_split_transaction(uuid[], text, date, text, uuid, text, jsonb) to authenticated;
