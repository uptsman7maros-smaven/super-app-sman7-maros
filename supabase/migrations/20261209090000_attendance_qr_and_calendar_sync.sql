do $migration$
declare
  v_definition text;
  v_old_target constant text := 'on conflict (attendance_date, person_type, person_identifier)';
  v_new_target constant text := 'on conflict on constraint attendance_records_unique_person_day';
  v_target_count integer;
begin
  v_definition := pg_get_functiondef(
    'public.submit_attendance_qr(text,text,text)'::regprocedure
  );

  v_target_count := (
    length(lower(v_definition))
    - length(replace(lower(v_definition), v_old_target, ''))
  ) / length(v_old_target);

  if v_target_count = 0
    and position(v_new_target in lower(v_definition)) > 0 then
    return;
  end if;

  if v_target_count <> 2 then
    raise exception
      'Expected two ambiguous attendance conflict targets in submit_attendance_qr; found %.',
      v_target_count;
  end if;

  execute replace(v_definition, v_old_target, v_new_target);
end;
$migration$;

create or replace function public.attendance_is_school_day(p_school_date date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select extract(isodow from p_school_date) between 1 and 5
    and not exists (
      select 1
      from public.attendance_school_closures as closure
      where closure.school_date = p_school_date
    )
    and not exists (
      select 1
      from public.school_holidays as holiday
      where holiday.holiday_date = p_school_date
        and holiday.is_non_kbm
    );
$function$;
