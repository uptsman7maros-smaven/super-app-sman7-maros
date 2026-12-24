-- Add precise reference fields for PDF import parsers used only by LPJ.
-- Safe to run repeatedly.

alter table public.lpj_account_codes
  add column if not exists component_code text,
  add column if not exists component_name text,
  add column if not exists sub_activity_code text,
  add column if not exists sub_activity_name text,
  add column if not exists snp text;

alter table public.lpj_rkas_items
  add column if not exists component_code text,
  add column if not exists sub_activity_code text;

create index if not exists lpj_account_codes_component_idx
  on public.lpj_account_codes(component_code, sub_activity_code);

create index if not exists lpj_rkas_items_hierarchy_idx
  on public.lpj_rkas_items(component_code, sub_activity_code, activity_name);
