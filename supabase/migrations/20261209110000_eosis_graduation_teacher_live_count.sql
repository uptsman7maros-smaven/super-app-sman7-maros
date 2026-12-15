create table if not exists public.eosis_teacher_voters (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles(id) on delete set null,
  nip text,
  full_name text not null,
  eligible boolean not null default true,
  status_memilih boolean not null default false,
  waktu_memilih timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists eosis_teacher_voters_profile_id_key
  on public.eosis_teacher_voters (profile_id)
  where profile_id is not null;

alter table public.eosis_teacher_voters enable row level security;
revoke all on table public.eosis_teacher_voters from public, anon, authenticated;

alter table public.suara
  alter column siswa_id drop not null;

alter table public.suara
  add column if not exists teacher_voter_id uuid
  references public.eosis_teacher_voters(id) on delete restrict;

do $migration$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.suara'::regclass
      and conname = 'suara_exactly_one_voter_check'
  ) then
    alter table public.suara
      add constraint suara_exactly_one_voter_check
      check (
        (siswa_id is not null and teacher_voter_id is null)
        or (siswa_id is null and teacher_voter_id is not null)
      );
  end if;
end;
$migration$;

create unique index if not exists suara_teacher_voter_id_key
  on public.suara (teacher_voter_id)
  where teacher_voter_id is not null;

create or replace function public.eosis_sync_voters_from_datainduk()
returns json
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_active_year_count integer;
  v_source_count integer;
  v_created integer;
  v_processed integer;
  v_ineligible integer;
  v_teacher_processed integer;
  v_teacher_eligible integer;
begin
  if not public.eosis_admin_call('', '') then
    raise exception 'Sesi pengelola eOSIS tidak valid.';
  end if;

  select count(*) into v_active_year_count
  from public.academic_years
  where is_active = true;

  if v_active_year_count = 0 then
    raise exception 'Tahun ajaran aktif belum ditentukan di Data Induk.';
  end if;

  if v_active_year_count > 1 then
    raise exception 'Terdapat lebih dari satu tahun ajaran aktif di Data Induk.';
  end if;

  select count(*) into v_source_count
  from public.students student
  join public.classes class on class.id = student.class_id
  join public.academic_years academic_year on academic_year.id = class.academic_year_id
  where academic_year.is_active = true
    and student.status = 'Active'
    and nullif(btrim(student.nisn), '') is not null
    and nullif(btrim(class.name), '') is not null;

  if v_source_count = 0 then
    raise exception 'Tidak ditemukan siswa Active pada kelas tahun ajaran aktif. Data pemilih eOSIS tidak diubah.';
  end if;

  insert into public.kelas (nama_kelas)
  select distinct btrim(class.name)
  from public.students student
  join public.classes class on class.id = student.class_id
  join public.academic_years academic_year on academic_year.id = class.academic_year_id
  where academic_year.is_active = true
    and student.status = 'Active'
    and nullif(btrim(student.nisn), '') is not null
    and nullif(btrim(class.name), '') is not null
  on conflict (nama_kelas) do nothing;

  select count(*) into v_created
  from public.students student
  join public.classes class on class.id = student.class_id
  join public.academic_years academic_year on academic_year.id = class.academic_year_id
  where academic_year.is_active = true
    and student.status = 'Active'
    and nullif(btrim(student.nisn), '') is not null
    and nullif(btrim(class.name), '') is not null
    and not exists (
      select 1
      from public.graduation_records record
      where record.student_id = student.id
        and record.status = 'LULUS'
    )
    and not exists (
      select 1
      from public.siswa voter
      where voter.nisn = btrim(student.nisn)
    );

  update public.siswa
  set eosis_eligible = false
  where datainduk_student_id is not null
    and eosis_eligible = true;

  insert into public.siswa (
    nisn,
    nama,
    tgl_lahir,
    kelas_id,
    jenis_kelamin,
    status_memilih,
    waktu_memilih,
    eosis_eligible,
    datainduk_student_id
  )
  select btrim(student.nisn),
         student.full_name,
         student.birth_date,
         voter_class.id,
         student.gender,
         false,
         null,
         true,
         student.id
  from public.students student
  join public.classes class on class.id = student.class_id
  join public.academic_years academic_year on academic_year.id = class.academic_year_id
  join public.kelas voter_class on voter_class.nama_kelas = btrim(class.name)
  where academic_year.is_active = true
    and student.status = 'Active'
    and nullif(btrim(student.nisn), '') is not null
    and nullif(btrim(class.name), '') is not null
    and not exists (
      select 1
      from public.graduation_records record
      where record.student_id = student.id
        and record.status = 'LULUS'
    )
  on conflict (nisn) do update
  set nama = excluded.nama,
      tgl_lahir = excluded.tgl_lahir,
      kelas_id = excluded.kelas_id,
      jenis_kelamin = excluded.jenis_kelamin,
      eosis_eligible = true,
      datainduk_student_id = excluded.datainduk_student_id;

  get diagnostics v_processed = row_count;

  select count(*) into v_ineligible
  from public.siswa
  where eosis_eligible = false;

  update public.eosis_teacher_voters
  set eligible = false,
      updated_at = pg_catalog.now()
  where eligible = true;

  insert into public.eosis_teacher_voters (profile_id, nip, full_name, eligible)
  select teacher.profile_id,
         nullif(btrim(teacher.nip), ''),
         teacher.full_name,
         true
  from (
    select distinct on (profile.id)
      profile.id as profile_id,
      master_teacher.nip,
      master_teacher.full_name
    from public.profiles profile
    join public.teachers master_teacher on master_teacher.profile_id = profile.id
    where profile.status::text = 'active'
      and profile.role::text in ('guru', 'guru_bk')
    order by profile.id, master_teacher.full_name, master_teacher.nip
  ) teacher
  on conflict (profile_id) where profile_id is not null do update
  set nip = excluded.nip,
      full_name = excluded.full_name,
      eligible = true,
      updated_at = pg_catalog.now();

  get diagnostics v_teacher_processed = row_count;

  select count(*) into v_teacher_eligible
  from public.eosis_teacher_voters
  where eligible = true and profile_id is not null;

  return json_build_object(
    'processed', v_processed,
    'created', v_created,
    'updated', v_processed - v_created,
    'ineligible', v_ineligible,
    'guru_processed', v_teacher_processed,
    'guru_eligible', v_teacher_eligible
  );
