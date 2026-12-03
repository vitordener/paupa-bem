-- Buscas salvas: atalhos acima da lista de movimentações (ex.: "saídas > 500"), por conta.
create table public.saved_searches (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  query      text not null check (query = btrim(query) and char_length(query) between 1 and 80),
  created_at timestamptz not null default now(),
  unique (user_id, query)
);
alter table public.saved_searches enable row level security;
revoke all on public.saved_searches from anon;
grant select, insert, delete on public.saved_searches to authenticated;
revoke update, truncate, references, trigger on public.saved_searches from authenticated;
create policy "saved_searches_select_own" on public.saved_searches
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "saved_searches_insert_own" on public.saved_searches
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "saved_searches_delete_own" on public.saved_searches
  for delete to authenticated using ((select auth.uid()) = user_id);

-- No máximo 12 por pessoa (a lista de atalhos precisa caber na tela).
create function public.saved_searches_limit() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if (select count(*) from public.saved_searches where user_id = new.user_id) >= 12 then
    raise exception 'Você já tem 12 buscas salvas. Apague uma para salvar outra.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger saved_searches_limit before insert on public.saved_searches
  for each row execute function public.saved_searches_limit();
