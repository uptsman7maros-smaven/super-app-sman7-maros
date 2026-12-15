begin;

alter table public.attendance_schedule_settings
  add column if not exists teacher_late_tolerance_minutes smallint not null default 10,
  add column if not exists teacher_absent_after time not null default '13:00';

alter table public.attendance_schedule_settings
  alter column teacher_late_tolerance_minutes set default 10,
  alter column teacher_absent_after set default '13:00',
  alter column arrival_ontime_until set default '07:45',
  alter column arrival_absent_at set default '09:00';

do $migration$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'attendance_schedule_settings_teacher_tolerance_range'
      and conrelid = 'public.attendance_schedule_settings'::regclass
  ) then
    alter table public.attendance_schedule_settings
      add constraint attendance_schedule_settings_teacher_tolerance_range
      check (teacher_late_tolerance_minutes between 0 and 180);
  end if;
end;
$migration$;

update public.attendance_schedule_settings
set arrival_ontime_until = case
      when arrival_ontime_until = '07:30' then '07:45'
      else arrival_ontime_until
    end,
    arrival_absent_at = case
      when arrival_absent_at = '10:00' then '09:00'
      else arrival_absent_at
    end,
    updated_at = clock_timestamp()
where id = 1
  and (arrival_ontime_until = '07:30' or arrival_absent_at = '10:00');

create table if not exists public.attendance_teacher_work_schedules (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  weekday smallint not null check (weekday between 1 and 5),
  start_time time not null,
  subject text not null check (length(btrim(subject)) between 1 and 120),
  created_at timestamptz not null default clock_timestamp()
);

create unique index if not exists attendance_teacher_work_schedules_unique
  on public.attendance_teacher_work_schedules (
    teacher_id,
    weekday,
    start_time,
    lower(btrim(subject))
  );

create index if not exists attendance_teacher_work_schedules_teacher_day_idx
  on public.attendance_teacher_work_schedules (teacher_id, weekday, start_time);

alter table public.attendance_teacher_work_schedules enable row level security;
revoke all on public.attendance_teacher_work_schedules from public, anon, authenticated;
grant select, insert, update, delete on public.attendance_teacher_work_schedules to authenticated;

drop policy if exists attendance_teacher_work_schedules_admin_all
  on public.attendance_teacher_work_schedules;
create policy attendance_teacher_work_schedules_admin_all
  on public.attendance_teacher_work_schedules
  for all to authenticated
  using (public.superapp_has_active_role(array['super_admin', 'operator']::text[]))
  with check (public.superapp_has_active_role(array['super_admin', 'operator']::text[]));

create table if not exists public.attendance_absence_qr_receipts (
  id uuid primary key default gen_random_uuid(),
  attendance_record_id uuid not null
    references public.attendance_records(id) on delete cascade,
  profile_id uuid not null references auth.users(id) on delete cascade,
  attendance_date date not null,
  person_identifier text not null,
  status text not null check (status in ('izin', 'sakit')),
  token uuid not null default gen_random_uuid() unique,
  created_at timestamptz not null default clock_timestamp(),
  constraint attendance_absence_qr_receipts_record_key unique (attendance_record_id)
);

alter table public.attendance_absence_qr_receipts enable row level security;
revoke all on public.attendance_absence_qr_receipts from public, anon, authenticated;
grant all on public.attendance_absence_qr_receipts to service_role;

alter table public.attendance_records
  drop constraint if exists attendance_records_status_check;
alter table public.attendance_records
  add constraint attendance_records_status_check
  check (status in ('hadir', 'sakit', 'izin', 'terlambat', 'alpa', 'pulang'));

alter table public.attendance_staff_qr_records
  drop constraint if exists attendance_staff_qr_records_status_check;
alter table public.attendance_staff_qr_records
  add constraint attendance_staff_qr_records_status_check
  check (status in ('hadir', 'terlambat', 'alpa', 'pulang'));

