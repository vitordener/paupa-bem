-- Renomear atalhos: nome opcional para a busca salva (ex.: "Gastos grandes" para "saídas > 500").
alter table public.saved_searches add column name text
  check (name is null or (name = btrim(name) and char_length(name) between 1 and 30));
-- Só o nome pode mudar (a busca em si continua a mesma).
grant update (name) on public.saved_searches to authenticated;
create policy "saved_searches_update_own" on public.saved_searches
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