end;
$function$;

create or replace function public.eosis_current_student()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_profile_role text;
  v_voter json;
begin
  if auth.uid() is null then
    raise exception 'Masuk ke Super App dengan akun siswa atau guru untuk melanjutkan.';
  end if;

  select profile.role::text
  into v_profile_role
  from public.profiles profile
  where profile.id = auth.uid()
    and profile.status::text = 'active';

  if v_profile_role = 'siswa' then
    select json_build_object(
      'voter_type', 'siswa',
      'nisn', voter.nisn,
      'nama', voter.nama,
      'nama_kelas', class.nama_kelas,
      'status_memilih', voter.status_memilih
    )
    into v_voter
    from public.profiles profile
    join public.siswa voter
      on voter.nisn = profile.username
      or voter.datainduk_student_id in (
        select student.id
        from public.students student
        where student.profile_id = profile.id
      )
    left join public.kelas class on class.id = voter.kelas_id
    where profile.id = auth.uid()
      and profile.status::text = 'active'
      and voter.eosis_eligible = true
    order by case when voter.datainduk_student_id is not null then 0 else 1 end
    limit 1;
  elsif v_profile_role in ('guru', 'guru_bk') then
    select json_build_object(
      'voter_type', 'guru',
      'nip', teacher_voter.nip,
      'nama', teacher_voter.full_name,
      'nama_kelas', 'Guru',
      'status_memilih', teacher_voter.status_memilih
    )
    into v_voter
    from public.eosis_teacher_voters teacher_voter
    where teacher_voter.profile_id = auth.uid()
      and teacher_voter.eligible = true;
  end if;

  if v_voter is null then
    raise exception 'Akun ini tidak terdaftar sebagai pemilih aktif di eOSIS. Pastikan Data Induk telah disinkronkan.';
  end if;

  return v_voter;
end;
$function$;

create or replace function public.eosis_cast_vote(p_kandidat_id bigint)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_profile_role text;
  v_student public.siswa%rowtype;
  v_teacher_voter public.eosis_teacher_voters%rowtype;
  v_teacher_voter_id uuid;
  v_voting_active boolean;
