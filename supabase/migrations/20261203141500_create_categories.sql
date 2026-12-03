-- Categorias por usuário (receitas e despesas)
create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 40),
  kind       text not null check (kind in ('income', 'expense')),
  created_at timestamptz not null default now()
);
comment on table public.categories is 'Categorias de receitas e despesas de cada usuário.';

-- Sem nomes repetidos (ignorando maiúsculas e espaços) dentro do mesmo tipo.
create unique index categories_user_kind_name_key on public.categories (user_id, kind, lower(btrim(name)));

alter table public.categories enable row level security;
revoke all on public.categories from anon;
grant select, insert, update, delete on public.categories to authenticated;

create policy "categories_select_own" on public.categories
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "categories_insert_own" on public.categories
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "categories_update_own" on public.categories
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "categories_delete_own" on public.categories
  for delete to authenticated using ((select auth.uid()) = user_id);

-- O tipo de uma categoria não muda depois de criada (evita despesas apontando para categoria de receita).
create function public.categories_lock_kind() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kind <> old.kind then
    raise exception 'O tipo da categoria não pode ser alterado.' using errcode = 'check_violation';
  end if;
  new.name := btrim(new.name);
  return new;
end $$;
create trigger categories_lock_kind before update on public.categories
  for each row execute function public.categories_lock_kind();

-- Categorias padrão para cada novo usuário.
create function public.create_default_categories(p_user_id uuid) returns void
language sql security definer set search_path = '' as $$
  insert into public.categories (user_id, name, kind)
  select p_user_id, v.name, v.kind from (values
    ('Alimentação','expense'),('Moradia','expense'),('Transporte','expense'),('Saúde','expense'),
    ('Lazer','expense'),('Compras','expense'),('Educação','expense'),('Outros','expense'),
    ('Salário','income'),('Renda extra','income'),('Investimentos','income'),('Vendas','income'),('Outros','income')
  ) as v(name, kind)
  on conflict do nothing;
$$;
revoke all on function public.create_default_categories(uuid) from public, anon, authenticated;

create function public.handle_new_user_categories() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public.create_default_categories(new.id);
  return new;
end $$;
revoke all on function public.handle_new_user_categories() from public, anon, authenticated;
create trigger on_auth_user_created_categories after insert on auth.users
  for each row execute function public.handle_new_user_categories();

-- Usuários que já existem recebem as categorias padrão.
select public.create_default_categories(id) from auth.users;

-- Lançamentos passam a apontar para a categoria.
alter table public.transactions add column category_id uuid references public.categories(id) on delete restrict;
create index transactions_category_id_idx on public.transactions (category_id);

-- Garante que a categoria é do próprio usuário e do mesmo tipo do lançamento.
-- Compatibilidade temporária (fase 1): se vier só o nome (versão anterior do app), encontra ou cria a categoria.
create function public.transactions_check_category() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_cat public.categories%rowtype;
begin
  if new.category_id is null and new.category is not null then
    select * into v_cat from public.categories c
      where c.user_id = new.user_id and c.kind = new.type and lower(c.name) = lower(btrim(new.category));
    if not found then
      insert into public.categories (user_id, name, kind) values (new.user_id, btrim(new.category), new.type)
      returning * into v_cat;
    end if;
    new.category_id := v_cat.id;
  end if;

  if new.category_id is not null then
    select * into v_cat from public.categories c where c.id = new.category_id;
    if not found or v_cat.user_id <> new.user_id then
      raise exception 'Categoria inválida.' using errcode = 'foreign_key_violation';
    end if;
    if v_cat.kind <> new.type then
      raise exception 'A categoria não corresponde ao tipo do lançamento.' using errcode = 'check_violation';
    end if;
    new.category := v_cat.name;
  end if;
  return new;
end $$;
create trigger transactions_check_category before insert or update on public.transactions
  for each row execute function public.transactions_check_category();

-- Exclui uma categoria, movendo antes os lançamentos dela para outra (opcional).
create function public.delete_category(p_id uuid, p_move_to uuid default null) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if p_move_to is not null then
    if p_move_to = p_id then
      raise exception 'Escolha outra categoria para receber os lançamentos.' using errcode = 'check_violation';
    end if;
    update public.transactions set category_id = p_move_to where category_id = p_id;
  end if;
  delete from public.categories where id = p_id;
  if not found then
    raise exception 'Categoria não encontrada.' using errcode = 'no_data_found';
  end if;
end $$;
revoke all on function public.delete_category(uuid, uuid) from public, anon;
grant execute on function public.delete_category(uuid, uuid) to authenticated;