create or replace function public.attendance_teacher_arrival_status(
  p_person_identifier text,
  p_server_now timestamptz
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_local_now timestamp without time zone := p_server_now at time zone 'Asia/Makassar';
  v_settings public.attendance_schedule_settings%rowtype;
  v_teacher_id uuid;
  v_start_time time;
  v_ontime_until time;
begin
  select *
    into strict v_settings
  from public.attendance_schedule_settings
  where id = 1;

  if v_local_now::time > v_settings.teacher_absent_after then
    return 'alpa';
  end if;

  select teacher.id
    into v_teacher_id
  from public.teachers teacher
  where btrim(teacher.nip) = btrim(p_person_identifier)
  order by teacher.id
  limit 1;

  if v_teacher_id is not null then
    select min(schedule.start_time)
      into v_start_time
    from public.attendance_teacher_work_schedules schedule
    where schedule.teacher_id = v_teacher_id
      and schedule.weekday = extract(isodow from v_local_now)::smallint;
  end if;

  if v_start_time is null then
    v_ontime_until := v_settings.arrival_ontime_until;
  else
    v_ontime_until := v_start_time
      + make_interval(mins => v_settings.teacher_late_tolerance_minutes::integer);
  end if;

  return case when v_local_now::time > v_ontime_until then 'terlambat' else 'hadir' end;
end;
$function$;

revoke all on function public.attendance_teacher_arrival_status(text, timestamptz)
  from public, anon, authenticated;

create or replace function public.record_my_teacher_absent_if_due()
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_local_now timestamp without time zone;
  v_role text;
  v_identifier text;
  v_name text;
  v_settings public.attendance_schedule_settings%rowtype;
begin
  if auth.uid() is null then
    return;
  end if;

  select profile.role::text
    into v_role
  from public.profiles profile
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status;

  if v_role not in ('guru', 'guru_bk') then
    return;
  end if;

  v_local_now := v_now at time zone 'Asia/Makassar';
  if not public.attendance_is_school_day(v_local_now::date) then
    return;
  end if;

  select *
    into strict v_settings
  from public.attendance_schedule_settings
  where id = 1;
  if v_local_now::time <= v_settings.teacher_absent_after then
    return;
  end if;

  select btrim(teacher.nip), btrim(teacher.full_name)
    into v_identifier, v_name
  from public.profiles profile
  join public.teachers teacher
    on teacher.profile_id = profile.id
    or (
      teacher.profile_id is null
      and btrim(teacher.nip) = btrim(profile.username)
    )
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status
    and profile.role::text in ('guru', 'guru_bk')
  order by (teacher.profile_id = profile.id) desc nulls last
  limit 1;

  if nullif(v_identifier, '') is null or nullif(v_name, '') is null then
    return;
  end if;

  insert into public.attendance_records (
    attendance_date, person_type, person_identifier, person_name, status, note, created_by
  )
  values (
    v_local_now::date, 'guru_tendik', v_identifier, v_name, 'alpa',
    'Alpa otomatis setelah batas waktu Guru yang diatur administrator.', auth.uid()
  )
  on conflict on constraint attendance_records_unique_person_day do nothing;
end;
$function$;

revoke all on function public.record_my_teacher_absent_if_due()
  from public, anon, authenticated;

create or replace function public.record_my_attendance_absence(
  p_status text,
  p_note text default null
)
returns table (token text, status text, attendance_date date)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now at time zone 'Asia/Makassar')::date;
  v_role text;
  v_person_type text;
  v_identifier text;
  v_name text;
  v_record_id uuid;
  v_token uuid;
