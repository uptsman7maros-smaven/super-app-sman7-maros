begin;

create or replace function public.save_graduation_teacher_grade(
  p_record_id uuid,
  p_subject text,
  p_score numeric,
  p_notes text default ''
)
returns public.graduation_subject_grades
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_teacher_id uuid;
  v_record public.graduation_records;
  v_class public.classes;
  v_grade public.graduation_subject_grades;
  v_merged_grades jsonb;
  v_average_score numeric;
begin
  if not public.has_active_role(array['guru'::public.app_role]) then
    raise exception 'Hanya akun guru yang dapat menyimpan nilai SKL.'
      using errcode = '42501';
  end if;
  if p_subject is null or length(btrim(p_subject)) = 0 or length(p_subject) > 120 then
    raise exception 'Nama mata pelajaran tidak valid.';
  end if;
  if p_score is not null and (p_score < 0 or p_score > 100) then
    raise exception 'Nilai harus berada pada rentang 0 sampai 100.';
  end if;

  select teacher.id into v_teacher_id
  from public.teachers teacher
  join public.profiles profile on profile.id = auth.uid()
  where teacher.profile_id = profile.id
     or (teacher.profile_id is null and btrim(teacher.nip) = btrim(profile.username))
  order by (teacher.profile_id = auth.uid()) desc
  limit 1;
  if v_teacher_id is null then raise exception 'Akun guru belum tertaut ke Data Induk.'; end if;

  select record.* into v_record
  from public.graduation_records record
  where record.id = p_record_id
  for update;
  if not found then raise exception 'Data siswa kelulusan tidak ditemukan.'; end if;

  select class.* into v_class
  from public.students student
  join public.classes class on class.id = student.class_id
  join public.graduation_campaigns campaign on campaign.id = v_record.campaign_id
  where student.id = v_record.student_id
    and campaign.is_published = false;
  if v_class.id is null then raise exception 'Nilai hanya dapat diubah sebelum pengumuman diterbitkan.'; end if;

  if not exists (
    select 1
    from public.attendance_teacher_subject_assignments assignment
    where assignment.teacher_id = v_teacher_id
      and assignment.class_id = v_class.id
      and lower(btrim(assignment.subject)) = lower(btrim(p_subject))
  ) then raise exception 'Mata pelajaran dan kelas tersebut belum ditugaskan kepada Anda.'; end if;

  insert into public.graduation_subject_grades (
    campaign_id, record_id, subject, score, notes, teacher_id, created_by, updated_by
  )
  values (
    v_record.campaign_id, v_record.id, btrim(p_subject), p_score, coalesce(p_notes,''),
    v_teacher_id, auth.uid(), auth.uid()
  )
  on conflict (record_id, subject)
  do update set
    score = excluded.score,
    notes = excluded.notes,
    teacher_id = excluded.teacher_id,
    updated_by = auth.uid(),
    updated_at = now()
  returning * into v_grade;

  with existing as (
    select
      lower(btrim(item.value ->> 'subject')) as subject_key,
      item.value as grade,
      item.ordinality
    from jsonb_array_elements(coalesce(v_record.grades_json, '[]'::jsonb))
      with ordinality as item(value, ordinality)
    where jsonb_typeof(item.value) = 'object'
      and nullif(btrim(item.value ->> 'subject'), '') is not null
  ),
  existing_one as (
    select distinct on (subject_key) subject_key, grade
    from existing
    order by subject_key, ordinality
  ),
  submitted as (
    select distinct on (lower(btrim(grade.subject)))
      lower(btrim(grade.subject)) as subject_key,
      grade.subject,
      grade.score,
      grade.notes
    from public.graduation_subject_grades grade
    where grade.record_id = v_record.id
    order by lower(btrim(grade.subject)), grade.updated_at desc
  ),
  merged as (
    select
      coalesce(existing_one.grade, '{}'::jsonb)
        || jsonb_build_object(
          'subject', submitted.subject,
          'score', submitted.score,
          'notes', submitted.notes
        ) as grade
    from submitted
    left join existing_one using (subject_key)
    union all
    select existing_one.grade
    from existing_one
    where not exists (
      select 1 from submitted where submitted.subject_key = existing_one.subject_key
    )
  )
  select coalesce(jsonb_agg(merged.grade order by lower(merged.grade ->> 'subject')), '[]'::jsonb)
  into v_merged_grades
  from merged;

  select avg((grade.value ->> 'score')::numeric)
  into v_average_score
  from jsonb_array_elements(v_merged_grades) grade(value)
  where coalesce(grade.value ->> 'score', '') ~ '^[0-9]+(\.[0-9]+)?$';

  update public.graduation_records record
  set grades_json = v_merged_grades,
      average_score = v_average_score,
      updated_at = now()
  where record.id = v_record.id;

  return v_grade;
end;
$$;

revoke all on function public.save_graduation_teacher_grade(uuid,text,numeric,text) from public, anon;
grant execute on function public.save_graduation_teacher_grade(uuid,text,numeric,text) to authenticated;

commit;
