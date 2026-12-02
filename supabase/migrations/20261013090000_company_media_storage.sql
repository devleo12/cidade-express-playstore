-- Midias publicas das empresas, com escrita isolada por proprietario.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('company-images', 'company-images', true, 5242880,
  array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update set
  public = true,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists company_images_public_read on storage.objects;
create policy company_images_public_read on storage.objects
for select using (bucket_id = 'company-images');

drop policy if exists company_images_owner_insert on storage.objects;
create policy company_images_owner_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'company-images'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists company_images_owner_update on storage.objects;
create policy company_images_owner_update on storage.objects
for update to authenticated
using (
  bucket_id = 'company-images'
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'company-images'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists company_images_owner_delete on storage.objects;
create policy company_images_owner_delete on storage.objects
for delete to authenticated
using (
  bucket_id = 'company-images'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

-- Object URLs do navegador sao temporarias e nunca podem ser persistidas.
-- Remove apenas referencias comprovadamente invalidas; arquivos e URLs reais permanecem intactos.
update public.companies set logo_url = null where logo_url like 'blob:%';
update public.companies set banner_url = null where banner_url like 'blob:%';
