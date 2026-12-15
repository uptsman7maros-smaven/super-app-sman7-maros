create or replace function public.get_my_staff_attendance_qr_codes()
returns table (
  session_type text,
  token text,
  expires_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text;
  v_now timestamptz := clock_timestamp();
  v_today date;
  v_day_end timestamptz;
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

  v_today := (v_now at time zone 'Asia/Makassar')::date;
  v_day_end := ((v_today + 1)::timestamp at time zone 'Asia/Makassar');

  insert into public.attendance_staff_qr_sessions (
    token, session_type, attendance_date, expires_at, created_by
  )
  values
    (gen_random_uuid()::text, 'school_arrival', v_today, v_day_end, auth.uid()),
    (gen_random_uuid()::text, 'school_departure', v_today, v_day_end, auth.uid())
  on conflict on constraint attendance_staff_qr_sessions_date_type_key do nothing;

  return query
  select session.session_type, session.token, session.expires_at
  from public.attendance_staff_qr_sessions session
  where session.attendance_date = v_today
    and session.is_active
    and session.expires_at > v_now
  order by session.session_type;
end;
$function$;

revoke all on function public.get_my_staff_attendance_qr_codes()
  from public, anon;
grant execute on function public.get_my_staff_attendance_qr_codes()
  to authenticated;

notify pgrst, 'reload schema';
