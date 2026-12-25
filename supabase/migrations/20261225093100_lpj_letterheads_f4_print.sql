-- LPJ-specific letterhead images and per-document print preferences.
-- Safe to run repeatedly.

create table if not exists public.lpj_letterheads (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  image_url text not null,
  storage_path text not null unique,
  scope text,
  created_by uuid references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.lpj_letterheads enable row level security;

drop policy if exists lpj_letterheads_read on public.lpj_letterheads;
create policy lpj_letterheads_read
  on public.lpj_letterheads
  for select to authenticated
  using (public.lpj_is_allowed());

drop policy if exists lpj_letterheads_insert on public.lpj_letterheads;
create policy lpj_letterheads_insert
  on public.lpj_letterheads
  for insert to authenticated
  with check (public.lpj_is_allowed());

drop policy if exists lpj_letterheads_update on public.lpj_letterheads;
create policy lpj_letterheads_update
  on public.lpj_letterheads
  for update to authenticated
  using (public.lpj_is_allowed())
  with check (public.lpj_is_allowed());

drop policy if exists lpj_letterheads_delete on public.lpj_letterheads;
create policy lpj_letterheads_delete
  on public.lpj_letterheads
  for delete to authenticated
  using (public.lpj_is_allowed());

revoke all on table public.lpj_letterheads from anon, authenticated;
grant select, insert, update, delete on table public.lpj_letterheads to authenticated;

alter table public.lpj_document_templates
  add column if not exists letterhead_id uuid
  references public.lpj_letterheads(id) on delete set null;

alter table public.lpj_packages
  add column if not exists letterhead_overrides jsonb not null default '{}'::jsonb;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'lpj-letterheads',
  'lpj-letterheads',
  true,
  8388608,
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists lpj_letterheads_storage_public_read on storage.objects;
create policy lpj_letterheads_storage_public_read
  on storage.objects
  for select to public
  using (bucket_id = 'lpj-letterheads');

drop policy if exists lpj_letterheads_storage_insert on storage.objects;
create policy lpj_letterheads_storage_insert
  on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'lpj-letterheads'
    and public.lpj_is_allowed()
  );

drop policy if exists lpj_letterheads_storage_update on storage.objects;
create policy lpj_letterheads_storage_update
  on storage.objects
  for update to authenticated
  using (
    bucket_id = 'lpj-letterheads'
    and public.lpj_is_allowed()
  )
  with check (
    bucket_id = 'lpj-letterheads'
    and public.lpj_is_allowed()
  );

drop policy if exists lpj_letterheads_storage_delete on storage.objects;
create policy lpj_letterheads_storage_delete
  on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'lpj-letterheads'
    and public.lpj_is_allowed()
  );

notify pgrst, 'reload schema';
