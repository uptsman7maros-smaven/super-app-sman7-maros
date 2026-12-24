-- LPJ module: strict staff/super-admin access, masters, atomic numbering, and document templates.
-- Safe to run repeatedly.

create table if not exists public.lpj_settings (
  id smallint primary key default 1 check (id = 1),
  unit_name text not null default 'BOSP-SMAN7',
  unit_code text not null default 'BOSP-SMAN7',
  city_code text not null default 'MRS',
  default_year integer not null default extract(year from current_date)::integer,
  fund_stage text not null default 'T.I',
  default_ppn_rate numeric(5,2) not null default 12.00,
  default_pph_rate numeric(5,2) not null default 0.50,
  number_patterns jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id)
);

insert into public.lpj_settings(id) values (1)
on conflict (id) do nothing;

create table if not exists public.lpj_account_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  description text not null,
  source_name text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(code)
);

create table if not exists public.lpj_rkas_items (
  id uuid primary key default gen_random_uuid(),
  activity_name text not null,
  sub_activity_name text,
  account_code text,
  item_description text not null,
  quantity numeric(18,4) not null default 0,
  unit_name text,
  unit_price numeric(18,2) not null default 0,
  budget_amount numeric(18,2) not null default 0,
  source_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.lpj_vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  tagline text,
  address text,
  phone text,
  responsible_name text,
  logo_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.lpj_officials (
  id uuid primary key default gen_random_uuid(),
  official_role text not null,
  full_name text not null,
  nip text,
  "position" text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(official_role)
);

create table if not exists public.lpj_document_templates (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  orientation text not null default 'portrait'
    check (orientation in ('portrait','landscape')),
  html_content text not null default '',
  number_pattern text,
  is_active boolean not null default true,
  is_builtin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.lpj_number_sequences (
  year_number integer not null,
  fund_stage text not null,
  last_number integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (year_number, fund_stage)
);

create table if not exists public.lpj_packages (
  id uuid primary key default gen_random_uuid(),
  year_number integer not null,
  fund_stage text not null,
  activity_name text not null,
  sub_activity_name text,
  account_code text,
  vendor_id uuid references public.lpj_vendors(id),
  package_title text,
  note_order_date date,
  invoice_date date,
  inspection_date date,
  reception_date date,
  distribution_date date,
  sequence_number integer not null,
  np_number text,
  ftb_number text,
  bast_number text,
  pb_number text,
  pdb_number text,
  kwt_number text,
  rc_number text,
  total_amount numeric(18,2) not null default 0,
  ppn_enabled boolean not null default true,
  ppn_rate numeric(5,2) not null default 12,
  ppn_amount numeric(18,2) not null default 0,
  pph_enabled boolean not null default false,
  pph_rate numeric(5,2) not null default 0,
  pph_amount numeric(18,2) not null default 0,
  officials_snapshot jsonb not null default '{}'::jsonb,
  vendor_snapshot jsonb not null default '{}'::jsonb,
  created_by uuid not null references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (year_number, fund_stage, sequence_number)
);

create table if not exists public.lpj_package_items (
  id uuid primary key default gen_random_uuid(),
  package_id uuid not null references public.lpj_packages(id) on delete cascade,
  item_number integer not null,
  item_description text not null,
  quantity numeric(18,4) not null,
  unit_name text not null,
  unit_price numeric(18,2) not null,
  line_total numeric(18,2) not null,
  keterangan text,
  created_at timestamptz not null default now(),
  unique (package_id, item_number)
);

create index if not exists lpj_packages_lookup_idx
  on public.lpj_packages(year_number, fund_stage, sequence_number);
create index if not exists lpj_package_items_package_idx
  on public.lpj_package_items(package_id, item_number);
create index if not exists lpj_rkas_activity_idx
  on public.lpj_rkas_items(activity_name, sub_activity_name);

create or replace function public.lpj_is_allowed()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.status = 'active'
      and p.role::text in ('super_admin','staff_tata_usaha')
  );
$$;

create or replace function public.lpj_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.status = 'active'
      and p.role::text = 'super_admin'
  );
$$;

revoke all on function public.lpj_is_allowed() from public, anon;
revoke all on function public.lpj_is_admin() from public, anon;
grant execute on function public.lpj_is_allowed() to authenticated;
grant execute on function public.lpj_is_admin() to authenticated;

create or replace function public.lpj_generate_next_number(p_year integer, p_stage text)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_next integer;
  v_stage text := upper(btrim(coalesce(p_stage,'')));
