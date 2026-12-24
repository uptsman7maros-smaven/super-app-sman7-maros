-- Add Kode Program storage for coordinate-based RKAS PDF imports.
-- Safe to run repeatedly.

alter table public.lpj_rkas_items
  add column if not exists program_code text;

create index if not exists lpj_rkas_items_program_idx
  on public.lpj_rkas_items(program_code, account_code);

create index if not exists lpj_rkas_items_natural_key_idx
  on public.lpj_rkas_items(coalesce(sub_activity_code,''), account_code, item_description);