begin
  if auth.uid() is null then
    raise exception 'Sesi login tidak tersedia.';
  end if;

  select profile.role::text
    into v_role
  from public.profiles profile
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status;

  if v_role is null or not public.superapp_has_active_role(array[
    'siswa', 'guru', 'guru_bk', 'tendik', 'staff_tata_usaha', 'tata_usaha',
    'kepala_tata_usaha', 'kepala_sekolah', 'bendahara', 'pustakawan',
    'pengelola_inventaris'
  ]::text[]) then
    raise exception 'Status Izin/Sakit hanya dapat dicatat dari akun aktif Guru, Siswa, atau Tenaga Kependidikan.';
  end if;
  if p_status is null or p_status not in ('izin', 'sakit') then
    raise exception 'Status absensi harus berupa Izin atau Sakit.';
  end if;
  if length(coalesce(p_note, '')) > 240 then
    raise exception 'Keterangan absensi maksimal 240 karakter.';
  end if;
  if not public.attendance_is_school_day(v_today) then
    raise exception 'Status Izin/Sakit hanya dapat dicatat pada hari sekolah.';
  end if;

  if v_role = 'siswa' then
    select 'siswa', btrim(student.nisn), btrim(student.full_name)
      into v_person_type, v_identifier, v_name
    from public.profiles profile
    join public.students student on btrim(student.nisn) = btrim(profile.username)
    where profile.id = auth.uid()
      and profile.status = 'active'::public.account_status
      and profile.role::text = 'siswa'
      and student.status = 'Active'
    limit 1;
  else
    select 'guru_tendik', btrim(teacher.nip), btrim(teacher.full_name)
      into v_person_type, v_identifier, v_name
    from public.profiles profile
    join public.teachers teacher
      on teacher.profile_id = profile.id
      or (
        teacher.profile_id is null
        and btrim(teacher.nip) = btrim(profile.username)
      )
    where profile.id = auth.uid()
      and profile.status = 'active'::public.account_status
      and profile.role::text = v_role
    order by (teacher.profile_id = profile.id) desc nulls last
    limit 1;
  end if;

  if nullif(v_identifier, '') is null or nullif(v_name, '') is null then
    raise exception 'Identitas akun aktif belum terhubung ke Data Induk.';
  end if;

  insert into public.attendance_records (
    attendance_date, person_type, person_identifier, person_name, status, note, created_by
  )
  values (
    v_today, v_person_type, v_identifier, v_name, p_status,
    nullif(btrim(coalesce(p_note, '')), ''), auth.uid()
  )
  on conflict on constraint attendance_records_unique_person_day
  do update set
    person_name = excluded.person_name,
    status = excluded.status,
    note = excluded.note,
    created_by = excluded.created_by,
    updated_at = v_now
  where public.attendance_records.status in ('alpa', 'izin', 'sakit')
  returning id into v_record_id;

  if v_record_id is null then
    raise exception 'Kehadiran hari ini sudah tercatat dengan status lain. Hubungi administrator jika perlu diperbaiki.';
  end if;

  insert into public.attendance_absence_qr_receipts (
    attendance_record_id, profile_id, attendance_date, person_identifier, status
  )
  values (v_record_id, auth.uid(), v_today, v_identifier, p_status)
  on conflict on constraint attendance_absence_qr_receipts_record_key
  do update set
    profile_id = excluded.profile_id,
    status = excluded.status,
    person_identifier = excluded.person_identifier,
    attendance_date = excluded.attendance_date
  returning attendance_absence_qr_receipts.token into v_token;

  return query select v_token::text, p_status, v_today;
end;
$function$;

revoke all on function public.record_my_attendance_absence(text, text)
  from public, anon;
grant execute on function public.record_my_attendance_absence(text, text)
  to authenticated;

create or replace function public.get_my_staff_attendance_qr_status_with_location(
  p_latitude double precision,
  p_longitude double precision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now at time zone 'Asia/Makassar')::date;
  v_role text;
  v_geo_status text;
  v_qrs jsonb;
