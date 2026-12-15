begin;

create or replace function public.attendance_school_geofence_status(
  p_latitude double precision,
  p_longitude double precision
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_school_latitude double precision;
  v_school_longitude double precision;
  v_radius_meters double precision;
  v_distance_meters double precision;
begin
  if p_latitude is null or p_longitude is null then
    return 'location_required';
  end if;
  if p_latitude not between -90 and 90 or p_longitude not between -180 and 180 then
    return 'geofence_unavailable';
  end if;

  select settings.latitude, settings.longitude, settings.geofence_radius_meters::double precision
    into v_school_latitude, v_school_longitude, v_radius_meters
  from public.school_settings settings
  order by settings.id
  limit 1;

  if not found
    or v_school_latitude is null
    or v_school_longitude is null
    or v_radius_meters is null
    or v_radius_meters <= 0 then
    return 'geofence_unavailable';
  end if;

  v_distance_meters := 2 * 6371000 * asin(sqrt(least(
    1::double precision,
    power(sin(radians(p_latitude - v_school_latitude) / 2), 2)
      + cos(radians(v_school_latitude))
        * cos(radians(p_latitude))
        * power(sin(radians(p_longitude - v_school_longitude) / 2), 2)
  )));

  return case when v_distance_meters <= v_radius_meters then 'inside' else 'outside_geofence' end;
end;
$function$;

revoke all on function public.attendance_school_geofence_status(double precision, double precision)
  from public, anon, authenticated;

create or replace function public.get_my_attendance_student_qr_status_with_location(
  p_latitude double precision,
  p_longitude double precision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_location_status text;
  v_status jsonb;
  v_now timestamptz := clock_timestamp();
begin
  if auth.uid() is null
    or not public.superapp_has_active_role(array['siswa']::text[]) then
    raise exception 'QR sekolah pribadi hanya tersedia untuk siswa dengan akun aktif.';
  end if;

  v_location_status := public.attendance_school_geofence_status(p_latitude, p_longitude);
  if v_location_status <> 'inside' then
    return jsonb_build_object(
      'status', v_location_status,
      'message', case v_location_status
        when 'location_required' then 'Aktifkan lokasi dan izinkan akses lokasi di browser untuk menampilkan QR sekolah.'
        when 'outside_geofence' then 'Anda berada di luar area sekolah. QR Kedatangan dan Kepulangan hanya tersedia di dalam radius sekolah.'
        else 'Pengaturan GPS sekolah belum lengkap atau koordinat perangkat tidak valid. Hubungi administrator.'
      end,
      'qrs', '[]'::jsonb,
      'server_now', v_now,
      'location_verified', false
    );
  end if;

  v_status := public.get_my_attendance_student_qr_status();
  return v_status || jsonb_build_object('location_verified', true);
end;
$function$;

revoke all on function public.get_my_attendance_student_qr_status()
  from public, anon, authenticated;
revoke all on function public.get_my_attendance_student_qrs()
  from public, anon, authenticated;
revoke all on function public.get_my_attendance_student_qr_status_with_location(double precision, double precision)
  from public, anon;
grant execute on function public.get_my_attendance_student_qr_status_with_location(double precision, double precision)
  to authenticated;

create or replace function public.get_active_attendance_arrival_broadcast_with_location(
  p_latitude double precision,
  p_longitude double precision
)
returns table(session_id uuid, token text, expires_at timestamptz, server_now timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_now timestamptz := clock_timestamp();
  v_local_now timestamp without time zone;
  v_settings public.attendance_schedule_settings%rowtype;
  v_location_status text;
begin
  if auth.uid() is null then
    raise exception 'Sesi login tidak tersedia.';
  end if;
  select profile.role::text into v_role
  from public.profiles profile
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status;

  if v_role = 'siswa' then
    v_location_status := public.attendance_school_geofence_status(p_latitude, p_longitude);
    if v_location_status <> 'inside' then
      return query select null::uuid, null::text, null::timestamptz, v_now;
      return;
    end if;
    v_local_now := v_now at time zone 'Asia/Makassar';
    if not public.attendance_is_school_day(v_local_now::date) then
      return query select null::uuid, null::text, null::timestamptz, v_now;
      return;
    end if;
    select * into strict v_settings
    from public.attendance_schedule_settings
    where id = 1;
    if v_local_now::time < v_settings.arrival_start_time
      or v_local_now::time >= least(
        v_settings.arrival_absent_at,
        v_settings.arrival_start_time
          + make_interval(mins => v_settings.arrival_qr_duration_minutes::integer)
      ) then
      return query select null::uuid, null::text, null::timestamptz, v_now;
      return;
    end if;
  end if;

  return query
  select broadcast.session_id, broadcast.token, broadcast.expires_at, broadcast.server_now
  from public.get_active_attendance_arrival_broadcast() broadcast;
end;
$function$;

create or replace function public.get_active_attendance_departure_broadcast_with_location(
  p_latitude double precision,
  p_longitude double precision
)
returns table(session_id uuid, token text, expires_at timestamptz, server_now timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_now timestamptz := clock_timestamp();
  v_local_now timestamp without time zone;
  v_settings public.attendance_schedule_settings%rowtype;
  v_location_status text;
begin
  if auth.uid() is null then
    raise exception 'Sesi login tidak tersedia.';
  end if;
  select profile.role::text into v_role
  from public.profiles profile
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status;

  if v_role = 'siswa' then
    v_location_status := public.attendance_school_geofence_status(p_latitude, p_longitude);
    if v_location_status <> 'inside' then
      return query select null::uuid, null::text, null::timestamptz, v_now;
      return;
    end if;
    v_local_now := v_now at time zone 'Asia/Makassar';
    if not public.attendance_is_school_day(v_local_now::date) then
      return query select null::uuid, null::text, null::timestamptz, v_now;
      return;
    end if;
    select * into strict v_settings
    from public.attendance_schedule_settings
    where id = 1;
    if v_local_now::time < v_settings.departure_scan_from
      or v_local_now::time >= v_settings.departure_scan_from
        + make_interval(mins => v_settings.departure_qr_duration_minutes::integer) then
      return query select null::uuid, null::text, null::timestamptz, v_now;
      return;
    end if;
  end if;

  return query
  select broadcast.session_id, broadcast.token, broadcast.expires_at, broadcast.server_now
  from public.get_active_attendance_departure_broadcast() broadcast;
end;
$function$;

revoke all on function public.get_active_attendance_arrival_broadcast()
  from public, anon, authenticated;
revoke all on function public.get_active_attendance_departure_broadcast()
  from public, anon, authenticated;
revoke all on function public.get_active_attendance_arrival_broadcast_with_location(double precision, double precision)
  from public, anon;
revoke all on function public.get_active_attendance_departure_broadcast_with_location(double precision, double precision)
  from public, anon;
grant execute on function public.get_active_attendance_arrival_broadcast_with_location(double precision, double precision)
  to authenticated;
grant execute on function public.get_active_attendance_departure_broadcast_with_location(double precision, double precision)
  to authenticated;

create or replace function public.preview_attendance_qr(
  p_token text,
  p_status text,
  p_note text,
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
  v_local_now timestamp without time zone;
  v_today date;
  v_local_time time;
  v_session public.attendance_qr_sessions%rowtype;
  v_settings public.attendance_schedule_settings%rowtype;
  v_nisn text;
  v_person_name text;
  v_student_class_name text;
  v_existing_status text;
  v_attendance_status text;
  v_geo_status text;
begin
  if auth.uid() is null
    or not public.superapp_has_active_role(array['siswa']::text[]) then
    raise exception 'Hanya siswa dengan akun aktif yang dapat memeriksa QR absensi.';
  end if;
  v_local_now := v_now at time zone 'Asia/Makassar';
  v_today := v_local_now::date;
  v_local_time := v_local_now::time;

  select session.* into v_session
  from public.attendance_qr_sessions session
  where session.token = regexp_replace(btrim(coalesce(p_token, '')), '^SMAN7ABSENSI\|', '', 'i')
    and session.is_active
    and (session.expires_at is null or session.expires_at > v_now)
    and session.token_expires_at > v_now
    and session.attendance_date = v_today;
  if not found then
    return jsonb_build_object('accepted', false, 'message', 'QR tidak valid, belum berlaku, atau sudah kedaluwarsa. Minta QR terbaru.');
  end if;
  if p_status is null or p_status not in ('hadir', 'izin', 'sakit') then
    return jsonb_build_object('accepted', false, 'message', 'Status QR mata pelajaran tidak valid.');
  end if;
  if v_session.session_type = 'subject'
    and p_status in ('izin', 'sakit')
    and nullif(btrim(coalesce(p_note, '')), '') is null then
    return jsonb_build_object('accepted', false, 'message', 'Keterangan wajib diisi untuk status Izin atau Sakit.');
  end if;
  if v_session.session_type = 'subject' and length(coalesce(p_note, '')) > 240 then
    return jsonb_build_object('accepted', false, 'message', 'Keterangan absensi maksimal 240 karakter.');
  end if;
  if not public.attendance_is_school_day(v_today) then
    return jsonb_build_object('accepted', false, 'message', 'QR absensi tidak tersedia pada hari libur atau bukan hari sekolah.');
  end if;

  if v_session.session_type in ('school_arrival', 'school_departure') then
    if not exists (
      select 1 from public.profiles creator
      where creator.id = v_session.created_by
        and creator.status = 'active'::public.account_status
        and creator.role::text in ('super_admin', 'operator')
    ) then
      return jsonb_build_object('accepted', false, 'message', 'QR kedatangan/kepulangan sekolah tidak dibuat oleh petugas aktif.');
    end if;
    v_geo_status := public.attendance_school_geofence_status(p_latitude, p_longitude);
    if v_geo_status <> 'inside' then
      return jsonb_build_object(
        'accepted', false,
        'message', case v_geo_status
          when 'location_required' then 'Aktifkan lokasi dan izinkan akses lokasi di browser untuk menggunakan QR sekolah.'
          when 'outside_geofence' then 'Anda berada di luar area sekolah. QR Kedatangan dan Kepulangan hanya berlaku di dalam radius sekolah.'
          else 'Pengaturan GPS sekolah belum lengkap atau koordinat perangkat tidak valid. Hubungi administrator.'
        end
      );
    end if;
  elsif v_session.session_type = 'subject' then
    if not exists (
      select 1 from public.profiles creator
      where creator.id = v_session.created_by
        and creator.status = 'active'::public.account_status
        and creator.role::text = 'guru'
    ) then
      return jsonb_build_object('accepted', false, 'message', 'Sesi QR mata pelajaran tidak lagi dimiliki guru aktif.');
    end if;
  else
    return jsonb_build_object('accepted', false, 'message', 'Jenis sesi QR tidak valid.');
  end if;

  select * into strict v_settings
  from public.attendance_schedule_settings
  where id = 1;

  select btrim(student.nisn)::text, student.full_name::text, class.name::text
    into v_nisn, v_person_name, v_student_class_name
  from public.profiles profile
  join public.students student on btrim(student.nisn) = btrim(profile.username)
  left join public.classes class on class.id = student.class_id
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status
    and profile.role::text = 'siswa'
    and student.status = 'Active'
  limit 1;
  if nullif(v_nisn, '') is null then
    return jsonb_build_object('accepted', false, 'message', 'Data siswa aktif untuk akun ini tidak ditemukan di Data Induk.');
  end if;
  if v_session.session_type = 'subject'
    and lower(btrim(coalesce(v_student_class_name, ''))) <> lower(btrim(coalesce(v_session.class_name, ''))) then
    return jsonb_build_object('accepted', false, 'message', format('QR ini hanya berlaku untuk kelas %s.', v_session.class_name));
  end if;

  if v_session.session_type = 'school_arrival' then
    if p_status <> 'hadir' then
      return jsonb_build_object('accepted', false, 'message', 'QR Kedatangan hanya menerima status Hadir atau Terlambat otomatis.');
    end if;
    if v_local_time < v_settings.arrival_start_time
      or v_local_time >= v_settings.arrival_absent_at
      or v_local_time >= v_settings.arrival_start_time
        + make_interval(mins => v_settings.arrival_qr_duration_minutes::integer) then
      return jsonb_build_object('accepted', false, 'message', 'QR Kedatangan berada di luar jadwal aktif sekolah.');
    end if;
    v_attendance_status := case
      when v_local_time > v_settings.arrival_ontime_until then 'terlambat'
      else 'hadir'
    end;
  elsif v_session.session_type = 'school_departure' then
    if p_status <> 'hadir' then
      return jsonb_build_object('accepted', false, 'message', 'QR Kepulangan tidak menerima status Izin atau Sakit.');
    end if;
    if v_local_time < v_settings.departure_scan_from
      or v_local_time >= v_settings.departure_scan_from
        + make_interval(mins => v_settings.departure_qr_duration_minutes::integer) then
      return jsonb_build_object('accepted', false, 'message', 'QR Kepulangan belum aktif atau sudah berakhir. Siswa belum dapat pulang lebih awal.');
    end if;
    v_attendance_status := 'pulang';
  else
    v_attendance_status := p_status;
  end if;

  select attendance.status::text into v_existing_status
  from public.attendance_records attendance
  where attendance.attendance_date = v_today
    and attendance.person_type = 'siswa'
    and attendance.person_identifier = v_nisn;
  if v_session.session_type = 'school_arrival'
    and v_existing_status in ('izin', 'sakit') then
    return jsonb_build_object('accepted', false, 'message', format('Absensi hari ini sudah berstatus %s. QR Kedatangan ditolak.', upper(v_existing_status)));
  end if;
  if v_session.session_type = 'subject'
    and v_existing_status in ('izin', 'sakit')
    and p_status <> v_existing_status then
    return jsonb_build_object('accepted', false, 'message', format('Absensi hari ini sudah berstatus %s. Status hadir tidak dapat menggantikannya.', upper(v_existing_status)));
  end if;

  return jsonb_build_object(
    'accepted', true,
    'message', null,
    'session_type', v_session.session_type,
    'subject', v_session.subject,
    'class_name', coalesce(v_session.class_name, v_student_class_name),
    'teacher_name', v_session.teacher_name,
    'attendance_status', v_attendance_status,
    'attendance_date', v_today,
    'server_now', v_now,
    'expires_at', coalesce(v_session.expires_at, v_session.token_expires_at)
  );
end;
$function$;

revoke all on function public.submit_attendance_qr(text, text, text)
  from public, anon, authenticated;
revoke all on function public.submit_attendance_arrival_broadcast(text, text, text)
  from public, anon, authenticated;
revoke all on function public.preview_attendance_qr(text, text, text, double precision, double precision)
  from public, anon;
grant execute on function public.preview_attendance_qr(text, text, text, double precision, double precision)
  to authenticated;

create or replace function public.submit_attendance_qr_with_location(
  p_token text,
  p_status text,
  p_note text,
  p_latitude double precision,
  p_longitude double precision
)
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
  v_local_time time;
  v_today date;
  v_session public.attendance_qr_sessions%rowtype;
  v_settings public.attendance_schedule_settings%rowtype;
  v_geo_status text;
begin
  v_local_now := v_now at time zone 'Asia/Makassar';
  v_today := v_local_now::date;
  v_local_time := v_local_now::time;
  select session.* into v_session
  from public.attendance_qr_sessions session
  where session.token = regexp_replace(btrim(coalesce(p_token, '')), '^SMAN7ABSENSI\|', '', 'i')
    and session.is_active
    and (session.expires_at is null or session.expires_at > v_now)
    and session.token_expires_at > v_now
    and session.attendance_date = v_today;
  if not found then
    raise exception 'QR tidak valid, belum berlaku, atau sudah kedaluwarsa.';
  end if;

  if v_session.session_type in ('school_arrival', 'school_departure') then
    v_geo_status := public.attendance_school_geofence_status(p_latitude, p_longitude);
    if v_geo_status <> 'inside' then
      raise exception '%', case v_geo_status
        when 'location_required' then 'Aktifkan lokasi dan izinkan akses lokasi di browser untuk menggunakan QR sekolah.'
        when 'outside_geofence' then 'Anda berada di luar area sekolah. QR Kedatangan dan Kepulangan hanya berlaku di dalam radius sekolah.'
        else 'Pengaturan GPS sekolah belum lengkap atau koordinat perangkat tidak valid. Hubungi administrator.'
      end;
    end if;
    if not public.attendance_is_school_day(v_today) then
      raise exception 'QR sekolah tidak berlaku pada hari libur atau akhir pekan.';
    end if;
    select * into strict v_settings
    from public.attendance_schedule_settings
    where id = 1;
    if v_session.session_type = 'school_arrival' then
      if v_local_time < v_settings.arrival_start_time
        or v_local_time >= v_settings.arrival_absent_at
        or v_local_time >= v_settings.arrival_start_time
          + make_interval(mins => v_settings.arrival_qr_duration_minutes::integer) then
        raise exception 'QR Kedatangan berada di luar jadwal aktif sekolah.';
      end if;
    elsif v_local_time < v_settings.departure_scan_from
      or v_local_time >= v_settings.departure_scan_from
        + make_interval(mins => v_settings.departure_qr_duration_minutes::integer) then
      raise exception 'QR Kepulangan belum aktif atau sudah berakhir. Siswa belum dapat pulang lebih awal.';
    end if;
  end if;

  if v_session.is_admin_broadcast and v_session.session_type = 'school_arrival' then
    return query
    select * from public.submit_attendance_arrival_broadcast(
      p_token,
      coalesce(p_status, 'hadir'),
      p_note
    );
  else
    return query
    select * from public.submit_attendance_qr(
      p_token,
      coalesce(p_status, 'hadir'),
      p_note
    );
  end if;
end;
$function$;

revoke all on function public.submit_attendance_qr_with_location(text, text, text, double precision, double precision)
  from public, anon;
grant execute on function public.submit_attendance_qr_with_location(text, text, text, double precision, double precision)
  to authenticated;

create or replace function public.resolve_attendance_student_qr_with_location(
  p_token text,
  p_latitude double precision,
  p_longitude double precision
)
returns table (
  person_identifier text,
  person_name text,
  class_name text,
  session_type text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_local_now timestamp without time zone;
  v_local_time time;
  v_today date;
  v_session public.attendance_qr_sessions%rowtype;
  v_settings public.attendance_schedule_settings%rowtype;
  v_geo_status text;
begin
  if auth.uid() is null
    or not public.superapp_has_active_role(array['super_admin', 'operator']::text[]) then
    raise exception 'Hanya admin atau operator aktif yang dapat memverifikasi QR pribadi siswa.';
  end if;
  v_local_now := v_now at time zone 'Asia/Makassar';
  v_today := v_local_now::date;
  v_local_time := v_local_now::time;
  select session.* into v_session
  from public.attendance_qr_sessions session
  join public.profiles student_profile
    on student_profile.id = session.created_by
    and student_profile.status = 'active'::public.account_status
    and student_profile.role::text = 'siswa'
  where session.token = btrim(p_token)
    and session.session_type in ('school_arrival', 'school_departure')
    and session.is_active
    and session.expires_at > v_now
    and session.token_expires_at > v_now
    and session.attendance_date = v_today;
  if not found then
    raise exception 'QR pribadi tidak valid, sudah dipakai, atau kedaluwarsa.';
  end if;
  if not public.attendance_is_school_day(v_today) then
    raise exception 'QR sekolah tidak berlaku pada hari libur atau akhir pekan.';
  end if;
  v_geo_status := public.attendance_school_geofence_status(p_latitude, p_longitude);
  if v_geo_status <> 'inside' then
    raise exception '%', case v_geo_status
      when 'location_required' then 'Aktifkan lokasi dan izinkan akses lokasi di browser untuk memindai QR sekolah.'
      when 'outside_geofence' then 'Anda berada di luar area sekolah. Pemindaian QR sekolah hanya dapat dilakukan di dalam radius sekolah.'
      else 'Pengaturan GPS sekolah belum lengkap atau koordinat perangkat tidak valid. Hubungi administrator.'
    end;
  end if;
  select * into strict v_settings
  from public.attendance_schedule_settings
  where id = 1;
  if v_session.session_type = 'school_arrival' then
    if v_local_time < v_settings.arrival_start_time
      or v_local_time >= v_settings.arrival_absent_at
      or v_local_time >= v_settings.arrival_start_time
        + make_interval(mins => v_settings.arrival_qr_duration_minutes::integer) then
      raise exception 'QR Kedatangan berada di luar jadwal aktif sekolah.';
    end if;
  elsif v_local_time < v_settings.departure_scan_from
    or v_local_time >= v_settings.departure_scan_from
      + make_interval(mins => v_settings.departure_qr_duration_minutes::integer) then
    raise exception 'QR Kepulangan belum aktif atau sudah berakhir. Siswa belum dapat pulang lebih awal.';
  end if;
  return query select * from public.resolve_attendance_student_qr(p_token);
end;
$function$;

create or replace function public.submit_attendance_student_qr_with_location(
  p_token text,
  p_latitude double precision,
  p_longitude double precision
)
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
  v_local_time time;
  v_today date;
  v_session public.attendance_qr_sessions%rowtype;
  v_settings public.attendance_schedule_settings%rowtype;
  v_geo_status text;
begin
  if auth.uid() is null
    or not public.superapp_has_active_role(array['super_admin', 'operator']::text[]) then
    raise exception 'Hanya admin atau operator aktif yang dapat menyimpan QR pribadi siswa.';
  end if;
  v_local_now := v_now at time zone 'Asia/Makassar';
  v_today := v_local_now::date;
  v_local_time := v_local_now::time;
  select session.* into v_session
  from public.attendance_qr_sessions session
  join public.profiles student_profile
    on student_profile.id = session.created_by
    and student_profile.status = 'active'::public.account_status
    and student_profile.role::text = 'siswa'
  where session.token = btrim(p_token)
    and session.session_type in ('school_arrival', 'school_departure')
    and session.is_active
    and session.expires_at > v_now
    and session.token_expires_at > v_now
    and session.attendance_date = v_today
  for update of session;
  if not found then
    raise exception 'QR pribadi tidak valid, sudah dipakai, atau kedaluwarsa.';
  end if;
  if not public.attendance_is_school_day(v_today) then
    raise exception 'QR sekolah tidak berlaku pada hari libur atau akhir pekan.';
  end if;
  v_geo_status := public.attendance_school_geofence_status(p_latitude, p_longitude);
  if v_geo_status <> 'inside' then
    raise exception '%', case v_geo_status
      when 'location_required' then 'Aktifkan lokasi dan izinkan akses lokasi di browser untuk mencatat QR sekolah.'
      when 'outside_geofence' then 'Anda berada di luar area sekolah. Pencatatan QR hanya dapat dilakukan di dalam radius sekolah.'
      else 'Pengaturan GPS sekolah belum lengkap atau koordinat perangkat tidak valid. Hubungi administrator.'
    end;
  end if;
  select * into strict v_settings
  from public.attendance_schedule_settings
  where id = 1;
  if v_session.session_type = 'school_arrival' then
    if v_local_time < v_settings.arrival_start_time
      or v_local_time >= v_settings.arrival_absent_at
      or v_local_time >= v_settings.arrival_start_time
        + make_interval(mins => v_settings.arrival_qr_duration_minutes::integer) then
      raise exception 'QR Kedatangan berada di luar jadwal aktif sekolah.';
    end if;
  elsif v_local_time < v_settings.departure_scan_from
    or v_local_time >= v_settings.departure_scan_from
      + make_interval(mins => v_settings.departure_qr_duration_minutes::integer) then
    raise exception 'QR Kepulangan belum aktif atau sudah berakhir. Siswa belum dapat pulang lebih awal.';
  end if;
  return query select * from public.submit_attendance_student_qr(p_token);
end;
$function$;

revoke all on function public.resolve_attendance_student_qr(text)
  from public, anon, authenticated;
revoke all on function public.submit_attendance_student_qr(text)
  from public, anon, authenticated;
revoke all on function public.resolve_attendance_student_qr_with_location(text, double precision, double precision)
  from public, anon;
revoke all on function public.submit_attendance_student_qr_with_location(text, double precision, double precision)
  from public, anon;
grant execute on function public.resolve_attendance_student_qr_with_location(text, double precision, double precision)
  to authenticated;
grant execute on function public.submit_attendance_student_qr_with_location(text, double precision, double precision)
  to authenticated;

create or replace function public.preview_attendance_staff_qr(p_token text)
returns jsonb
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
  v_session public.attendance_staff_qr_sessions%rowtype;
  v_settings public.attendance_schedule_settings%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sesi login tidak tersedia.';
  end if;
  select profile.role::text into v_role
  from public.profiles profile
  where profile.id = auth.uid()
    and profile.status = 'active'::public.account_status;
  if v_role is null or not public.superapp_has_active_role(array[
    'guru', 'guru_bk', 'tendik', 'staff_tata_usaha', 'tata_usaha',
    'kepala_tata_usaha', 'kepala_sekolah', 'bendahara', 'pustakawan',
    'pengelola_inventaris'
  ]::text[]) then
    raise exception 'Hanya akun Guru atau Tenaga Kependidikan aktif yang dapat memeriksa QR ini.';
  end if;

  v_local_now := v_now at time zone 'Asia/Makassar';
  v_today := v_local_now::date;
  v_local_time := v_local_now::time;
  if extract(isodow from v_today) not between 1 and 5 then
    return jsonb_build_object(
      'accepted', false,
      'message',       'Absensi Guru & Tendik hanya berlaku pada hari kerja Senin-Jumat.',
      'attendance_date', v_today,
      'server_now', v_now
    );
  end if;

  select session.* into v_session
  from public.attendance_staff_qr_sessions session
  where session.token = regexp_replace(btrim(coalesce(p_token, '')), '^SMAN7ABSENSI\|', '', 'i')
    and session.session_type in ('school_arrival', 'school_departure')
    and session.attendance_date = v_today
    and session.is_active
    and session.expires_at > v_now;
  if not found then
    return jsonb_build_object(
      'accepted', false,
      'message', 'Kode QR Guru/Tendik tidak valid atau sudah kedaluwarsa. Minta QR hari ini kepada administrator.',
      'attendance_date', v_today,
      'server_now', v_now
    );
  end if;

  select * into strict v_settings
  from public.attendance_schedule_settings
  where id = 1;
  if v_settings.staff_qr_mode = 'manual' then
    if v_session.session_type = 'school_arrival'
      and not v_settings.staff_arrival_qr_manual_enabled then
      return jsonb_build_object(
        'accepted', false,
        'message', 'QR Kedatangan sedang dinonaktifkan oleh administrator.',
        'attendance_date', v_today,
        'server_now', v_now
      );
    elsif v_session.session_type = 'school_departure'
      and not v_settings.staff_departure_qr_manual_enabled then
      return jsonb_build_object(
        'accepted', false,
        'message', 'QR Kepulangan sedang dinonaktifkan oleh administrator.',
        'attendance_date', v_today,
        'server_now', v_now
      );
    end if;
  elsif v_session.session_type = 'school_arrival' then
    if v_local_time < v_settings.staff_arrival_qr_start
      or v_local_time >= v_settings.staff_arrival_qr_end then
      return jsonb_build_object(
        'accepted', false,
        'message', format('QR Kedatangan Guru/Tendik hanya aktif pukul %s–%s WITA.',
          to_char(v_settings.staff_arrival_qr_start, 'HH24:MI'),
          to_char(v_settings.staff_arrival_qr_end, 'HH24:MI')),
        'attendance_date', v_today,
        'server_now', v_now
      );
    end if;
  elsif v_local_time < v_settings.staff_departure_qr_start
    or v_local_time >= v_settings.staff_departure_qr_end then
    return jsonb_build_object(
      'accepted', false,
      'message', format('QR Kepulangan Guru/Tendik hanya aktif pukul %s–%s WITA.',
        to_char(v_settings.staff_departure_qr_start, 'HH24:MI'),
        to_char(v_settings.staff_departure_qr_end, 'HH24:MI')),
      'attendance_date', v_today,
      'server_now', v_now
    );
  end if;

  return jsonb_build_object(
    'accepted', true,
    'message', null,
    'session_type', v_session.session_type,
    'subject', null,
    'class_name', null,
    'teacher_name', null,
    'attendance_status', case when v_session.session_type = 'school_arrival' then 'hadir' else 'pulang' end,
    'attendance_date', v_today,
    'server_now', v_now,
    'expires_at', v_session.expires_at
  );
end;
$function$;

create or replace function public.get_my_staff_attendance_qr_codes_weekday()
returns table (session_type text, token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now at time zone 'Asia/Makassar')::date;
begin
  if auth.uid() is null then
    raise exception 'Sesi login tidak tersedia.';
  end if;
  if extract(isodow from v_today) not between 1 and 5 then
    return;
  end if;
  return query select * from public.get_my_staff_attendance_qr_codes();
end;
$function$;

create or replace function public.get_staff_attendance_qr_state_weekday()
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
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now at time zone 'Asia/Makassar')::date;
  v_settings public.attendance_schedule_settings%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sesi login tidak tersedia.';
  end if;
  if extract(isodow from v_today) not between 1 and 5 then
    select * into strict v_settings
    from public.attendance_schedule_settings
    where id = 1;
    return query select
      v_settings.staff_qr_mode,
      v_settings.staff_arrival_qr_start,
      v_settings.staff_arrival_qr_end,
      v_settings.staff_departure_qr_start,
      v_settings.staff_departure_qr_end,
      v_settings.staff_arrival_qr_manual_enabled,
      v_settings.staff_departure_qr_manual_enabled,
      null::text,
      null::text,
      v_now;
    return;
  end if;
  return query select * from public.get_staff_attendance_qr_state();
end;
$function$;

create or replace function public.submit_attendance_staff_qr_weekday_v2(p_token text)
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
  v_now timestamptz := clock_timestamp();
  v_today date := (v_now at time zone 'Asia/Makassar')::date;
begin
  if extract(isodow from v_today) not between 1 and 5 then
    return query select
      false,
      'Absensi Guru & Tendik hanya berlaku pada hari kerja Senin-Jumat.'::text,
      null::text,
      null::text,
      null::text,
      'hadir'::text,
      v_today,
      false,
      null::uuid;
    return;
  end if;
  return query select * from public.submit_attendance_staff_qr_v2(p_token);
end;
$function$;

revoke all on function public.get_my_staff_attendance_qr_codes()
  from public, anon, authenticated;
revoke all on function public.get_staff_attendance_qr_state()
  from public, anon, authenticated;
revoke all on function public.submit_attendance_staff_qr(text)
  from public, anon, authenticated;
revoke all on function public.submit_attendance_staff_qr_v2(text)
  from public, anon, authenticated;
revoke all on function public.preview_attendance_staff_qr(text)
  from public, anon;
revoke all on function public.get_my_staff_attendance_qr_codes_weekday()
  from public, anon;
revoke all on function public.get_staff_attendance_qr_state_weekday()
  from public, anon;
revoke all on function public.submit_attendance_staff_qr_weekday_v2(text)
  from public, anon;
grant execute on function public.preview_attendance_staff_qr(text)
  to authenticated;
grant execute on function public.get_my_staff_attendance_qr_codes_weekday()
  to authenticated;
grant execute on function public.get_staff_attendance_qr_state_weekday()
  to authenticated;
grant execute on function public.submit_attendance_staff_qr_weekday_v2(text)
  to authenticated;

notify pgrst, 'reload schema';
commit;
