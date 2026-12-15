begin;

create temporary table _persuratan_template_category_backfill (
  template_name text primary key,
  category_code text not null
) on commit drop;

insert into _persuratan_template_category_backfill (template_name, category_code) values
  ('Daftar Pengeluaran Riil', 'TGS'),
  ('Daftar Pengeluaran Riil v.1 *Uang Harian', 'TGS'),
  ('Daftar Pengeluaran Riil v.2 *Uang Transport', 'TGS'),
  ('Laporan Pertanggungjawaban Hasil Perjalanan Dinas', 'TGS'),
  ('Rincian Biaya Perjalanan Dinas', 'TGS'),
  ('SPTJM Usulan TPP', 'KET'),
  ('Surat Izin Orang Tua', 'KET'),
  ('Surat Izin Untuk Melakukan Penelitian', 'PMH'),
  ('Surat Perintah Perjalanan Dinas', 'TGS'),
  ('Surat Permohonan Pindah Sekolah', 'PMH'),
  ('Surat Pernyataan Melaksanakan Tugas', 'KET'),
  ('Surat Rekomendasi', 'KET'),
  ('Surat Skorsing Siswa', 'KET');

do $$
declare
  v_mapping_count integer;
  v_category_count integer;
begin
  select count(*) into v_mapping_count
  from _persuratan_template_category_backfill;

  if exists (
    select 1
    from _persuratan_template_category_backfill mapping
    left join public.letter_templates template
      on template.name = mapping.template_name
    group by mapping.template_name
    having count(template.id) <> 1
      or count(template.id) filter (
        where template.is_active and template.requires_number
      ) <> 1
  ) then
    raise exception 'Expected exactly one active numbered template for every category backfill entry';
  end if;

  select count(*) into v_category_count
  from _persuratan_template_category_backfill mapping
  join public.letter_categories category
    on category.code = mapping.category_code
   and category.is_active;

  if v_category_count <> v_mapping_count then
    raise exception 'A target letter category is missing or inactive';
  end if;

  if exists (
    select 1
    from _persuratan_template_category_backfill mapping
    join public.letter_templates template
      on template.name = mapping.template_name
    join public.letter_categories category
      on category.code = mapping.category_code
    where template.category_id is not null
      and template.category_id <> category.id
  ) then
    raise exception 'A template already has a different category; refusing to overwrite it';
  end if;
end;
$$;

update public.letter_templates template
set category_id = category.id
from _persuratan_template_category_backfill mapping
join public.letter_categories category
  on category.code = mapping.category_code
where template.name = mapping.template_name
  and template.is_active
  and template.requires_number
  and template.category_id is null;

commit;
