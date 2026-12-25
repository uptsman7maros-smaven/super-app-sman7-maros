-- Persist the built-in official text letterhead option without storing a
-- non-UUID sentinel in letterhead_id.

alter table public.lpj_document_templates
  add column if not exists letterhead_mode text not null default 'none'
  check (letterhead_mode in ('none', 'school_official', 'uploaded'));

update public.lpj_document_templates
set letterhead_mode = 'uploaded'
where letterhead_id is not null
  and letterhead_mode = 'none';

notify pgrst, 'reload schema';