begin
  if not public.lpj_is_allowed() then
    raise exception 'Hak akses LPJ ditolak';
  end if;
  if p_year < 2000 or p_year > 2100 or v_stage = '' then
    raise exception 'Tahun atau tahap LPJ tidak valid';
  end if;

  insert into public.lpj_number_sequences(year_number, fund_stage, last_number)
  values (p_year, v_stage, 1)
  on conflict (year_number, fund_stage) do update
    set last_number = public.lpj_number_sequences.last_number + 1,
        updated_at = now()
  returning last_number into v_next;

  return v_next;
end;
$$;

revoke all on function public.lpj_generate_next_number(integer, text) from public, anon;
grant execute on function public.lpj_generate_next_number(integer, text) to authenticated;

create or replace function public.lpj_create_package(p_payload jsonb)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_package_id uuid;
  v_sequence integer;
  v_year integer := (p_payload->>'year_number')::integer;
  v_stage text := upper(btrim(coalesce(p_payload->>'fund_stage','')));
  v_total numeric(18,2) := 0;
  v_ppn numeric(18,2) := 0;
  v_pph numeric(18,2) := 0;
  v_items jsonb := coalesce(p_payload->'items','[]'::jsonb);
  v_item jsonb;
  v_quantity numeric(18,4);
  v_price numeric(18,2);
  v_line numeric(18,2);
  v_index integer := 0;
  v_vendor jsonb := '{}'::jsonb;
  v_patterns jsonb;
  v_unit text := 'BOSP-SMAN7';
  v_city text := 'MRS';
  v_np text;
  v_ftb text;
  v_pb text;
  v_bast text;
  v_pdb text;
  v_kwt text;
  v_rc text;
