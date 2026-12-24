-- Store each structured annual RKAS column separately.
-- Safe to run repeatedly.

alter table public.lpj_rkas_items
  add column if not exists kode_utama text,
  add column if not exists kegiatan_utama text,
  add column if not exists kode_sub text,
  add column if not exists sub_kegiatan text,
  add column if not exists kode_rekening text,
  add column if not exists kegiatan text,
  add column if not exists uraian text,
  add column if not exists anggaran numeric(18,2);

create index if not exists lpj_rkas_items_structured_key_idx
  on public.lpj_rkas_items(kode_sub, kode_rekening, uraian);
