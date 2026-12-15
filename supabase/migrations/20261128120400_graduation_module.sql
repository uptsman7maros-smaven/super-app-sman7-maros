begin;

create table if not exists public.graduation_campaigns (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references public.academic_years(id) on delete restrict unique,
  title text not null default 'Pengumuman Kelulusan Kelas XII',
  school_year_label text not null default '',
  release_at timestamptz not null default now(),
  is_published boolean not null default false,
  sk_number text not null default '',
  sk_date date,
  skl_number_prefix text not null default '',
  headmaster_name text not null default '',
  headmaster_nip text not null default '',
  headmaster_message text not null default '',
  conduct_notice text not null default '',
  allow_skl_download boolean not null default true,
  tte_enabled boolean not null default false,
  tte_code text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.graduation_records (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.graduation_campaigns(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  student_name text not null,
  birth_info text not null default '',
  nis text,
  nisn text not null,
  class_name text not null default '',
  program_name text not null default '',
  status text not null default 'DITUNDA'
    check (status in ('LULUS', 'TIDAK_LULUS', 'DITUNDA')),
  skl_number text not null default '',
  skl_issue_date date,
  average_score numeric(5,2)
    check (average_score is null or (average_score >= 0 and average_score <= 100)),
  grades_json jsonb not null default '[]'::jsonb
    check (jsonb_typeof(grades_json) = 'array'),
  verification_token uuid not null default gen_random_uuid(),
  viewed_at timestamptz,
  skl_downloaded_at timestamptz,
  counseling_note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists graduation_records_campaign_student_idx
  on public.graduation_records (campaign_id, student_id);
create unique index if not exists graduation_records_verification_token_idx
  on public.graduation_records (verification_token);
create index if not exists graduation_campaigns_academic_year_idx
  on public.graduation_campaigns (academic_year_id);
create index if not exists graduation_records_user_id_idx
  on public.graduation_records (user_id);

alter table public.graduation_campaigns enable row level security;
alter table public.graduation_records enable row level security;

revoke all on public.graduation_campaigns from public, anon;
revoke all on public.graduation_records from public, anon;
grant select on public.graduation_campaigns to authenticated;
grant select, insert, update on public.graduation_records to authenticated;

create or replace function public.graduation_student_owns_record(p_student_id uuid, p_campaign_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.students s
    join public.classes c on c.id = s.class_id
    join public.graduation_campaigns campaign on campaign.id = p_campaign_id
    where s.id = p_student_id
      and s.profile_id = auth.uid()
      and s.status = 'Active'
      and c.grade_level = 12
      and c.academic_year_id = campaign.academic_year_id
  );
$$;

revoke all on function public.graduation_student_owns_record(uuid, uuid) from public, anon;
grant execute on function public.graduation_student_owns_record(uuid, uuid) to authenticated;

create or replace function public.graduation_campaign_is_released(p_campaign_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.graduation_campaigns campaign
    where campaign.id = p_campaign_id
      and campaign.is_published
      and now() >= campaign.release_at
  );
$$;

revoke all on function public.graduation_campaign_is_released(uuid) from public, anon;
grant execute on function public.graduation_campaign_is_released(uuid) to authenticated;

drop policy if exists graduation_campaigns_staff_read on public.graduation_campaigns;
create policy graduation_campaigns_staff_read
  on public.graduation_campaigns
  for select
  to authenticated
  using (public.has_active_role(array[
    'super_admin'::public.app_role,
    'operator'::public.app_role,
    'kepala_sekolah'::public.app_role,
    'kepala_tata_usaha'::public.app_role,
    'wali_kelas'::public.app_role
  ]));

drop policy if exists graduation_module_wali_class_toggle_read on public.app_module_settings;
create policy graduation_module_wali_class_toggle_read
  on public.app_module_settings
  for select
  to authenticated
  using (
    module_key = 'kelulusan'
    and public.has_active_role(array['wali_kelas'::public.app_role])
  );

drop policy if exists graduation_records_scoped_read on public.graduation_records;
create policy graduation_records_scoped_read
  on public.graduation_records
  for select
  to authenticated
  using (
    public.has_active_role(array[
      'super_admin'::public.app_role,
      'operator'::public.app_role,
      'kepala_sekolah'::public.app_role,
      'kepala_tata_usaha'::public.app_role
    ])
    or (
      public.has_active_role(array['wali_kelas'::public.app_role])
      and exists (
        select 1
        from public.students s
        join public.classes c on c.id = s.class_id
        join public.graduation_campaigns campaign on campaign.id = graduation_records.campaign_id
        where s.id = graduation_records.student_id
          and c.grade_level = 12
          and c.homeroom_teacher_id = auth.uid()
          and c.academic_year_id = campaign.academic_year_id
          and campaign.is_published
          and now() >= campaign.release_at
      )
    )
    or (
      public.has_active_role(array['siswa'::public.app_role])
      and public.graduation_student_owns_record(graduation_records.student_id, graduation_records.campaign_id)
      and public.graduation_campaign_is_released(graduation_records.campaign_id)
    )
  );

drop policy if exists graduation_records_staff_insert on public.graduation_records;
create policy graduation_records_staff_insert
  on public.graduation_records
  for insert
  to authenticated
  with check (
    public.has_active_role(array[
      'super_admin'::public.app_role,
      'operator'::public.app_role,
      'kepala_tata_usaha'::public.app_role
    ])
    and exists (
      select 1 from public.graduation_campaigns campaign
      where campaign.id = graduation_records.campaign_id
        and not campaign.is_published
    )
  );

drop policy if exists graduation_records_staff_update on public.graduation_records;
create policy graduation_records_staff_update
  on public.graduation_records
  for update
  to authenticated
  using (
    public.has_active_role(array[
      'super_admin'::public.app_role,
      'operator'::public.app_role,
      'kepala_tata_usaha'::public.app_role
    ])
    and exists (
      select 1 from public.graduation_campaigns campaign
      where campaign.id = graduation_records.campaign_id
        and not campaign.is_published
    )
  )
  with check (
    public.has_active_role(array[
      'super_admin'::public.app_role,
      'operator'::public.app_role,
      'kepala_tata_usaha'::public.app_role
    ])
    and exists (
      select 1 from public.graduation_campaigns campaign
      where campaign.id = graduation_records.campaign_id
        and not campaign.is_published
    )
  );

create or replace function public.save_graduation_campaign(
  p_campaign_id uuid,
  p_academic_year_id uuid,
  p_title text,
  p_school_year_label text,
  p_release_at timestamptz,
  p_sk_number text,
  p_sk_date date,
  p_skl_number_prefix text,
  p_headmaster_name text,
  p_headmaster_nip text,
  p_headmaster_message text,
  p_conduct_notice text,
  p_allow_skl_download boolean,
  p_tte_enabled boolean,
  p_tte_code text
)
returns public.graduation_campaigns
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_role public.app_role;
  v_current public.graduation_campaigns;
  v_saved public.graduation_campaigns;
begin
  if v_actor is null or not public.has_active_role(array[
    'super_admin'::public.app_role,
    'operator'::public.app_role,
    'kepala_sekolah'::public.app_role,
    'kepala_tata_usaha'::public.app_role
  ]) then
    raise exception 'Peran Anda tidak diizinkan mengelola kampanye kelulusan.';
  end if;

  select p.role into v_role
  from public.profiles p
  where p.id = v_actor;

  if p_campaign_id is null then
    if p_tte_enabled or coalesce(p_tte_code, '') <> '' then
      if v_role not in ('super_admin'::public.app_role, 'kepala_sekolah'::public.app_role) then
        raise exception 'Hanya Super Admin atau Kepala Sekolah yang dapat mengatur TTE.';
      end if;
    end if;

    insert into public.graduation_campaigns (
      academic_year_id, title, school_year_label, release_at, sk_number, sk_date,
      skl_number_prefix, headmaster_name, headmaster_nip, headmaster_message,
      conduct_notice, allow_skl_download, tte_enabled, tte_code, created_by
    ) values (
      p_academic_year_id, coalesce(nullif(trim(p_title), ''), 'Pengumuman Kelulusan Kelas XII'),
      coalesce(p_school_year_label, ''), p_release_at, coalesce(p_sk_number, ''),
      p_sk_date, coalesce(p_skl_number_prefix, ''), coalesce(p_headmaster_name, ''),
      coalesce(p_headmaster_nip, ''), coalesce(p_headmaster_message, ''),
      coalesce(p_conduct_notice, ''), coalesce(p_allow_skl_download, true),
      coalesce(p_tte_enabled, false), coalesce(p_tte_code, ''), v_actor
    ) returning * into v_saved;
    return v_saved;
  end if;

  select * into v_current
  from public.graduation_campaigns
  where id = p_campaign_id
  for update;
  if not found then
    raise exception 'Kampanye kelulusan tidak ditemukan.';
  end if;
  if v_current.academic_year_id <> p_academic_year_id then
    raise exception 'Tahun ajaran kampanye tidak dapat diubah.';
  end if;
  if v_current.is_published then
    raise exception 'Tarik pengumuman terlebih dahulu sebelum mengubah pengaturan kampanye.';
  end if;

  if (
    v_current.tte_enabled is distinct from coalesce(p_tte_enabled, false)
    or v_current.tte_code is distinct from coalesce(p_tte_code, '')
  ) and v_role not in ('super_admin'::public.app_role, 'kepala_sekolah'::public.app_role) then
    raise exception 'Hanya Super Admin atau Kepala Sekolah yang dapat mengatur TTE.';
  end if;

  update public.graduation_campaigns
  set title = coalesce(nullif(trim(p_title), ''), 'Pengumuman Kelulusan Kelas XII'),
      school_year_label = coalesce(p_school_year_label, ''),
      release_at = p_release_at,
      sk_number = coalesce(p_sk_number, ''),
      sk_date = p_sk_date,
      skl_number_prefix = coalesce(p_skl_number_prefix, ''),
      headmaster_name = coalesce(p_headmaster_name, ''),
      headmaster_nip = coalesce(p_headmaster_nip, ''),
      headmaster_message = coalesce(p_headmaster_message, ''),
      conduct_notice = coalesce(p_conduct_notice, ''),
      allow_skl_download = coalesce(p_allow_skl_download, true),
      tte_enabled = coalesce(p_tte_enabled, false),
      tte_code = coalesce(p_tte_code, ''),
      updated_at = now()
  where id = p_campaign_id
  returning * into v_saved;
  return v_saved;
end;
$$;

create or replace function public.publish_graduation_campaign(
  p_campaign_id uuid,
  p_is_published boolean
)
returns public.graduation_campaigns
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign public.graduation_campaigns;
  v_missing integer;
  v_missing_skl integer;
  v_saved public.graduation_campaigns;
begin
  if auth.uid() is null or not public.has_active_role(array[
    'super_admin'::public.app_role,
    'kepala_sekolah'::public.app_role
  ]) then
    raise exception 'Hanya Super Admin atau Kepala Sekolah yang dapat menerbitkan pengumuman.';
  end if;

  if p_is_published then
    select * into v_campaign
    from public.graduation_campaigns
    where id = p_campaign_id
    for update;
    if not found then
      raise exception 'Kampanye kelulusan tidak ditemukan.';
    end if;

    select count(*) into v_missing
    from public.students s
    join public.classes c on c.id = s.class_id
    where s.status = 'Active'
      and c.grade_level = 12
      and c.academic_year_id = v_campaign.academic_year_id
      and not exists (
        select 1 from public.graduation_records gr
        where gr.campaign_id = v_campaign.id
          and gr.student_id = s.id
      );
    if v_missing > 0 then
      raise exception 'Sinkronkan seluruh siswa aktif Kelas XII sebelum menerbitkan pengumuman.';
    end if;

    select count(*) into v_missing_skl
    from public.graduation_records gr
    where gr.campaign_id = v_campaign.id
      and gr.status = 'LULUS'
      and (nullif(trim(gr.skl_number), '') is null or gr.skl_issue_date is null);
    if v_missing_skl > 0 then
      raise exception 'Lengkapi nomor dan tanggal terbit SKL untuk seluruh siswa berstatus LULUS.';
    end if;
  end if;

  update public.graduation_campaigns
  set is_published = p_is_published,
      approved_by = case when p_is_published then auth.uid() else null end,
      approved_at = case when p_is_published then now() else null end,
      updated_at = now()
  where id = p_campaign_id
  returning * into v_saved;
  if not found then
    raise exception 'Kampanye kelulusan tidak ditemukan.';
  end if;
  return v_saved;
end;
$$;

create or replace function public.import_graduation_records(
  p_campaign_id uuid,
  p_records jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_id uuid;
  v_status text;
  v_score numeric;
  v_issue_date date;
  v_updated integer := 0;
  v_row_count integer;
begin
  if auth.uid() is null or not public.has_active_role(array[
    'super_admin'::public.app_role,
    'operator'::public.app_role,
    'kepala_tata_usaha'::public.app_role
  ]) then
    raise exception 'Peran Anda tidak diizinkan mengimpor nilai kelulusan.';
  end if;
  if coalesce(jsonb_typeof(p_records), 'null') <> 'array' then
    raise exception 'Data impor harus berupa daftar baris.';
  end if;
  if exists (
    select 1
    from public.graduation_campaigns campaign
    where campaign.id = p_campaign_id
      and campaign.is_published
  ) then
    raise exception 'Tarik pengumuman terlebih dahulu sebelum mengimpor nilai.';
  end if;

  for v_item in select value from jsonb_array_elements(p_records) as input_rows(value)
  loop
    if jsonb_typeof(v_item) <> 'object' or nullif(v_item ->> 'id', '') is null then
      raise exception 'Setiap baris impor harus memiliki id data kelulusan.';
    end if;
    v_id := (v_item ->> 'id')::uuid;
    v_status := v_item ->> 'status';
    if v_item ? 'status' and (v_status is null or v_status not in ('LULUS', 'TIDAK_LULUS', 'DITUNDA')) then
      raise exception 'Status impor tidak valid untuk data %.', v_id;
    end if;

    if v_item ? 'average_score' then
      v_score := nullif(v_item ->> 'average_score', '')::numeric;
      if v_score is not null and (v_score < 0 or v_score > 100) then
        raise exception 'Nilai rata-rata harus antara 0 dan 100 untuk data %.', v_id;
      end if;
    end if;

    if v_item ? 'skl_issue_date' then
      v_issue_date := nullif(v_item ->> 'skl_issue_date', '')::date;
    end if;
    if v_item ? 'grades_json' and jsonb_typeof(v_item -> 'grades_json') <> 'array' then
      raise exception 'Nilai mata pelajaran harus berupa daftar JSON untuk data %.', v_id;
    end if;

    update public.graduation_records gr
    set student_name = case when v_item ? 'student_name' then v_item ->> 'student_name' else gr.student_name end,
        birth_info = case when v_item ? 'birth_info' then v_item ->> 'birth_info' else gr.birth_info end,
        nis = case when v_item ? 'nis' then v_item ->> 'nis' else gr.nis end,
        nisn = case when v_item ? 'nisn' then v_item ->> 'nisn' else gr.nisn end,
        class_name = case when v_item ? 'class_name' then v_item ->> 'class_name' else gr.class_name end,
        program_name = case when v_item ? 'program_name' then v_item ->> 'program_name' else gr.program_name end,
        status = case when v_item ? 'status' then v_status else gr.status end,
        skl_number = case when v_item ? 'skl_number' then v_item ->> 'skl_number' else gr.skl_number end,
        skl_issue_date = case when v_item ? 'skl_issue_date' then v_issue_date else gr.skl_issue_date end,
        average_score = case when v_item ? 'average_score' then v_score else gr.average_score end,
        grades_json = case when v_item ? 'grades_json' then v_item -> 'grades_json' else gr.grades_json end,
        counseling_note = case when v_item ? 'counseling_note' then v_item ->> 'counseling_note' else gr.counseling_note end,
        updated_at = now()
    where gr.id = v_id
      and gr.campaign_id = p_campaign_id;

    get diagnostics v_row_count = row_count;
    if v_row_count <> 1 then
      raise exception 'Data kelulusan % tidak ditemukan pada kampanye ini.', v_id;
    end if;
    v_updated := v_updated + v_row_count;
  end loop;

  return v_updated;
end;
$$;

create or replace function public.get_my_graduation_portal()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := statement_timestamp();
  v_student_count integer;
  v_student public.students;
  v_class public.classes;
  v_year public.academic_years;
  v_campaign public.graduation_campaigns;
  v_record public.graduation_records;
  v_school public.school_settings;
  v_school_json jsonb;
  v_campaign_json jsonb;
  v_student_json jsonb;
  v_record_json jsonb;
  v_released boolean := false;
begin
  if v_uid is null or not public.has_active_role(array['siswa'::public.app_role]) then
    return jsonb_build_object(
      'eligible', false,
      'message', 'Pengumuman kelulusan ini khusus untuk peserta didik Kelas XII.',
      'server_now', v_now,
      'is_published', false,
      'released', false,
      'campaign', null,
      'student', null,
      'school', null,
      'record', null
    );
  end if;

  select count(*) into v_student_count
  from public.students s
  join public.classes c on c.id = s.class_id
  where s.profile_id = v_uid
    and s.status = 'Active'
    and c.grade_level = 12;

  if v_student_count <> 1 then
    return jsonb_build_object(
      'eligible', false,
      'message', case
        when v_student_count > 1 then 'Data akun siswa belum tertaut dengan satu data induk. Silakan hubungi Operator Sekolah.'
        else 'Pengumuman kelulusan ini khusus untuk peserta didik Kelas XII.'
      end,
      'server_now', v_now,
      'is_published', false,
      'released', false,
      'campaign', null,
      'student', null,
      'school', null,
      'record', null
    );
  end if;

  select s
  into v_student
  from public.students s
  join public.classes c on c.id = s.class_id
  where s.profile_id = v_uid
    and s.status = 'Active'
    and c.grade_level = 12
  limit 1;

  select c into v_class
  from public.classes c
  where c.id = v_student.class_id;

  select ay into v_year
  from public.academic_years ay
  where ay.id = v_class.academic_year_id;

  select * into v_campaign
  from public.graduation_campaigns gc
  where gc.academic_year_id = v_year.id;

  select * into v_school
  from public.school_settings ss
  where ss.id = 1;

  v_school_json := case when v_school.id is null then null else jsonb_build_object(
    'school_name', v_school.school_name,
    'npsn', coalesce(v_school.npsn, ''),
    'school_address', v_school.school_address,
    'logo_url', v_school.logo_url,
    'letterhead', v_school.letterhead,
    'logo_url_2', v_school.logo_url_2,
    'letterhead_2', v_school.letterhead_2,
    'province_logo_url', v_school.province_logo_url,
    'principal_name', v_school.principal_name,
    'principal_nip', v_school.principal_nip
  ) end;

  v_student_json := jsonb_build_object(
    'id', v_student.id,
    'full_name', v_student.full_name,
    'nis', v_student.nis,
    'nisn', v_student.nisn,
    'class_name', v_class.name,
    'birth_date', v_student.birth_date,
    'program_name', null
  );

  if v_campaign.id is null then
    return jsonb_build_object(
      'eligible', true,
      'message', 'Anda terdaftar sebagai peserta didik Kelas XII. Jadwal pengumuman belum ditetapkan.',
      'server_now', v_now,
      'is_published', false,
      'released', false,
      'campaign', null,
      'student', v_student_json,
      'school', v_school_json,
      'record', null
    );
  end if;

  v_released := v_campaign.is_published and v_now >= v_campaign.release_at;
  v_campaign_json := jsonb_build_object(
    'id', v_campaign.id,
    'academic_year_id', v_campaign.academic_year_id,
    'title', v_campaign.title,
    'school_year_label', v_campaign.school_year_label,
    'release_at', v_campaign.release_at,
    'is_published', v_campaign.is_published,
    'sk_number', v_campaign.sk_number,
    'sk_date', v_campaign.sk_date,
    'skl_number_prefix', v_campaign.skl_number_prefix,
    'headmaster_name', v_campaign.headmaster_name,
    'headmaster_nip', v_campaign.headmaster_nip,
    'headmaster_message', v_campaign.headmaster_message,
    'conduct_notice', v_campaign.conduct_notice,
    'allow_skl_download', v_campaign.allow_skl_download,
    'tte_enabled', v_campaign.tte_enabled,
    'tte_code', case when v_released then v_campaign.tte_code else '' end
  );

  if v_released then
    select * into v_record
    from public.graduation_records gr
    where gr.campaign_id = v_campaign.id
      and gr.student_id = v_student.id;

    if v_record.id is not null then
      v_record_json := jsonb_build_object(
        'id', v_record.id,
        'campaign_id', v_record.campaign_id,
        'student_id', v_record.student_id,
        'user_id', v_record.user_id,
        'student_name', v_record.student_name,
        'birth_info', v_record.birth_info,
        'nis', v_record.nis,
        'nisn', v_record.nisn,
        'class_name', v_record.class_name,
        'program_name', v_record.program_name,
        'status', v_record.status,
        'skl_number', v_record.skl_number,
        'skl_issue_date', v_record.skl_issue_date,
        'average_score', v_record.average_score,
        'grades_json', v_record.grades_json,
        'verification_token', v_record.verification_token,
        'viewed_at', v_record.viewed_at,
        'skl_downloaded_at', v_record.skl_downloaded_at,
        'counseling_note', v_record.counseling_note
      );
    end if;
  end if;

  return jsonb_build_object(
    'eligible', true,
    'message', case when v_released then 'Pengumuman telah dibuka.' else 'Pengumuman belum dibuka.' end,
    'server_now', v_now,
    'is_published', v_campaign.is_published,
    'released', v_released,
    'campaign', v_campaign_json,
    'student', v_student_json,
    'school', v_school_json,
    'record', v_record_json
  );
end;
$$;

create or replace function public.get_my_graduation_gate()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_portal jsonb := public.get_my_graduation_portal();
  v_campaign jsonb := v_portal -> 'campaign';
begin
  return jsonb_build_object(
    'eligible', coalesce((v_portal ->> 'eligible')::boolean, false),
    'campaign_id', v_campaign -> 'id',
    'title', v_campaign -> 'title',
    'release_at', v_campaign -> 'release_at',
    'server_now', v_portal -> 'server_now',
    'is_published', coalesce((v_portal ->> 'is_published')::boolean, false),
    'message', v_portal -> 'message'
  );
end;
$$;

create or replace function public.mark_graduation_viewed()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student_id uuid;
  v_student_count integer;
  v_viewed_at timestamptz;
begin
  if auth.uid() is null or not public.has_active_role(array['siswa'::public.app_role]) then
    raise exception 'Sesi siswa tidak valid.';
  end if;

  select count(*) into v_student_count
  from public.students s
  join public.classes c on c.id = s.class_id
  where s.profile_id = auth.uid()
    and s.status = 'Active'
    and c.grade_level = 12;
  if v_student_count <> 1 then
    raise exception 'Data siswa Kelas XII belum tertaut dengan tepat satu akun.';
  end if;

  select s.id into v_student_id
  from public.students s
  join public.classes c on c.id = s.class_id
  where s.profile_id = auth.uid()
    and s.status = 'Active'
    and c.grade_level = 12
  limit 1;

  update public.graduation_records gr
  set viewed_at = coalesce(gr.viewed_at, now()),
      updated_at = now()
  from public.students s
  join public.classes c on c.id = s.class_id
  cross join public.graduation_campaigns gc
  where gr.student_id = v_student_id
    and gr.campaign_id = gc.id
    and s.id = v_student_id
    and s.profile_id = auth.uid()
    and s.status = 'Active'
    and c.grade_level = 12
    and c.academic_year_id = gc.academic_year_id
    and gc.is_published
    and now() >= gc.release_at
  returning gr.viewed_at into v_viewed_at;

  if v_viewed_at is null then
    raise exception 'Pengumuman belum dibuka atau data siswa belum tersedia.';
  end if;
  return v_viewed_at;
end;
$$;

create or replace function public.mark_skl_downloaded()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student_id uuid;
  v_student_count integer;
  v_downloaded_at timestamptz;
begin
  if auth.uid() is null or not public.has_active_role(array['siswa'::public.app_role]) then
    raise exception 'Sesi siswa tidak valid.';
  end if;

  select count(*) into v_student_count
  from public.students s
  join public.classes c on c.id = s.class_id
  where s.profile_id = auth.uid()
    and s.status = 'Active'
    and c.grade_level = 12;
  if v_student_count <> 1 then
    raise exception 'Data siswa Kelas XII belum tertaut dengan tepat satu akun.';
  end if;

  select s.id into v_student_id
  from public.students s
  join public.classes c on c.id = s.class_id
  where s.profile_id = auth.uid()
    and s.status = 'Active'
    and c.grade_level = 12
  limit 1;

  update public.graduation_records gr
  set skl_downloaded_at = now(),
      updated_at = now()
  from public.students s
  join public.classes c on c.id = s.class_id
  cross join public.graduation_campaigns gc
  where gr.student_id = v_student_id
    and gr.campaign_id = gc.id
    and s.id = v_student_id
    and s.profile_id = auth.uid()
    and s.status = 'Active'
    and c.grade_level = 12
    and c.academic_year_id = gc.academic_year_id
    and gc.is_published
    and gc.allow_skl_download
    and gr.status = 'LULUS'
    and nullif(trim(gr.skl_number), '') is not null
    and gr.skl_issue_date is not null
    and now() >= gc.release_at
  returning gr.skl_downloaded_at into v_downloaded_at;

  if v_downloaded_at is null then
    raise exception 'SKL belum dapat diunduh atau data siswa belum tersedia.';
  end if;
  return v_downloaded_at;
end;
$$;

create or replace function public.verify_skl_qr(p_token uuid)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select case
    when gc.id is not null
      and gc.is_published
      and now() >= gc.release_at
      and gr.status = 'LULUS'
      and nullif(trim(gr.skl_number), '') is not null
      and gr.skl_issue_date is not null then
      jsonb_build_object(
        'valid', true,
        'student_name', gr.student_name,
        'nisn', gr.nisn,
        'skl_number', gr.skl_number,
        'status', gr.status,
        'skl_issue_date', gr.skl_issue_date
      )
    else jsonb_build_object('valid', false)
  end
  from (select 1) seed
  left join public.graduation_records gr on gr.verification_token = p_token
  left join public.graduation_campaigns gc on gc.id = gr.campaign_id;
$$;

revoke all on function public.save_graduation_campaign(uuid, uuid, text, text, timestamptz, text, date, text, text, text, text, text, boolean, boolean, text) from public, anon;
revoke all on function public.publish_graduation_campaign(uuid, boolean) from public, anon;
revoke all on function public.import_graduation_records(uuid, jsonb) from public, anon;
revoke all on function public.get_my_graduation_portal() from public, anon;
revoke all on function public.get_my_graduation_gate() from public, anon;
revoke all on function public.mark_graduation_viewed() from public, anon;
revoke all on function public.mark_skl_downloaded() from public, anon;
revoke all on function public.verify_skl_qr(uuid) from public;

grant execute on function public.save_graduation_campaign(uuid, uuid, text, text, timestamptz, text, date, text, text, text, text, text, boolean, boolean, text) to authenticated;
grant execute on function public.publish_graduation_campaign(uuid, boolean) to authenticated;
grant execute on function public.import_graduation_records(uuid, jsonb) to authenticated;
grant execute on function public.get_my_graduation_portal() to authenticated;
grant execute on function public.get_my_graduation_gate() to authenticated;
grant execute on function public.mark_graduation_viewed() to authenticated;
grant execute on function public.mark_skl_downloaded() to authenticated;
grant execute on function public.verify_skl_qr(uuid) to anon, authenticated;

insert into public.app_module_settings (module_key, label, route_key, is_enabled)
select 'kelulusan', 'Pengumuman Kelulusan', 'Pengumuman Kelulusan', true
where not exists (
  select 1
  from public.app_module_settings existing
  where regexp_replace(lower(coalesce(existing.route_key, existing.label, existing.module_key)), '[^a-z0-9]', '', 'g')
    = regexp_replace(lower('Pengumuman Kelulusan'), '[^a-z0-9]', '', 'g')
);

commit;