begin
  if not public.lpj_is_allowed() then raise exception 'Hak akses LPJ ditolak'; end if;
  if v_year < 2000 or v_year > 2100 or v_stage = '' then raise exception 'Data paket LPJ tidak valid'; end if;
  if jsonb_array_length(v_items) < 1 then raise exception 'Minimal satu barang diperlukan'; end if;

  v_sequence := public.lpj_generate_next_number(v_year, v_stage);

  select coalesce(number_patterns,'{}'::jsonb),
         coalesce(unit_name,'BOSP-SMAN7'),
         coalesce(city_code,'MRS')
  into v_patterns, v_unit, v_city
  from public.lpj_settings where id = 1;

  v_np := coalesce(v_patterns->>'NP', 'No. {seq}/NP/{unit}/{city}/{stage}/{year}');
  v_ftb := coalesce(v_patterns->>'FTB', 'NO. {seq}/FTB/{unit}/{city}/{year}');
  v_pb := coalesce(v_patterns->>'PB', 'Nomor: {seq}/PB/{unit}/{city}/{year}');
  v_bast := coalesce(v_patterns->>'BAST', 'Nomor: {seq}/BAST/{unit}/{city}/{year}');
  v_pdb := coalesce(v_patterns->>'PDB', 'Nomor: {seq}/PDB/{unit}/{city}/{year}');
  v_kwt := coalesce(v_patterns->>'KWT', 'No. {seq}/KWT/{unit}/{city}/{year}');
  v_rc := coalesce(v_patterns->>'RC', 'No. {seq}/RC/{unit}/{city}/{year}');

  v_np := replace(replace(replace(replace(replace(v_np,'{seq}',lpad(v_sequence::text,3,'0')),'{stage}',v_stage),'{year}',v_year::text),'{unit}',v_unit),'{city}',v_city);
  v_ftb := replace(replace(replace(replace(v_ftb,'{seq}',lpad(v_sequence::text,3,'0')),'{year}',v_year::text),'{unit}',v_unit),'{city}',v_city);
  v_pb := replace(replace(replace(replace(v_pb,'{seq}',lpad(v_sequence::text,3,'0')),'{year}',v_year::text),'{unit}',v_unit),'{city}',v_city);
  v_bast := replace(replace(replace(replace(v_bast,'{seq}',lpad(v_sequence::text,3,'0')),'{year}',v_year::text),'{unit}',v_unit),'{city}',v_city);
  v_pdb := replace(replace(replace(replace(v_pdb,'{seq}',lpad(v_sequence::text,3,'0')),'{year}',v_year::text),'{unit}',v_unit),'{city}',v_city);
  v_kwt := replace(replace(replace(replace(v_kwt,'{seq}',lpad(v_sequence::text,3,'0')),'{year}',v_year::text),'{unit}',v_unit),'{city}',v_city);
  v_rc := replace(replace(replace(replace(v_rc,'{seq}',lpad(v_sequence::text,3,'0')),'{year}',v_year::text),'{unit}',v_unit),'{city}',v_city);

  select to_jsonb(vendor) into v_vendor
  from public.lpj_vendors vendor
  where vendor.id = nullif(p_payload->>'vendor_id','')::uuid;

  insert into public.lpj_packages(
    year_number, fund_stage, activity_name, sub_activity_name, account_code,
    vendor_id, package_title, note_order_date, invoice_date, inspection_date,
    reception_date, distribution_date, sequence_number,
    np_number, ftb_number, pb_number, bast_number, pdb_number, kwt_number, rc_number,
    ppn_enabled, ppn_rate, pph_enabled, pph_rate,
    officials_snapshot, vendor_snapshot, created_by
  ) values (
    v_year, v_stage,
    btrim(p_payload->>'activity_name'),
    nullif(btrim(p_payload->>'sub_activity_name'),''),
    nullif(btrim(p_payload->>'account_code'),''),
    nullif(p_payload->>'vendor_id','')::uuid,
    nullif(btrim(p_payload->>'package_title'),''),
    nullif(p_payload->>'note_order_date','')::date,
    nullif(p_payload->>'invoice_date','')::date,
    nullif(p_payload->>'inspection_date','')::date,
    nullif(p_payload->>'reception_date','')::date,
    nullif(p_payload->>'distribution_date','')::date,
    v_sequence,
    v_np,
    v_ftb,
    v_pb,
    v_bast,
    v_pdb,
    v_kwt,
    v_rc,
    coalesce((p_payload->>'ppn_enabled')::boolean,true),
    coalesce((p_payload->>'ppn_rate')::numeric,12),
    coalesce((p_payload->>'pph_enabled')::boolean,false),
    coalesce((p_payload->>'pph_rate')::numeric,0),
    coalesce(p_payload->'officials_snapshot','{}'::jsonb),
    v_vendor,
    auth.uid()
  ) returning id into v_package_id;

  for v_item in select * from jsonb_array_elements(v_items)
  loop
    v_index := v_index + 1;
    v_quantity := greatest(coalesce((v_item->>'quantity')::numeric,0),0);
    v_price := greatest(coalesce((v_item->>'unit_price')::numeric,0),0);
    v_line := round(v_quantity * v_price,2);
    v_total := v_total + v_line;
    insert into public.lpj_package_items(
      package_id, item_number, item_description, quantity, unit_name, unit_price, line_total, keterangan
    ) values (
      v_package_id, v_index,
      btrim(coalesce(v_item->>'item_description','')),
      v_quantity,
      btrim(coalesce(v_item->>'unit_name','')),
      v_price, v_line,
      nullif(btrim(coalesce(v_item->>'keterangan','')),'')
    );
  end loop;

  if coalesce((p_payload->>'ppn_enabled')::boolean,true) then
    v_ppn := round(v_total * coalesce((p_payload->>'ppn_rate')::numeric,12) / 100,2);
  end if;
  if coalesce((p_payload->>'pph_enabled')::boolean,false) then
    v_pph := round(v_total * coalesce((p_payload->>'pph_rate')::numeric,0) / 100,2);
  end if;

  update public.lpj_packages
  set total_amount = v_total,
      ppn_amount = v_ppn,
      pph_amount = v_pph,
      updated_at = now()
  where id = v_package_id;

  return v_package_id;
end;
$$;

revoke all on function public.lpj_create_package(jsonb) from public, anon;
grant execute on function public.lpj_create_package(jsonb) to authenticated;

alter table public.lpj_settings enable row level security;
alter table public.lpj_account_codes enable row level security;
alter table public.lpj_rkas_items enable row level security;
alter table public.lpj_vendors enable row level security;
alter table public.lpj_officials enable row level security;
alter table public.lpj_document_templates enable row level security;
alter table public.lpj_number_sequences enable row level security;
alter table public.lpj_packages enable row level security;
alter table public.lpj_package_items enable row level security;

do $$
declare
  r record;
begin
  for r in
    select unnest(array[
      'lpj_settings','lpj_account_codes','lpj_rkas_items','lpj_vendors',
      'lpj_officials','lpj_document_templates','lpj_number_sequences',
      'lpj_packages','lpj_package_items'
    ]) as table_name
  loop
    execute format('drop policy if exists lpj_operational_read on public.%I', r.table_name);
    execute format('drop policy if exists lpj_operational_insert on public.%I', r.table_name);
    execute format('drop policy if exists lpj_operational_update on public.%I', r.table_name);
    execute format('drop policy if exists lpj_operational_delete on public.%I', r.table_name);
    execute format(
      'create policy lpj_operational_read on public.%I for select to authenticated using (public.lpj_is_allowed())',
      r.table_name
    );
  end loop;
