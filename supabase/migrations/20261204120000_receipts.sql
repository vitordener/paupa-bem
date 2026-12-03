-- Comprovantes: foto anexada a um lançamento, guardada no Storage (bucket privado "receipts").
-- Caminho do arquivo: <user_id>/<uuid>.jpg — cada usuário só enxerga a própria pasta.
alter table public.transactions
  add column receipt_path text,
  add constraint transactions_receipt_path_check check (
    receipt_path is null or (receipt_path like user_id::text || '/%' and length(receipt_path) <= 200)
  );
comment on column public.transactions.receipt_path is 'Foto do comprovante no bucket receipts (<user_id>/<arquivo>).';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "receipts_select_own" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "receipts_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "receipts_update_own" on storage.objects for update to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "receipts_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select auth.uid())::text);
