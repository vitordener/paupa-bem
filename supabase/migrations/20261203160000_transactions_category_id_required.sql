-- Fase 2: o app já usa só category_id. Remove a coluna de texto antiga e a compatibilidade.
create or replace function public.transactions_check_category() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_cat public.categories%rowtype;
begin
  select * into v_cat from public.categories c where c.id = new.category_id;
  if not found or v_cat.user_id <> new.user_id then
    raise exception 'Categoria inválida.' using errcode = 'foreign_key_violation';
  end if;
  if v_cat.kind <> new.type then
    raise exception 'A categoria não corresponde ao tipo do lançamento.' using errcode = 'check_violation';
  end if;
  return new;
end $$;

alter table public.transactions drop column category;
alter table public.transactions alter column category_id set not null;