end;
$$;

-- Admin-only master and template management.
drop policy if exists lpj_admin_master_all on public.lpj_settings;
drop policy if exists lpj_admin_account_all on public.lpj_account_codes;
drop policy if exists lpj_admin_rkas_all on public.lpj_rkas_items;
drop policy if exists lpj_admin_vendor_all on public.lpj_vendors;
drop policy if exists lpj_admin_official_all on public.lpj_officials;
drop policy if exists lpj_admin_template_all on public.lpj_document_templates;
create policy lpj_admin_master_all on public.lpj_settings
  for all to authenticated using (public.lpj_is_admin()) with check (public.lpj_is_admin());
create policy lpj_admin_account_all on public.lpj_account_codes
  for all to authenticated using (public.lpj_is_admin()) with check (public.lpj_is_admin());
create policy lpj_admin_rkas_all on public.lpj_rkas_items
  for all to authenticated using (public.lpj_is_admin()) with check (public.lpj_is_admin());
create policy lpj_admin_vendor_all on public.lpj_vendors
  for all to authenticated using (public.lpj_is_admin()) with check (public.lpj_is_admin());
create policy lpj_admin_official_all on public.lpj_officials
  for all to authenticated using (public.lpj_is_admin()) with check (public.lpj_is_admin());
create policy lpj_admin_template_all on public.lpj_document_templates
  for all to authenticated using (public.lpj_is_admin()) with check (public.lpj_is_admin());

-- Staff and super-admin can create and update packages.
drop policy if exists lpj_package_write on public.lpj_packages;
drop policy if exists lpj_package_item_write on public.lpj_package_items;
drop policy if exists lpj_package_insert on public.lpj_packages;
drop policy if exists lpj_package_update on public.lpj_packages;
drop policy if exists lpj_package_delete on public.lpj_packages;
drop policy if exists lpj_package_item_insert on public.lpj_package_items;
drop policy if exists lpj_package_item_update on public.lpj_package_items;
drop policy if exists lpj_package_item_delete on public.lpj_package_items;
create policy lpj_package_insert on public.lpj_packages
  for insert to authenticated with check (public.lpj_is_allowed());
create policy lpj_package_update on public.lpj_packages
  for update to authenticated using (public.lpj_is_allowed()) with check (public.lpj_is_allowed());
create policy lpj_package_delete on public.lpj_packages
  for delete to authenticated using (public.lpj_is_admin());
create policy lpj_package_item_insert on public.lpj_package_items
  for insert to authenticated with check (public.lpj_is_allowed());
create policy lpj_package_item_update on public.lpj_package_items
  for update to authenticated using (public.lpj_is_allowed()) with check (public.lpj_is_allowed());
create policy lpj_package_item_delete on public.lpj_package_items
  for delete to authenticated using (public.lpj_is_admin());
drop policy if exists lpj_sequence_admin on public.lpj_number_sequences;
create policy lpj_sequence_admin on public.lpj_number_sequences
  for all to authenticated using (public.lpj_is_admin()) with check (public.lpj_is_admin());

revoke all on table public.lpj_settings from anon, authenticated;
revoke all on table public.lpj_account_codes from anon, authenticated;
revoke all on table public.lpj_rkas_items from anon, authenticated;
revoke all on table public.lpj_vendors from anon, authenticated;
revoke all on table public.lpj_officials from anon, authenticated;
revoke all on table public.lpj_document_templates from anon, authenticated;
revoke all on table public.lpj_number_sequences from anon, authenticated;
revoke all on table public.lpj_packages from anon, authenticated;
revoke all on table public.lpj_package_items from anon, authenticated;

grant select on table public.lpj_settings to authenticated;
grant select on table public.lpj_account_codes to authenticated;
grant select on table public.lpj_rkas_items to authenticated;
grant select on table public.lpj_vendors to authenticated;
grant select on table public.lpj_officials to authenticated;
grant select on table public.lpj_document_templates to authenticated;
grant select, insert, update, delete on table public.lpj_packages to authenticated;
grant select, insert, update, delete on table public.lpj_package_items to authenticated;
grant insert, update, delete on table public.lpj_account_codes to authenticated;
grant insert, update, delete on table public.lpj_rkas_items to authenticated;
grant insert, update, delete on table public.lpj_vendors to authenticated;
grant insert, update, delete on table public.lpj_officials to authenticated;
grant insert, update, delete on table public.lpj_document_templates to authenticated;
grant select, insert, update, delete on table public.lpj_number_sequences to authenticated;
grant insert, update, delete on table public.lpj_settings to authenticated;

