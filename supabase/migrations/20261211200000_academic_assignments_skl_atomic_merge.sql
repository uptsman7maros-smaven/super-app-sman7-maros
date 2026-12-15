begin;

alter table public.attendance_teacher_subject_assignments
  add column if not exists subject_group text not null default 'Umum';

alter table public.attendance_teacher_subject_assignments
  drop constraint if exists attendance_teacher_subject_assignments_subject_group_check;
alter table public.attendance_teacher_subject_assignments
  add constraint attendance_teacher_subject_assignments_subject_group_check
  check (subject_group in ('Umum','Pilihan','Muatan Lokal'));

alter table public.graduation_subject_grades
  add column if not exists subject_group text not null default 'Umum';

alter table public.graduation_subject_grades
  drop constraint if exists graduation_subject_grades_subject_group_check;
alter table public.graduation_subject_grades
  add constraint graduation_subject_grades_subject_group_check
  check (subject_group in ('Umum','Pilihan','Muatan Lokal'));

update public.app_module_settings
set is_enabled=true,
    updated_at=now()
where lower(regexp_replace(coalesce(route_key,label,module_key),'[^a-z0-9]','','g'))='akademik';

create or replace function public.get_academic_teacher_assignment_admin()
returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $$
begin
  if not public.superapp_has_active_role(array['super_admin','operator']::text[]) then
    raise exception 'Hanya Administrator yang dapat melihat susunan penugasan Guru-Mapel-Kelas.'
      using errcode='42501';
  end if;

  return jsonb_build_object(
    'classes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',class.id,
        'name',class.name,
        'grade_level',class.grade_level,
        'academic_year_id',class.academic_year_id
      ) order by class.grade_level,class.name)
      from public.classes class
      where exists (
        select 1 from public.academic_years year
        where year.id=class.academic_year_id and year.is_active
      )
    ),'[]'::jsonb),
    'teachers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',teacher.id,
        'profile_id',teacher.profile_id,
        'full_name',teacher.full_name,
        'nip',teacher.nip
      ) order by teacher.full_name)
      from public.teachers teacher
      where coalesce(teacher.primary_role,'') <> ''
        and (coalesce(teacher.primary_role,'')='Guru Mata Pelajaran'
          or coalesce(teacher.staff_category,'')='Guru')
    ),'[]'::jsonb),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',assignment.id,
        'teacher_id',assignment.teacher_id,
        'class_id',assignment.class_id,
        'subject',assignment.subject,
        'subject_group',assignment.subject_group
      ) order by class.name,assignment.subject)
      from public.attendance_teacher_subject_assignments assignment
      join public.classes class on class.id=assignment.class_id
      join public.academic_years year on year.id=class.academic_year_id
      where year.is_active
    ),'[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_academic_teacher_assignment_admin() from public, anon;
grant execute on function public.get_academic_teacher_assignment_admin() to authenticated;

create or replace function public.replace_teacher_subject_assignments(
  p_teacher_id uuid,
  p_assignments jsonb
)
returns void
language plpgsql
security definer
set search_path=''
as $$
begin
  if not public.superapp_has_active_role(array['super_admin','operator']::text[]) then
    raise exception 'Akses penugasan mata pelajaran tidak diizinkan.'
      using errcode='42501';
  end if;

  if not exists (
    select 1 from public.teachers teacher where teacher.id=p_teacher_id
  ) then
    raise exception 'Data guru tidak ditemukan.';
  end if;

  if jsonb_typeof(coalesce(p_assignments,'[]'::jsonb)) <> 'array' then
    raise exception 'Daftar penugasan tidak valid.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_assignments,'[]'::jsonb)) item(value)
    where nullif(btrim(item.value->>'subject'),'') is null
      or nullif(item.value->>'class_id','') is null
      or coalesce(item.value->>'subject_group','Umum') not in ('Umum','Pilihan','Muatan Lokal')
  ) then
    raise exception 'Data penugasan Guru-Mapel-Kelas tidak lengkap atau kelompok mapel tidak valid.';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(coalesce(p_assignments,'[]'::jsonb)) item(value)
    left join public.classes class on class.id=(item.value->>'class_id')::uuid
    left join public.academic_years year on year.id=class.academic_year_id
    where class.id is null or year.is_active is not true
  ) then
    raise exception 'Penugasan hanya boleh menggunakan kelas pada tahun ajaran aktif.';
  end if;

  delete from public.attendance_teacher_subject_assignments assignment
  where assignment.teacher_id=p_teacher_id;

  insert into public.attendance_teacher_subject_assignments(
    teacher_id,class_id,subject,subject_group
  )
  select p_teacher_id,
    (item.value->>'class_id')::uuid,
    btrim(item.value->>'subject'),
    coalesce(nullif(btrim(item.value->>'subject_group'),''),'Umum')
  from jsonb_array_elements(coalesce(p_assignments,'[]'::jsonb)) item(value)
  on conflict do nothing;
