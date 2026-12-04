-- Reordenar atalhos: posição de cada busca salva. Sem posição (atalho novo) vai para o fim, na ordem em que foi criado.
alter table public.saved_searches add column position integer check (position is null or position >= 1);
update public.saved_searches s set position = o.n
from (select id, row_number() over (partition by user_id order by created_at, id) as n from public.saved_searches) o
where o.id = s.id;
grant update (position) on public.saved_searches to authenticated;

-- Grava a nova ordem de uma vez. p_ids: todos os atalhos da pessoa, na ordem desejada.
create function public.reorder_saved_searches(p_ids uuid[]) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  v_total int;
  v_count int;
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta para reordenar.' using errcode = 'insufficient_privilege';
  end if;
  select count(*) into v_total from public.saved_searches s where s.user_id = auth.uid();
  if v_total <> cardinality(coalesce(p_ids, '{}')) or cardinality(p_ids) <> (select count(distinct x) from unnest(p_ids) x) then
    raise exception 'Seus atalhos mudaram. Recarregue a página.' using errcode = 'no_data_found';
  end if;
  update public.saved_searches s set position = o.n
  from unnest(p_ids) with ordinality as o(id, n)
  where s.id = o.id and s.user_id = auth.uid();
  get diagnostics v_count = row_count;
  if v_count <> v_total then
    raise exception 'Seus atalhos mudaram. Recarregue a página.' using errcode = 'no_data_found';
  end if;
end $$;
revoke execute on function public.reorder_saved_searches(uuid[]) from public, anon;
grant execute on function public.reorder_saved_searches(uuid[]) to authenticated;
