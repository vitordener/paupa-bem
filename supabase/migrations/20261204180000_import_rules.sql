-- Regras de importação: "quando a descrição do extrato tiver X, usar a categoria Y" (ou não importar).
create table public.import_rules (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  -- Texto procurado, já normalizado pelo app (minúsculas, sem acento, espaços simples).
  pattern     text not null check (char_length(pattern) between 2 and 60 and pattern = lower(btrim(pattern))),
  kind        text not null check (kind in ('income', 'expense')),
  -- null = não importar (vem desmarcado).
  category_id uuid references public.categories(id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (user_id, kind, pattern)
);
comment on table public.import_rules is 'Regras da importação de extrato: texto da descrição -> categoria (ou não importar).';
create index import_rules_category_idx on public.import_rules (category_id);

alter table public.import_rules enable row level security;
revoke all on public.import_rules from anon;
grant select, insert, delete on public.import_rules to authenticated;

create policy "import_rules_select_own" on public.import_rules
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "import_rules_insert_own" on public.import_rules
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "import_rules_delete_own" on public.import_rules
  for delete to authenticated using ((select auth.uid()) = user_id);

-- A categoria precisa ser do mesmo usuário e do mesmo tipo (entrada/saída) da regra.
create function public.import_rules_check() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_owner uuid;
  v_kind  text;
begin
  if new.category_id is null then return new; end if;
  select c.user_id, c.kind into v_owner, v_kind from public.categories c where c.id = new.category_id;
  if not found or v_owner <> new.user_id then
    raise exception 'Categoria inválida.' using errcode = 'foreign_key_violation';
  end if;
  if v_kind <> new.kind then
    raise exception 'A categoria não é do mesmo tipo da regra.' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger import_rules_check before insert on public.import_rules
  for each row execute function public.import_rules_check();
-- Regras não são editadas: exclui e cria de novo.
revoke update, truncate, references, trigger on public.import_rules from authenticated;
