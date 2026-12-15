create or replace function public.submit_attendance_staff_qr_v2(p_token text)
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
begin
  begin
    return query
    select
      true,
      null::text,
      submission.session_type,
      submission.subject,
      submission.class_name,
      submission.attendance_status,
      submission.attendance_date,
      submission.already_recorded,
      submission.qr_record_id
    from public.submit_attendance_staff_qr(p_token) submission;
  exception
    when sqlstate 'P0001' then
      return query
      select
        false,
        sqlerrm,
        null::text,
        null::text,
        null::text,
        'hadir'::text,
        (clock_timestamp() at time zone 'Asia/Makassar')::date,
        false,
        null::uuid;
  end;
end;
$function$;

revoke all on function public.submit_attendance_staff_qr_v2(text)
  from public, anon;
grant execute on function public.submit_attendance_staff_qr_v2(text)
  to authenticated;

notify pgrst, 'reload schema';