begin
  if auth.uid() is null then
    raise exception 'Sesi login tidak tersedia.';
  end if;

  select profile.role::text
    into v_role
  from public.profiles profile
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status;

  if v_role is null or v_role not in (
    'guru', 'guru_bk', 'tendik', 'staff_tata_usaha', 'tata_usaha',
    'kepala_tata_usaha', 'kepala_sekolah', 'bendahara', 'pustakawan',
    'pengelola_inventaris'
  ) then
    raise exception 'QR kehadiran Guru/Tendik tidak tersedia untuk peran akun ini.';
  end if;

  perform public.record_my_teacher_absent_if_due();
  v_geo_status := public.attendance_school_geofence_status(p_latitude, p_longitude);

  if v_geo_status <> 'inside' then
    return jsonb_build_object(
      'status', v_geo_status,
      'message', case v_geo_status
        when 'location_required' then 'Aktifkan lokasi dan izinkan akses lokasi di browser untuk menampilkan QR Guru/Tendik.'
        when 'outside_geofence' then 'Anda berada di luar area sekolah. QR Kedatangan dan Kepulangan hanya tersedia di dalam radius sekolah.'
        else 'Pengaturan GPS sekolah belum lengkap atau koordinat perangkat tidak valid. Hubungi administrator.'
      end,
      'qrs', '[]'::jsonb,
      'server_now', v_now,
      'location_verified', false
    );
  end if;

  if extract(isodow from v_today) not between 1 and 5 then
    return jsonb_build_object(
      'status', 'non_school_day',
      'message', 'Absensi Guru & Tendik hanya berlaku pada hari kerja Senin-Jumat.',
      'qrs', '[]'::jsonb,
      'server_now', v_now,
      'location_verified', true
    );
  end if;

  select coalesce(
    jsonb_agg(jsonb_build_object(
      'session_type', qr.session_type,
      'token', qr.token,
      'expires_at', qr.expires_at
    )),
    '[]'::jsonb
  )
    into v_qrs
  from public.get_my_staff_attendance_qr_codes_weekday() qr;

  return jsonb_build_object(
    'status', 'active',
    'message', 'QR tersedia dan aktif sesuai jadwal sekolah.',
    'qrs', v_qrs,
    'server_now', v_now,
    'location_verified', true
  );
end;
$function$;

create or replace function public.preview_attendance_staff_qr_with_location(
  p_token text,
  p_latitude double precision,
  p_longitude double precision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now at time zone 'Asia/Makassar')::date;
  v_geo_status text;
  v_profile_role text;
  v_identifier text;
  v_preview jsonb;
begin
  v_geo_status := public.attendance_school_geofence_status(p_latitude, p_longitude);
  if v_geo_status <> 'inside' then
    return jsonb_build_object(
      'accepted', false,
      'message', case v_geo_status
        when 'location_required' then 'Aktifkan lokasi dan izinkan akses lokasi sebelum memindai QR Guru/Tendik.'
        when 'outside_geofence' then 'Anda berada di luar area sekolah. Pemindaian QR Guru/Tendik hanya dapat dilakukan di dalam radius sekolah.'
        else 'Pengaturan GPS sekolah belum lengkap atau koordinat perangkat tidak valid. Hubungi administrator.'
      end,
      'attendance_date', v_today,
      'server_now', v_now
    );
  end if;

  v_preview := public.preview_attendance_staff_qr(p_token);
  if coalesce((v_preview ->> 'accepted')::boolean, false)
    and v_preview ->> 'session_type' = 'school_arrival' then
    select profile.role::text, btrim(teacher.nip)
      into v_profile_role, v_identifier
    from public.profiles profile
    join public.teachers teacher
      on teacher.profile_id = profile.id
      or (
        teacher.profile_id is null
        and btrim(teacher.nip) = btrim(profile.username)
      )
    where profile.id = auth.uid()
      and profile.status = 'active'::public.account_status
      and profile.role::text in ('guru', 'guru_bk')
    order by (teacher.profile_id = profile.id) desc nulls last
    limit 1;

    if v_profile_role in ('guru', 'guru_bk') and v_identifier is not null then
      v_preview := v_preview || jsonb_build_object(
        'attendance_status',
        public.attendance_teacher_arrival_status(v_identifier, v_now)
      );
    end if;
  end if;

  return v_preview;
end;
$function$;

