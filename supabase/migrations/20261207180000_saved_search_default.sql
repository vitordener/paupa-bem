-- Atalho padrão: a lista já abre com essa busca. No máximo um por pessoa.
alter table public.saved_searches add column is_default boolean not null default false;
create unique index saved_searches_one_default on public.saved_searches (user_id) where is_default;
grant update (is_default) on public.saved_searches to authenticated;

-- Marca um atalho como padrão (e desmarca o anterior) de uma vez. p_id null: nenhum padrão.
create function public.set_default_search(p_id uuid) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Entre na sua conta para escolher o atalho padrão.' using errcode = 'insufficient_privilege';
  end if;
  update public.saved_searches s set is_default = false
  where s.user_id = auth.uid() and s.is_default and s.id is distinct from p_id;
  if p_id is not null then
    update public.saved_searches s set is_default = true where s.id = p_id and s.user_id = auth.uid();
    if not found then
      raise exception 'Essa busca salva não existe mais. Recarregue a página.' using errcode = 'no_data_found';
    end if;
  end if;
end $$;
revoke execute on function public.set_default_search(uuid) from public, anon;
grant execute on function public.set_default_search(uuid) to authenticated;
