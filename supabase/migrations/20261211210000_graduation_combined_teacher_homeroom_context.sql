begin;

create or replace function public.get_my_graduation_teacher_context()
returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $$
declare
  v_role text;
  v_is_homeroom boolean:=false;
  v_teacher_id uuid;
  v_year_id uuid;
  v_assignments jsonb:='[]'::jsonb;
  v_records jsonb:='[]'::jsonb;
  v_classes jsonb:='[]'::jsonb;
begin
  v_is_homeroom:=public.has_active_role(array['wali_kelas'::public.app_role]);

  if public.has_active_role(array['guru'::public.app_role]) then
    v_role:='guru';
  elsif v_is_homeroom then
    v_role:='wali_kelas';
  else
    raise exception 'Akses konteks nilai kelulusan ditolak.'
      using errcode='42501';
  end if;

  select ay.id into v_year_id
  from public.academic_years ay
  where ay.is_active
  order by ay.start_date desc
  limit 1;

  select teacher.id into v_teacher_id
  from public.teachers teacher
  join public.profiles profile
    on profile.id=auth.uid()
   and profile.status='active'
  where teacher.profile_id=profile.id
     or (teacher.profile_id is null and btrim(teacher.nip)=btrim(profile.username))
  order by (teacher.profile_id=auth.uid()) desc
  limit 1;

  if v_year_id is not null and v_teacher_id is not null then
    select coalesce(jsonb_agg(jsonb_build_object(
      'assignment_id',assignment.id,
      'subject',assignment.subject,
      'subject_group',assignment.subject_group,
      'class_id',class.id,
      'class_name',class.name
    ) order by class.name,assignment.subject),'[]'::jsonb)
    into v_assignments
    from public.attendance_teacher_subject_assignments assignment
    join public.classes class on class.id=assignment.class_id
    where assignment.teacher_id=v_teacher_id
      and class.academic_year_id=v_year_id
      and class.grade_level=12;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'record_id',record.id,
    'student_id',record.student_id,
    'student_name',record.student_name,
    'nisn',record.nisn,
    'nis',record.nis,
    'class_name',record.class_name,
    'status',record.status,
    'average_score',record.average_score,
    'grades_json',record.grades_json
  ) order by record.class_name,record.student_name),'[]'::jsonb)
  into v_records
  from public.graduation_records record
  join public.students student on student.id=record.student_id
  join public.classes class on class.id=student.class_id
  join public.graduation_campaigns campaign on campaign.id=record.campaign_id
  where campaign.academic_year_id=v_year_id
    and class.grade_level=12
    and (
      (v_teacher_id is not null and exists (
        select 1
        from public.attendance_teacher_subject_assignments assignment
        where assignment.teacher_id=v_teacher_id
          and assignment.class_id=class.id
      ))
      or (v_is_homeroom and class.homeroom_teacher_id=auth.uid())
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',class.id,
    'name',class.name
  ) order by class.name),'[]'::jsonb)
  into v_classes
  from public.classes class
  where class.academic_year_id=v_year_id
    and class.grade_level=12
    and (
      (v_is_homeroom and class.homeroom_teacher_id=auth.uid())
      or (v_teacher_id is not null and exists (
        select 1
        from public.attendance_teacher_subject_assignments assignment
        where assignment.teacher_id=v_teacher_id
          and assignment.class_id=class.id
      ))
    );

  return jsonb_build_object(
    'eligible',v_year_id is not null,
    'role',v_role,
    'is_homeroom',v_is_homeroom,
    'server_now',statement_timestamp(),
    'assignments',v_assignments,
    'classes',v_classes,
    'records',v_records
  );
end;
$$;

revoke all on function public.get_my_graduation_teacher_context() from public, anon;
grant execute on function public.get_my_graduation_teacher_context() to authenticated;

commit;
