create or replace function public.get_my_attendance_student_qr_status()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_nisn text;
  v_local_now timestamp without time zone;
  v_local_date date;
  v_settings public.attendance_schedule_settings%rowtype;
  v_arrival_start timestamp without time zone;
  v_arrival_end timestamp without time zone;
  v_departure_start timestamp without time zone;
  v_departure_end timestamp without time zone;
  v_qrs jsonb;
  v_arrival_recorded boolean;
  v_departure_recorded boolean;
begin
  if auth.uid() is null
    or not public.superapp_has_active_role(array['siswa']::text[]) then
    raise exception 'QR sekolah pribadi hanya tersedia untuk siswa dengan akun aktif.';
  end if;

  select btrim(student.nisn)
    into v_nisn
  from public.profiles profile
  join public.students student on btrim(student.nisn) = btrim(profile.username)
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status
    and profile.role::text = 'siswa'
    and student.status = 'Active'
  limit 1;

  if nullif(v_nisn, '') is null then
    raise exception 'Data siswa aktif untuk akun ini tidak ditemukan di Data Induk.';
  end if;

  v_local_now := now() at time zone 'Asia/Makassar';
  v_local_date := v_local_now::date;
  if not public.attendance_is_school_day(v_local_date) then
    return jsonb_build_object(
      'status', 'non_school_day',
      'message', 'Tidak ada QR absensi hari ini karena kalender sekolah menetapkan hari ini bukan hari KBM.',
      'qrs', '[]'::jsonb,
      'server_now', now()
    );
  end if;

  select *
    into strict v_settings
  from public.attendance_schedule_settings
  where id = 1;

  v_arrival_start := v_local_date + v_settings.arrival_start_time;
  v_arrival_end := least(
    v_arrival_start
      + make_interval(mins => v_settings.arrival_qr_duration_minutes::integer),
    v_local_date + v_settings.arrival_absent_at
  );
  v_departure_start := v_local_date + v_settings.departure_scan_from;
  v_departure_end := v_departure_start
    + make_interval(mins => v_settings.departure_qr_duration_minutes::integer);

  select coalesce(
    jsonb_agg(jsonb_build_object(
      'session_type', qr.session_type,
      'token', qr.token,
      'expires_at', qr.expires_at
    )),
    '[]'::jsonb
  )
    into v_qrs
  from public.get_my_attendance_student_qrs() qr;

  if jsonb_array_length(v_qrs) > 0 then
    return jsonb_build_object(
      'status', 'active',
      'message', 'QR tersedia dan aktif sesuai jadwal sekolah.',
      'qrs', v_qrs,
      'server_now', now()
    );
  end if;

  select exists (
    select 1
    from public.attendance_records attendance
    where attendance.attendance_date = v_local_date
      and attendance.person_type = 'siswa'
      and attendance.person_identifier = v_nisn
      and attendance.status::text in ('hadir', 'terlambat', 'izin', 'sakit')
  )
    into v_arrival_recorded;

  select exists (
    select 1
    from public.attendance_qr_records attendance
    where attendance.attendance_date = v_local_date
      and attendance.person_type = 'siswa'
      and attendance.person_identifier = v_nisn
      and attendance.session_type = 'school_departure'
      and not attendance.is_voided
  )
    into v_departure_recorded;

  if v_departure_recorded then
    return jsonb_build_object(
      'status', 'departure_recorded',
      'message', 'Kehadiran kepulangan hari ini sudah tercatat.',
      'qrs', '[]'::jsonb,
      'server_now', now()
    );
  end if;

  if v_local_now < v_arrival_start then
    return jsonb_build_object(
      'status', 'not_started',
      'message', 'QR Kedatangan mulai aktif pukul '
        || to_char(v_settings.arrival_start_time, 'HH24:MI') || ' WITA.',
      'qrs', '[]'::jsonb,
      'server_now', now()
    );
  end if;

  if v_local_now < v_arrival_end then
    if v_arrival_recorded then
      return jsonb_build_object(
        'status', 'arrival_recorded',
        'message', 'Kehadiran kedatangan hari ini sudah tercatat.',
        'qrs', '[]'::jsonb,
        'server_now', now()
      );
    end if;

    return jsonb_build_object(
      'status', 'unavailable',
      'message', 'Jadwal QR Kedatangan sedang aktif, tetapi QR belum tersedia. Muat ulang halaman atau hubungi administrator.',
      'qrs', '[]'::jsonb,
      'server_now', now()
    );
  end if;

  if v_local_now < v_departure_start then
    if v_arrival_recorded then
      return jsonb_build_object(
        'status', 'arrival_recorded',
        'message', 'Kehadiran kedatangan hari ini sudah tercatat. QR Kepulangan mulai aktif pukul '
          || to_char(v_settings.departure_scan_from, 'HH24:MI') || ' WITA.',
        'qrs', '[]'::jsonb,
        'server_now', now()
      );
    end if;

    return jsonb_build_object(
      'status', 'arrival_ended',
      'message', 'Jadwal QR Kedatangan telah berakhir. QR Kepulangan mulai aktif pukul '
        || to_char(v_settings.departure_scan_from, 'HH24:MI') || ' WITA.',
      'qrs', '[]'::jsonb,
      'server_now', now()
    );
  end if;

  if v_local_now < v_departure_end then
    return jsonb_build_object(
      'status', 'unavailable',
      'message', 'Jadwal QR Kepulangan sedang aktif, tetapi QR belum tersedia. Muat ulang halaman atau hubungi administrator.',
      'qrs', '[]'::jsonb,
      'server_now', now()
    );
  end if;

  return jsonb_build_object(
    'status', 'schedule_ended',
    'message', 'Jadwal QR Kedatangan dan Kepulangan hari ini telah berakhir.',
    'qrs', '[]'::jsonb,
    'server_now', now()
  );
end;
$function$;

revoke all on function public.get_my_attendance_student_qr_status()
  from public, anon;
grant execute on function public.get_my_attendance_student_qr_status()
  to authenticated;
