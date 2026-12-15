create or replace function public.preview_my_attendance_absence(
  p_profile_id uuid,
  p_status text
)
returns table (
  accepted boolean,
  status text,
  attendance_date date,
  server_now timestamptz,
  message text
)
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
  v_existing_status text;
begin
  if auth.uid() is null then
    return query select false, p_status, null::date, v_now, 'Sesi login tidak tersedia.'::text;
    return;
  end if;

  if p_profile_id is distinct from auth.uid() then
    return query select false, p_status, null::date, v_now, 'QR Izin/Sakit bukan milik akun yang sedang login.'::text;
    return;
  end if;

  if p_status is null or p_status not in ('izin', 'sakit') then
    return query select false, p_status, null::date, v_now, 'Status absensi harus berupa Izin atau Sakit.'::text;
    return;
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
    return query select false, p_status, null::date, v_now,
      'Status Izin/Sakit hanya dapat dicatat dari akun aktif Guru, Siswa, atau Tenaga Kependidikan.'::text;
    return;
  end if;

  if not public.attendance_is_school_day(v_today) then
    return query select false, p_status, v_today, v_now, 'Status Izin/Sakit hanya dapat dicatat pada hari sekolah.'::text;
    return;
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
    return query select false, p_status, v_today, v_now, 'Identitas akun aktif belum terhubung ke Data Induk.'::text;
    return;
  end if;

  select record.status
    into v_existing_status
  from public.attendance_records record
  where record.attendance_date = v_today
    and record.person_type = v_person_type
    and record.person_identifier = v_identifier;

  if v_existing_status is not null and v_existing_status not in ('alpa', 'izin', 'sakit') then
    return query select false, p_status, v_today, v_now,
      'Kehadiran hari ini sudah tercatat dengan status lain. Hubungi administrator jika perlu diperbaiki.'::text;
    return;
  end if;

  return query select true, p_status, v_today, v_now, null::text;
end;
$function$;

revoke all on function public.preview_my_attendance_absence(uuid, text)
  from public, anon;
grant execute on function public.preview_my_attendance_absence(uuid, text)
  to authenticated;