insert into public.lpj_document_templates(code,name,orientation,html_content,is_builtin,is_active,number_pattern)
values
('NP','Nota Pesanan','portrait','<div class="lpj-letterhead">{{kop_sekolah}}</div><h3 style="text-align:center">NOTA PESANAN</h3><p>{{np_number}}</p><table class="lpj-table"><thead><tr><th>No</th><th>Jenis Barang</th><th>Jumlah</th><th>Satuan</th></tr></thead><tbody>{{tabel_barang_singkat}}</tbody></table><div style="margin-top:24px;text-align:right"><p>{{nama_penanggungjawab}}</p><br><strong>{{nama_penanggungjawab}}</strong><br>NIP. {{nip_penanggungjawab}}</div>',true,true,'/NP/BOSP-SMAN7/MRS/{stage}/{year}'),
('FTB','Faktur Barang','portrait','<div class="lpj-vendor"><strong>{{nama_rekanan}}</strong><br>{{tagline_rekanan}}<br>{{alamat_rekanan}} | {{hp_rekanan}}</div><h3 style="text-align:center">FAKTUR BARANG</h3><p>{{ftb_number}}</p><table class="lpj-table"><thead><tr><th>No</th><th>Uraian Barang</th><th>Jumlah</th><th>Satuan</th><th>Harga Satuan</th><th>Total</th></tr></thead><tbody>{{tabel_barang_lengkap}}</tbody></table><p>Jumlah: {{jumlah_seluruhnya}}</p><p>Terbilang: {{terbilang}}</p><p>PPN: {{ppn_amount}} | PPh 22: {{pph_amount}}</p><div class="lpj-sign-grid"><div>Pengurus Barang<br><br><strong>{{nama_pengurus_barang}}</strong></div><div>Rekanan<br><br><strong>{{nama_penanggungjawab_rekanan}}</strong></div></div>',true,true,'/FTB/BOSP-SMAN7/MRS/{year}'),
('PB','Berita Acara Pemeriksaan Barang','portrait','<div class="lpj-letterhead">{{kop_sekolah}}</div><h3 style="text-align:center">BERITA ACARA PEMERIKSAAN BARANG</h3><p>{{tanggal_huruf}}</p><p>Merujuk Nota Pesanan {{np_number}}, kami telah memeriksa barang berikut.</p><p>a. Barang telah diterima dan sesuai pesanan.<br>b. Barang memenuhi spesifikasi dan dapat digunakan.</p><div class="lpj-sign-grid"><div>Rekanan<br><br><strong>{{nama_rekanan}}</strong></div><div>Pengurus Barang<br><br><strong>{{nama_pengurus_barang}}</strong></div></div>',true,true,'/PB/BOSP-SMAN7/MRS/{year}'),
('PB_LAMP','Lampiran Berita Acara Pemeriksaan Barang','landscape','<h3 style="text-align:center">LAMPIRAN BERITA ACARA PEMERIKSAAN BARANG</h3><p>{{pb_number}}</p><table class="lpj-table lpj-landscape-table"><thead><tr><th>No</th><th>Jenis Barang</th><th>Kontrak/Nota Pesanan</th><th>Banyaknya</th><th>Harga Satuan</th><th>Jumlah</th><th>Keterangan</th></tr></thead><tbody>{{tabel_barang_lampiran}}</tbody></table><p>Jumlah Seluruhnya: {{jumlah_seluruhnya}}<br>Terbilang: {{terbilang}}</p>',true,true,'/PB/BOSP-SMAN7/MRS/{year}'),
('BAST','Berita Acara Penerimaan Barang','portrait','<div class="lpj-letterhead">{{kop_sekolah}}</div><h3 style="text-align:center">BERITA ACARA PENERIMAAN BARANG</h3><p>{{tanggal_huruf}}</p><p>Berdasarkan {{pb_number}}, barang diterima dan diserahkan untuk digunakan.</p><div class="lpj-sign-grid"><div>Rekanan<br><br><strong>{{nama_rekanan}}</strong></div><div>Kepala Sekolah<br><br><strong>{{nama_kepala_sekolah}}</strong></div><div>Pengurus Barang<br><br><strong>{{nama_pengurus_barang}}</strong></div></div>',true,true,'/BAST/BOSP-SMAN7/MRS/{year}'),
('BAST_LAMP','Lampiran Berita Acara Penerimaan Barang','landscape','<h3 style="text-align:center">LAMPIRAN BERITA ACARA PENERIMAAN BARANG</h3><p>{{bast_number}}</p><table class="lpj-table lpj-landscape-table"><thead><tr><th>No</th><th>Jenis Barang</th><th>Kontrak/Nota Pesanan</th><th>Banyaknya</th><th>Harga Satuan</th><th>Jumlah</th><th>Keterangan</th></tr></thead><tbody>{{tabel_barang_lampiran}}</tbody></table><p>Jumlah Seluruhnya: {{jumlah_seluruhnya}}<br>Terbilang: {{terbilang}}</p><div class="lpj-sign-grid"><div>Rekanan</div><div>Kepala Sekolah</div><div>Pengurus Barang</div></div>',true,true,'/BAST/BOSP-SMAN7/MRS/{year}'),
('PDB','Berita Acara Pendistribusian Barang','portrait','<div class="lpj-letterhead">{{kop_sekolah}}</div><h3 style="text-align:center">BERITA ACARA PENDISTRIBUSIAN BARANG</h3><p>{{tanggal_huruf}}</p><p>Berdasarkan {{bast_number}}, barang berikut didistribusikan kepada unit penerima.</p><div class="lpj-sign-grid"><div>Pengurus Barang<br><br><strong>{{nama_pengurus_barang}}</strong></div><div>Penanggungjawab Kegiatan<br><br><strong>{{nama_penanggungjawab_kegiatan}}</strong></div></div>',true,true,'/PDB/BOSP-SMAN7/MRS/{year}'),
('PDB_LAMP','Lampiran Berita Acara Pendistribusian Barang','landscape','<h3 style="text-align:center">LAMPIRAN BERITA ACARA PENDISTRIBUSIAN BARANG</h3><p>{{pdb_number}}</p><table class="lpj-table lpj-landscape-table"><thead><tr><th>No</th><th>Jenis Barang</th><th>Kontrak/Nota Pesanan</th><th>Banyaknya</th><th>Harga Satuan</th><th>Jumlah</th><th>Keterangan</th></tr></thead><tbody>{{tabel_barang_lampiran}}</tbody></table><p>Jumlah Seluruhnya: {{jumlah_seluruhnya}}<br>Terbilang: {{terbilang}}</p>',true,true,'/PDB/BOSP-SMAN7/MRS/{year}'),
('KWT','Kuitansi','portrait','<div class="lpj-letterhead">{{kop_sekolah}}</div><h3 style="text-align:center">KUITANSI</h3><p>{{kwt_number}}</p><p>Sudah terima dari: Bendahara BOSP<br>Jumlah: {{jumlah_seluruhnya}}<br>Terbilang: {{terbilang}}<br>Untuk pembayaran: {{kegiatan}}</p><div style="text-align:right">Rekanan<br><br><strong>{{nama_rekanan}}</strong></div>',true,true,'/KWT/BOSP-SMAN7/MRS/{year}'),
('RC','Rincian Cek','portrait','<h3 style="text-align:center">RINCIAN CEK</h3><p>{{rc_number}}</p><table class="lpj-table lpj-rc-table"><thead><tr><th>NO</th><th>KEGIATAN</th><th>PENGELOLA</th><th>JUMLAH</th><th>KET</th></tr></thead><tbody><tr><td>1</td><td>{{kegiatan}}</td><td>{{nama_pengurus_barang}}</td><td>{{jumlah_seluruhnya}}</td><td>{{keterangan_paket}}</td></tr></tbody></table><div class="lpj-sign-grid"><div>Kepala Sekolah<br><br><strong>{{nama_kepala_sekolah}}</strong></div><div>Bendahara BOSP<br><br><strong>{{nama_bendahara_bosp}}</strong></div></div>',true,true,'/RC/BOSP-SMAN7/MRS/{year}')
on conflict(code) do update set
  name = excluded.name,
  orientation = excluded.orientation,
  html_content = case when public.lpj_document_templates.html_content is null or public.lpj_document_templates.html_content = '' then excluded.html_content else public.lpj_document_templates.html_content end,
  number_pattern = excluded.number_pattern,
  is_builtin = true,
  updated_at = now();
