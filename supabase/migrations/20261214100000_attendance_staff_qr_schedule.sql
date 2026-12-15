alter table public.attendance_schedule_settings
  add column if not exists staff_qr_mode text not null default 'automatic',
  add column if not exists staff_arrival_qr_start time not null default '06:30',
  add column if not exists staff_arrival_qr_end time not null default '13:00',
  add column if not exists staff_departure_qr_start time not null default '14:00',
  add column if not exists staff_departure_qr_end time not null default '23:59',
  add column if not exists staff_arrival_qr_manual_enabled boolean not null default false,
  add column if not exists staff_departure_qr_manual_enabled boolean not null default false;

do $migration$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'attendance_schedule_settings_staff_qr_mode_check'
      and conrelid = 'public.attendance_schedule_settings'::regclass
  ) then
    alter table public.attendance_schedule_settings
      add constraint attendance_schedule_settings_staff_qr_mode_check
      check (staff_qr_mode in ('automatic', 'manual'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'attendance_schedule_settings_staff_arrival_qr_order'
      and conrelid = 'public.attendance_schedule_settings'::regclass
  ) then
    alter table public.attendance_schedule_settings
      add constraint attendance_schedule_settings_staff_arrival_qr_order
      check (staff_arrival_qr_start < staff_arrival_qr_end);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'attendance_schedule_settings_staff_departure_qr_order'
      and conrelid = 'public.attendance_schedule_settings'::regclass
  ) then
    alter table public.attendance_schedule_settings
      add constraint attendance_schedule_settings_staff_departure_qr_order
      check (staff_departure_qr_start < staff_departure_qr_end);
  end if;
end;
$migration$;

create table if not exists public.attendance_staff_qr_sessions (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  session_type text not null
    check (session_type in ('school_arrival', 'school_departure')),
  attendance_date date not null,
  expires_at timestamptz not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  is_active boolean not null default true,
  constraint attendance_staff_qr_sessions_date_type_key
    unique (attendance_date, session_type)
);

create index if not exists attendance_staff_qr_sessions_active_date_idx
  on public.attendance_staff_qr_sessions (attendance_date, session_type)
  where is_active;

create table if not exists public.attendance_staff_qr_records (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null
    references public.attendance_staff_qr_sessions(id) on delete cascade,
  attendance_date date not null,
  session_type text not null
    check (session_type in ('school_arrival', 'school_departure')),
  person_identifier text not null,
  person_name text not null,
  person_role text not null,
  status text not null check (status in ('hadir', 'pulang')),
  scanned_by uuid not null references auth.users(id) on delete restrict,
  scanned_at timestamptz not null default now(),
  constraint attendance_staff_qr_records_session_person_key
    unique (session_id, person_identifier)
);

create index if not exists attendance_staff_qr_records_date_idx
  on public.attendance_staff_qr_records (attendance_date, scanned_at desc);

alter table public.attendance_staff_qr_sessions enable row level security;
alter table public.attendance_staff_qr_records enable row level security;
revoke all on public.attendance_staff_qr_sessions from public, anon, authenticated;
revoke all on public.attendance_staff_qr_records from public, anon, authenticated;
grant all on public.attendance_staff_qr_sessions to service_role;
grant all on public.attendance_staff_qr_records to service_role;