begin
  if auth.uid() is null then
    raise exception 'Masuk ke Super App dengan akun siswa atau guru untuk memberikan suara.';
  end if;

  select profile.role::text
  into v_profile_role
  from public.profiles profile
  where profile.id = auth.uid()
    and profile.status::text = 'active';

  if v_profile_role = 'siswa' then
    select voter.*
    into v_student
    from public.profiles profile
    join public.siswa voter
      on voter.nisn = profile.username
      or voter.datainduk_student_id in (
        select student.id
        from public.students student
        where student.profile_id = profile.id
      )
    where profile.id = auth.uid()
      and profile.status::text = 'active'
      and voter.eosis_eligible = true
    order by case when voter.datainduk_student_id is not null then 0 else 1 end
    limit 1
    for update of voter;

    if not found then
      raise exception 'Akun ini tidak terdaftar sebagai pemilih aktif di Data Induk untuk tahun ajaran aktif.';
    end if;

    if v_student.status_memilih then
      raise exception 'Hak suara sudah digunakan.';
    end if;
  elsif v_profile_role in ('guru', 'guru_bk') then
    select teacher_voter.*
    into v_teacher_voter
    from public.eosis_teacher_voters teacher_voter
    where teacher_voter.profile_id = auth.uid()
      and teacher_voter.eligible = true
    for update;

    if not found then
      raise exception 'Akun guru belum terdaftar sebagai pemilih. Minta administrator menyinkronkan data pemilih eOSIS.';
    end if;

    if v_teacher_voter.status_memilih then
      raise exception 'Hak suara sudah digunakan.';
    end if;
    v_teacher_voter_id := v_teacher_voter.id;
  else
    raise exception 'Hak suara eOSIS hanya tersedia bagi siswa dan guru aktif.';
  end if;

  select coalesce(settings.pemilihan_aktif, false)
  into v_voting_active
  from public.pengaturan settings
  order by settings.id
  limit 1;

  if not coalesce(v_voting_active, false) then
    raise exception 'Pemilihan sedang ditutup.';
  end if;

  if not exists (
    select 1 from public.kandidat candidate where candidate.id = p_kandidat_id
  ) then
    raise exception 'Kandidat tidak ditemukan.';
  end if;

  insert into public.suara (kandidat_id, siswa_id, teacher_voter_id)
  values (
    p_kandidat_id,
    case when v_profile_role = 'siswa' then v_student.id else null end,
    v_teacher_voter_id
  );

  if v_profile_role = 'siswa' then
    update public.siswa
    set status_memilih = true,
        waktu_memilih = pg_catalog.now()
    where id = v_student.id;
  else
    update public.eosis_teacher_voters
    set status_memilih = true,
        waktu_memilih = pg_catalog.now(),
        updated_at = pg_catalog.now()
    where id = v_teacher_voter_id;
  end if;

  update public.kandidat
  set total_suara = total_suara + 1
  where id = p_kandidat_id;

  return true;
end;
$function$;

create or replace function public.eosis_update_voter_v3(
  p_voter_id bigint,
  p_nama text,
  p_kelas_id bigint,
  p_tgl_lahir date,
  p_jenis_kelamin text
)
returns json
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_result json;
begin
  if not public.eosis_has_admin_access() then
    raise exception 'Hanya Administrator atau anggota KPU yang ditetapkan dapat mengubah data pemilih.';
  end if;

  if p_voter_id is null
    or nullif(btrim(p_nama), '') is null
    or length(btrim(p_nama)) > 150
    or (p_jenis_kelamin is not null and length(p_jenis_kelamin) > 40)
  then
    raise exception 'Data pemilih tidak valid.';
  end if;

  if p_kelas_id is not null and not exists (
    select 1 from public.kelas class where class.id = p_kelas_id
  ) then
    raise exception 'Kelas pemilih tidak ditemukan.';
  end if;

  update public.siswa voter
  set nama = btrim(p_nama),
      kelas_id = p_kelas_id,
      tgl_lahir = p_tgl_lahir,
      jenis_kelamin = nullif(btrim(p_jenis_kelamin), '')
  where voter.id = p_voter_id
    and voter.eosis_eligible = true
  returning json_build_object(
    'id', voter.id,
    'nisn', voter.nisn,
    'nama', voter.nama,
    'kelas_id', voter.kelas_id,
    'nama_kelas', (select class.nama_kelas from public.kelas class where class.id = voter.kelas_id),
    'tgl_lahir', voter.tgl_lahir,
    'jenis_kelamin', voter.jenis_kelamin,
    'status_memilih', voter.status_memilih,
    'waktu_memilih', voter.waktu_memilih
  ) into v_result;

  if v_result is null then
    raise exception 'Pemilih aktif tidak ditemukan.';
  end if;

  return v_result;