end;
$$;

revoke all on function public.replace_teacher_subject_assignments(uuid,jsonb) from public, anon;
grant execute on function public.replace_teacher_subject_assignments(uuid,jsonb) to authenticated;

create or replace function public.save_graduation_teacher_grade(
  p_record_id uuid,
  p_subject text,
  p_score numeric,
  p_notes text default ''
)
returns public.graduation_subject_grades
language plpgsql
security definer
set search_path=''
as $$
declare
  v_teacher_id uuid;
  v_record public.graduation_records;
  v_class public.classes;
  v_grade public.graduation_subject_grades;
  v_subject text;
  v_subject_group text;
begin
  if not public.has_active_role(array['guru'::public.app_role]) then
    raise exception 'Hanya akun guru yang dapat menyimpan nilai SKL.'
      using errcode='42501';
  end if;

  v_subject:=btrim(coalesce(p_subject,''));
  if v_subject='' or length(v_subject)>120 then
    raise exception 'Nama mata pelajaran tidak valid.';
  end if;
  if p_score is not null and (p_score<0 or p_score>100) then
    raise exception 'Nilai harus berada pada rentang 0 sampai 100.';
  end if;

  select teacher.id into v_teacher_id
  from public.teachers teacher
  join public.profiles profile on profile.id=auth.uid()
  where profile.status='active'
    and (teacher.profile_id=profile.id
      or (teacher.profile_id is null and btrim(teacher.nip)=btrim(profile.username)))
  order by (teacher.profile_id=auth.uid()) desc
  limit 1;

  if v_teacher_id is null then
    raise exception 'Akun guru belum tertaut ke Data Induk.';
  end if;

  select record.* into v_record
  from public.graduation_records record
  where record.id=p_record_id;

  if not found then
    raise exception 'Data siswa kelulusan tidak ditemukan.';
  end if;

  select class.* into v_class
  from public.students student
  join public.classes class on class.id=student.class_id
  join public.graduation_campaigns campaign on campaign.id=v_record.campaign_id
  where student.id=v_record.student_id
    and campaign.is_published=false;

  if v_class.id is null then
    raise exception 'Nilai hanya dapat diubah sebelum pengumuman diterbitkan.';
  end if;

  select assignment.subject_group into v_subject_group
  from public.attendance_teacher_subject_assignments assignment
  where assignment.teacher_id=v_teacher_id
    and assignment.class_id=v_class.id
    and lower(btrim(assignment.subject))=lower(v_subject)
  limit 1;

  if v_subject_group is null then
    raise exception 'Mata pelajaran dan kelas tersebut belum ditugaskan kepada Anda.';
  end if;

  insert into public.graduation_subject_grades(
    campaign_id,record_id,subject,subject_group,score,notes,
    teacher_id,created_by,updated_by
  )
  values(
    v_record.campaign_id,v_record.id,v_subject,v_subject_group,p_score,coalesce(p_notes,''),
    v_teacher_id,auth.uid(),auth.uid()
  )
  on conflict (record_id, subject)
  do update set
    subject_group=excluded.subject_group,
    score=excluded.score,
    notes=excluded.notes,
    teacher_id=excluded.teacher_id,
    updated_by=auth.uid(),
    updated_at=now()
  returning * into v_grade;

  update public.graduation_records record
  set grades_json=(
    select coalesce(
      jsonb_agg(
        grade_item
        order by lower(btrim(grade_item->>'subject'))
      ),
      '[]'::jsonb
    )
    from (
      select value as grade_item
      from jsonb_array_elements(record.grades_json) value
      where lower(btrim(coalesce(value->>'subject','')))<>lower(v_subject)
      union all
      select jsonb_build_object(
        'subject',v_grade.subject,
        'score',v_grade.score,
        'group',v_grade.subject_group,
        'notes',v_grade.notes
      )
    ) merged
  ),
  average_score=(
    select avg((value->>'score')::numeric)
    from jsonb_array_elements((
      select grades_json
      from public.graduation_records current_record
      where current_record.id=record.id
    )) value
    where value->>'score' is not null
      and btrim(value->>'score') <> ''
      and (value->>'score') ~ '^[0-9]+([.,][0-9]+)?$'
  ),
  updated_at=now()
  where record.id=v_record.id;

  return v_grade;
end;
$$;

revoke all on function public.save_graduation_teacher_grade(uuid,text,numeric,text) from public, anon;
grant execute on function public.save_graduation_teacher_grade(uuid,text,numeric,text) to authenticated;

commit;