create or replace function public.submit_attendance_staff_qr_weekday_v2_with_location(
  p_token text,
  p_latitude double precision,
  p_longitude double precision
)
returns table (
  accepted boolean,
  message text,
  session_type text,
  subject text,
  class_name text,
  attendance_status text,
  attendance_date date,
  already_recorded boolean,
  qr_record_id uuid
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_geo_status text;
  v_result record;
  v_status text;
  v_role text;
  v_identifier text;
  v_now timestamptz := clock_timestamp();
begin
  v_geo_status := public.attendance_school_geofence_status(p_latitude, p_longitude);
  if v_geo_status <> 'inside' then
    return query select
      false,
      case v_geo_status
        when 'location_required' then 'Aktifkan lokasi dan izinkan akses lokasi sebelum menyimpan QR Guru/Tendik.'
        when 'outside_geofence' then 'Anda berada di luar area sekolah. Penyimpanan QR Guru/Tendik hanya dapat dilakukan di dalam radius sekolah.'
        else 'Pengaturan GPS sekolah belum lengkap atau koordinat perangkat tidak valid. Hubungi administrator.'
      end::text,
      null::text,
      null::text,
      null::text,
      'hadir'::text,
      (v_now at time zone 'Asia/Makassar')::date,
      false,
      null::uuid;
    return;
  end if;

  select *
    into v_result
  from public.submit_attendance_staff_qr_weekday_v2(p_token);

  v_status := v_result.attendance_status;
  if coalesce(v_result.accepted, false)
    and v_result.session_type = 'school_arrival' then
    select profile.role::text, btrim(teacher.nip)
      into v_role, v_identifier
    from public.profiles profile
    join public.teachers teacher
      on teacher.profile_id = profile.id
      or (
        teacher.profile_id is null
        and btrim(teacher.nip) = btrim(profile.username)
      )
    where profile.id = auth.uid()
      and profile.status = 'active'::public.account_status
    order by (teacher.profile_id = profile.id) desc nulls last
    limit 1;

    if v_role in ('guru', 'guru_bk') and v_identifier is not null then
      v_status := public.attendance_teacher_arrival_status(v_identifier, v_now);
      update public.attendance_staff_qr_records
      set status = v_status
      where id = v_result.qr_record_id;
    end if;
  elsif coalesce(v_result.accepted, false)
    and v_result.session_type = 'school_departure' then
    v_status := 'pulang';
  end if;

  if coalesce(v_result.accepted, false) and v_result.session_type in ('school_arrival', 'school_departure') then
    update public.attendance_records
    set status = v_status,
        note = case
          when v_result.session_type = 'school_departure'
            then 'Kepulangan dicatat melalui QR Guru/Tendik.'
          when v_status = 'alpa'
            then 'Alpa otomatis setelah batas waktu Guru yang diatur administrator.'
          else 'Kehadiran dicatat melalui QR Guru/Tendik.'
        end,
        updated_at = v_now
    where attendance_date = v_result.attendance_date
      and person_type = 'guru_tendik'
      and person_identifier = (
        select btrim(teacher.nip)
        from public.profiles profile
        join public.teachers teacher
          on teacher.profile_id = profile.id
          or (
            teacher.profile_id is null
            and btrim(teacher.nip) = btrim(profile.username)
          )
        where profile.id = auth.uid()
          and profile.status = 'active'::public.account_status
        order by (teacher.profile_id = profile.id) desc nulls last
        limit 1
      );
  end if;

  return query select
    v_result.accepted,
    v_result.message,
    v_result.session_type,
    v_result.subject,
    v_result.class_name,
    v_status,
    v_result.attendance_date,
    v_result.already_recorded,
    v_result.qr_record_id;
end;
$function$;

revoke all on function public.get_my_staff_attendance_qr_codes()
  from public, anon, authenticated;
revoke all on function public.get_my_staff_attendance_qr_codes_weekday()
  from public, anon, authenticated;
revoke all on function public.preview_attendance_staff_qr(text)
  from public, anon, authenticated;
revoke all on function public.submit_attendance_staff_qr(text)
  from public, anon, authenticated;
revoke all on function public.submit_attendance_staff_qr_v2(text)
  from public, anon, authenticated;
revoke all on function public.submit_attendance_staff_qr_weekday_v2(text)
  from public, anon, authenticated;
revoke all on function public.get_my_staff_attendance_qr_status_with_location(double precision, double precision)
  from public, anon;
revoke all on function public.preview_attendance_staff_qr_with_location(text, double precision, double precision)
  from public, anon;
revoke all on function public.submit_attendance_staff_qr_weekday_v2_with_location(text, double precision, double precision)
  from public, anon;

grant execute on function public.get_my_staff_attendance_qr_status_with_location(double precision, double precision)
  to authenticated;
grant execute on function public.preview_attendance_staff_qr_with_location(text, double precision, double precision)
  to authenticated;
grant execute on function public.submit_attendance_staff_qr_weekday_v2_with_location(text, double precision, double precision)
  to authenticated;

notify pgrst, 'reload schema';
commit;