end;
$function$;

create or replace function public.get_voter_registry_page_v3(
  p_username text,
  p_password text,
  p_page integer,
  p_page_size integer
)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_total bigint;
  v_page integer;
  v_page_size integer;
  v_page_count integer;
  v_rows json;
begin
  if not public.eosis_admin_call(p_username, p_password) then
    raise exception 'Sesi pengelola eOSIS tidak valid.';
  end if;

  select count(*) into v_total
  from public.siswa voter
  where voter.eosis_eligible = true;

  v_page_size := least(greatest(coalesce(p_page_size, 100), 1), 100);
  v_page_count := greatest(ceil(v_total::numeric / v_page_size)::integer, 1);
  v_page := least(greatest(coalesce(p_page, 1), 1), v_page_count);

  select coalesce(
    json_agg(
      json_build_object(
        'id', page.id,
        'nisn', page.nisn,
        'nama', page.nama,
        'kelas_id', page.kelas_id,
        'nama_kelas', page.nama_kelas,
        'tgl_lahir', page.tgl_lahir,
        'jenis_kelamin', page.jenis_kelamin,
        'status_memilih', page.status_memilih,
        'waktu_memilih', page.waktu_memilih
      )
      order by page.nama_kelas nulls last, page.nama, page.nisn
    ),
    '[]'::json
  )
  into v_rows
  from (
    select voter.id,
           voter.nisn,
           voter.nama,
           voter.kelas_id,
           class.nama_kelas,
           voter.tgl_lahir,
           voter.jenis_kelamin,
           voter.status_memilih,
           voter.waktu_memilih
    from public.siswa voter
    left join public.kelas class on class.id = voter.kelas_id
    where voter.eosis_eligible = true
    order by class.nama_kelas nulls last, voter.nama, voter.nisn
    limit v_page_size
    offset (v_page - 1) * v_page_size
  ) page;

  return json_build_object(
    'total_count', v_total,
    'page', v_page,
    'page_size', v_page_size,
    'page_count', v_page_count,
    'rows', v_rows
  );
end;
$function$;

create or replace function public.get_public_eosis_live_count()
returns json
language sql
stable
security definer
set search_path = ''
as $function$
  select json_build_object(
    'pemilihan_aktif',
    coalesce((select settings.pemilihan_aktif from public.pengaturan settings order by settings.id limit 1), false),
    'total_suara',
    (select count(*) from public.suara),
    'checked_at',
    pg_catalog.now(),
    'candidates',
    coalesce(
      (
        select json_agg(
          json_build_object(
            'no_urut', candidate.no_urut,
            'nama_ketua', candidate.nama_ketua,
            'nama_wakil', candidate.nama_wakil,
            'total_suara', candidate.total_suara
          )
          order by candidate.no_urut
        )
        from public.kandidat candidate
      ),
      '[]'::json
    )
  );
$function$;

revoke all on function public.eosis_current_student() from public, anon, authenticated;
grant execute on function public.eosis_current_student() to authenticated;

revoke all on function public.eosis_cast_vote(bigint) from public, anon, authenticated;
grant execute on function public.eosis_cast_vote(bigint) to authenticated;

revoke all on function public.eosis_sync_voters_from_datainduk() from public, anon, authenticated;
grant execute on function public.eosis_sync_voters_from_datainduk() to authenticated;

revoke all on function public.eosis_update_voter_v3(bigint, text, bigint, date, text) from public, anon, authenticated;
grant execute on function public.eosis_update_voter_v3(bigint, text, bigint, date, text) to authenticated;

revoke all on function public.get_voter_registry_page_v3(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.get_voter_registry_page_v3(text, text, integer, integer) to authenticated;

revoke all on function public.get_public_eosis_live_count() from public, anon, authenticated;
grant execute on function public.get_public_eosis_live_count() to anon, authenticated;

notify pgrst, 'reload schema';