create or replace function public.get_my_attendance_identity()
returns table (
  person_type text,
  person_identifier text,
  person_name text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    'siswa'::text,
    btrim(student.nisn)::text,
    student.full_name::text
  from public.profiles profile
  join public.students student on btrim(student.nisn) = btrim(profile.username)
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status
    and profile.role::text = 'siswa'

  union all

  select
    'guru_tendik'::text,
    btrim(teacher.nip)::text,
    teacher.full_name::text
  from public.profiles profile
  join public.teachers teacher
    on teacher.profile_id = profile.id
    or (
      teacher.profile_id is null
      and btrim(profile.username) = btrim(teacher.nip)
      and profile.role::text in (
        'guru', 'guru_bk', 'tendik', 'staff_tata_usaha', 'tata_usaha',
        'kepala_tata_usaha', 'kepala_sekolah', 'bendahara', 'pustakawan',
        'pengelola_inventaris'
      )
    )
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status
    and profile.role::text in (
      'guru', 'guru_bk', 'tendik', 'staff_tata_usaha', 'tata_usaha',
      'kepala_tata_usaha', 'kepala_sekolah', 'bendahara', 'pustakawan',
      'pengelola_inventaris'
    );
$function$;

create or replace function public.attendance_self_identity_matches(
  p_person_type text,
  p_person_identifier text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select exists (
    select 1
    from public.profiles profile
    where profile.id = auth.uid()
      and profile.status = 'active'::public.account_status
      and (
        (
          profile.role::text = 'siswa'
          and p_person_type = 'siswa'
          and btrim(profile.username) = btrim(p_person_identifier)
        )
        or (
          p_person_type = 'guru_tendik'
          and profile.role::text in (
            'guru', 'guru_bk', 'tendik', 'staff_tata_usaha', 'tata_usaha',
            'kepala_tata_usaha', 'kepala_sekolah', 'bendahara', 'pustakawan',
            'pengelola_inventaris'
          )
          and exists (
            select 1
            from public.teachers teacher
            where btrim(teacher.nip) = btrim(p_person_identifier)
              and (
                teacher.profile_id = profile.id
                or (
                  teacher.profile_id is null
                  and btrim(profile.username) = btrim(teacher.nip)
                )
              )
          )
        )
      )
  );
$function$;

create or replace function public.attendance_self_identity_matches_v2(
  p_person_type text,
  p_person_identifier text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select public.attendance_self_identity_matches(p_person_type, p_person_identifier);
$function$;

revoke all on function public.get_my_attendance_identity()
  from public, anon, authenticated;
grant execute on function public.get_my_attendance_identity()
  to authenticated;
revoke all on function public.attendance_self_identity_matches(text, text)
  from public, anon;
grant execute on function public.attendance_self_identity_matches(text, text)
  to authenticated;
revoke all on function public.attendance_self_identity_matches_v2(text, text)
  from public, anon, authenticated;
grant execute on function public.attendance_self_identity_matches_v2(text, text)
  to authenticated;

create or replace function public.get_staff_attendance_qr_state()
returns table (
  staff_qr_mode text,
  arrival_start time,
  arrival_end time,
  departure_start time,
  departure_end time,
  arrival_manual_enabled boolean,
  departure_manual_enabled boolean,
  arrival_token text,
  departure_token text,
  server_now timestamptz
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_is_admin boolean;
  v_today date;
  v_day_end timestamptz;
  v_now timestamptz := clock_timestamp();
  v_settings public.attendance_schedule_settings%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sesi login tidak tersedia.';
  end if;

  select profile.role::text
    into v_role
  from public.profiles profile
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status;
  if v_role is null then
    raise exception 'Akun aktif tidak ditemukan.';
  end if;

  v_is_admin := public.superapp_has_active_role(array['super_admin', 'operator']::text[]);
  if not v_is_admin and v_role not in (
    'guru', 'guru_bk', 'tendik', 'staff_tata_usaha', 'tata_usaha',
    'kepala_tata_usaha', 'kepala_sekolah', 'bendahara', 'pustakawan',
    'pengelola_inventaris'
  ) then
    raise exception 'QR kehadiran Guru/Tendik tidak tersedia untuk peran akun ini.';
  end if;

  select *
    into strict v_settings
  from public.attendance_schedule_settings
  where id = 1;

  v_today := (v_now at time zone 'Asia/Makassar')::date;
  v_day_end := ((v_today + 1)::timestamp at time zone 'Asia/Makassar');
  if v_is_admin then
    insert into public.attendance_staff_qr_sessions (
      token, session_type, attendance_date, expires_at, created_by
    )
    values
      (gen_random_uuid()::text, 'school_arrival', v_today, v_day_end, auth.uid()),
      (gen_random_uuid()::text, 'school_departure', v_today, v_day_end, auth.uid())
    on conflict (attendance_date, session_type) do nothing;
  end if;

  return query
  select
    v_settings.staff_qr_mode,
    v_settings.staff_arrival_qr_start,
    v_settings.staff_arrival_qr_end,
    v_settings.staff_departure_qr_start,
    v_settings.staff_departure_qr_end,
    v_settings.staff_arrival_qr_manual_enabled,
    v_settings.staff_departure_qr_manual_enabled,
    case when v_is_admin then arrival.token else null end,
    case when v_is_admin then departure.token else null end,
    v_now
  from (select 1) anchor
  left join public.attendance_staff_qr_sessions arrival
    on arrival.attendance_date = v_today
    and arrival.session_type = 'school_arrival'
    and arrival.is_active
    and arrival.expires_at > v_now
  left join public.attendance_staff_qr_sessions departure
    on departure.attendance_date = v_today
    and departure.session_type = 'school_departure'
    and departure.is_active
    and departure.expires_at > v_now;
end;
$function$;

create or replace function public.submit_attendance_staff_qr(p_token text)
returns table (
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
  v_now timestamptz := clock_timestamp();
  v_local_now timestamp without time zone;
  v_today date;
  v_local_time time;
  v_role text;
  v_identifier text;
  v_name text;
  v_session public.attendance_staff_qr_sessions%rowtype;
  v_settings public.attendance_schedule_settings%rowtype;
  v_status text;
  v_record_id uuid;
  v_already_recorded boolean := false;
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
    'guru', 'guru_bk', 'tendik', 'staff_tata_usaha', 'tata_usaha',
    'kepala_tata_usaha', 'kepala_sekolah', 'bendahara', 'pustakawan',
    'pengelola_inventaris'
  ]::text[]) then
    raise exception 'Hanya akun Guru atau Tenaga Kependidikan aktif yang dapat memakai QR ini.';
  end if;

  select btrim(teacher.nip), teacher.full_name
    into v_identifier, v_name
  from public.profiles profile
  join public.teachers teacher
    on teacher.profile_id = profile.id
    or (teacher.profile_id is null and btrim(teacher.nip) = btrim(profile.username))
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status
    and profile.role::text = v_role
  order by (teacher.profile_id = profile.id) desc nulls last
  limit 1;
  if nullif(v_identifier, '') is null or nullif(btrim(v_name), '') is null then
    raise exception 'Data Guru/Tendik aktif untuk akun ini belum tertaut di Data Induk.';
  end if;

  v_local_now := v_now at time zone 'Asia/Makassar';
  v_today := v_local_now::date;
  v_local_time := v_local_now::time;

  select *
    into strict v_settings
  from public.attendance_schedule_settings
  where id = 1;

  select session.*
    into v_session
  from public.attendance_staff_qr_sessions session
  where session.token = regexp_replace(btrim(coalesce(p_token, '')), '^SMAN7ABSENSI\|', '', 'i')
    and session.session_type in ('school_arrival', 'school_departure')
    and session.attendance_date = v_today
    and session.is_active
    and session.expires_at > v_now
  for update;
  if not found then
    raise exception 'Kode QR Guru/Tendik tidak valid atau sudah kedaluwarsa. Minta QR hari ini kepada administrator.';
  end if;

  if v_settings.staff_qr_mode = 'manual' then
    if v_session.session_type = 'school_arrival'
      and not v_settings.staff_arrival_qr_manual_enabled then
      raise exception 'QR Kedatangan sedang dinonaktifkan oleh administrator.';
    elsif v_session.session_type = 'school_departure'
      and not v_settings.staff_departure_qr_manual_enabled then
      raise exception 'QR Kepulangan sedang dinonaktifkan oleh administrator.';
    end if;
  elsif v_session.session_type = 'school_arrival' then
    if v_local_time < v_settings.staff_arrival_qr_start then
      raise exception 'QR Kedatangan Guru/Tendik baru aktif mulai pukul % WITA.',
        to_char(v_settings.staff_arrival_qr_start, 'HH24:MI');
    end if;
    if v_local_time >= v_settings.staff_arrival_qr_end then
      raise exception 'Jadwal QR Kedatangan Guru/Tendik berakhir pukul % WITA.',
        to_char(v_settings.staff_arrival_qr_end, 'HH24:MI');
    end if;
  else
    if v_local_time < v_settings.staff_departure_qr_start then
      raise exception 'QR Kepulangan Guru/Tendik baru aktif mulai pukul % WITA.',
        to_char(v_settings.staff_departure_qr_start, 'HH24:MI');
    end if;
    if v_local_time >= v_settings.staff_departure_qr_end then
      raise exception 'Jadwal QR Kepulangan Guru/Tendik berakhir pukul % WITA.',
        to_char(v_settings.staff_departure_qr_end, 'HH24:MI');
    end if;
  end if;

  v_status := case when v_session.session_type = 'school_arrival' then 'hadir' else 'pulang' end;
  insert into public.attendance_staff_qr_records (
    session_id, attendance_date, session_type, person_identifier,
    person_name, person_role, status, scanned_by
  )
  values (
    v_session.id, v_today, v_session.session_type, v_identifier,
    btrim(v_name), v_role, v_status, auth.uid()
  )
  on conflict (session_id, person_identifier) do nothing
  returning id into v_record_id;

  if v_record_id is null then
    v_already_recorded := true;
    select record.id
      into v_record_id
    from public.attendance_staff_qr_records record
    where record.session_id = v_session.id
      and record.person_identifier = v_identifier;
  end if;

  insert into public.attendance_records (
    attendance_date, person_type, person_identifier, person_name,
    class_name, status, note, created_by
  )
  values (
    v_today, 'guru_tendik', v_identifier, btrim(v_name),
    null, 'hadir',
    case when v_session.session_type = 'school_arrival'
      then 'Kehadiran dicatat melalui QR Guru/Tendik.'
      else 'Kepulangan dicatat melalui QR Guru/Tendik.'
    end,
    auth.uid()
  )
  on conflict on constraint attendance_records_unique_person_day
  do update set
    person_name = excluded.person_name,
    status = excluded.status,
    note = excluded.note,
    created_by = excluded.created_by;

  return query
  select v_session.session_type, null::text, null::text, v_status,
    v_today, v_already_recorded, v_record_id;
end;
$function$;

revoke all on function public.get_staff_attendance_qr_state()
  from public, anon;
revoke all on function public.submit_attendance_staff_qr(text)
  from public, anon;
grant execute on function public.get_staff_attendance_qr_state()
  to authenticated;
grant execute on function public.submit_attendance_staff_qr(text)
  to authenticated;

notify pgrst, 'reload schema';
