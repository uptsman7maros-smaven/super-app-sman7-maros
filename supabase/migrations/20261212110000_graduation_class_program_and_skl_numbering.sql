begin;

do $$
declare
  v_assignment record;
  v_grade record;
  v_assignment_subject_group text;
  v_existing_score numeric;
  v_existing_notes text;
  v_existing_group text;
  v_existing_updated_at timestamptz;
  v_canonical_subject text;
begin
  for v_assignment in
    select assignment.*
    from public.attendance_teacher_subject_assignments assignment
    where lower(btrim(assignment.subject)) in (
      'prakarya', 'pai', 'pendidikan agama islam', 'ppkn', 'seni budaya', 'pjok'
    )
    for update
  loop
    v_canonical_subject := case lower(btrim(v_assignment.subject))
      when 'prakarya' then 'Prakarya dan Kewirausahaan'
      when 'pai' then 'Pendidikan Agama Islam dan Budi Pekerti'
      when 'pendidikan agama islam' then 'Pendidikan Agama Islam dan Budi Pekerti'
      when 'ppkn' then 'Pendidikan Pancasila'
      when 'seni budaya' then 'Seni dan Budaya'
      when 'pjok' then 'Pendidikan Jasmani, Olahraga dan Kesehatan'
    end;

    select assignment.subject_group
    into v_assignment_subject_group
    from public.attendance_teacher_subject_assignments assignment
    where assignment.teacher_id = v_assignment.teacher_id
      and assignment.class_id = v_assignment.class_id
      and lower(btrim(assignment.subject)) = lower(v_canonical_subject)
      and assignment.id <> v_assignment.id
    limit 1
    for update;

    if found then
      update public.attendance_teacher_subject_assignments assignment
      set subject_group = case
        when assignment.subject_group = 'Umum' then v_assignment.subject_group
        else assignment.subject_group
      end
      where assignment.teacher_id = v_assignment.teacher_id
        and assignment.class_id = v_assignment.class_id
        and lower(btrim(assignment.subject)) = lower(v_canonical_subject);

      delete from public.attendance_teacher_subject_assignments
      where id = v_assignment.id;
    else
      update public.attendance_teacher_subject_assignments
      set subject = v_canonical_subject
      where id = v_assignment.id;
    end if;
  end loop;

  for v_grade in
    select grade.*
    from public.graduation_subject_grades grade
    where lower(btrim(grade.subject)) in (
      'prakarya', 'pai', 'pendidikan agama islam', 'ppkn', 'seni budaya', 'pjok'
    )
    for update
  loop
    v_canonical_subject := case lower(btrim(v_grade.subject))
      when 'prakarya' then 'Prakarya dan Kewirausahaan'
      when 'pai' then 'Pendidikan Agama Islam dan Budi Pekerti'
      when 'pendidikan agama islam' then 'Pendidikan Agama Islam dan Budi Pekerti'
      when 'ppkn' then 'Pendidikan Pancasila'
      when 'seni budaya' then 'Seni dan Budaya'
      when 'pjok' then 'Pendidikan Jasmani, Olahraga dan Kesehatan'
    end;

    select grade.score, grade.notes, grade.subject_group, grade.updated_at
    into v_existing_score, v_existing_notes, v_existing_group, v_existing_updated_at
    from public.graduation_subject_grades grade
    where grade.record_id = v_grade.record_id
      and lower(btrim(grade.subject)) = lower(v_canonical_subject)
      and grade.id <> v_grade.id
    limit 1
    for update;

    if found then
      update public.graduation_subject_grades
      set score = case
            when v_grade.updated_at > v_existing_updated_at then coalesce(v_grade.score, v_existing_score)
            else coalesce(v_existing_score, v_grade.score)
          end,
          notes = coalesce(nullif(concat_ws(' / ',
            nullif(btrim(v_existing_notes), ''),
            nullif(btrim(v_grade.notes), '')
          ), ''), ''),
          subject_group = case
            when v_existing_group = 'Umum' then v_grade.subject_group
            else v_existing_group
          end,
          updated_at = greatest(v_existing_updated_at, v_grade.updated_at)
      where record_id = v_grade.record_id
        and lower(btrim(subject)) = lower(v_canonical_subject);

      delete from public.graduation_subject_grades
      where id = v_grade.id;
    else
      update public.graduation_subject_grades
      set subject = v_canonical_subject
      where id = v_grade.id;
    end if;
  end loop;
end;
$$;

update public.graduation_records record
set grades_json = (
  select coalesce(jsonb_agg(
    case lower(btrim(coalesce(grade.value ->> 'subject', '')))
      when 'prakarya' then jsonb_set(grade.value, '{subject}', to_jsonb('Prakarya dan Kewirausahaan'::text))
      when 'pai' then jsonb_set(grade.value, '{subject}', to_jsonb('Pendidikan Agama Islam dan Budi Pekerti'::text))
      when 'pendidikan agama islam' then jsonb_set(grade.value, '{subject}', to_jsonb('Pendidikan Agama Islam dan Budi Pekerti'::text))
      when 'ppkn' then jsonb_set(grade.value, '{subject}', to_jsonb('Pendidikan Pancasila'::text))
      when 'seni budaya' then jsonb_set(grade.value, '{subject}', to_jsonb('Seni dan Budaya'::text))
      when 'pjok' then jsonb_set(grade.value, '{subject}', to_jsonb('Pendidikan Jasmani, Olahraga dan Kesehatan'::text))
      else grade.value
    end order by grade.ordinality
  ), '[]'::jsonb)
  from jsonb_array_elements(record.grades_json) with ordinality as grade(value, ordinality)
)
where exists (
  select 1
  from jsonb_array_elements(record.grades_json) as grade(value)
  where lower(btrim(coalesce(grade.value ->> 'subject', ''))) in (
    'prakarya', 'pai', 'pendidikan agama islam', 'ppkn', 'seni budaya', 'pjok'
  )
);

alter table public.classes
  add column if not exists graduation_program_name text not null default '';

create or replace function public.get_graduation_class_programs(p_academic_year_id uuid)
returns table (
  class_id uuid,
  class_name text,
  graduation_program_name text,
  assigned_subjects text[]
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.has_active_role(array[
    'super_admin'::public.app_role,
    'operator'::public.app_role,
    'kepala_tata_usaha'::public.app_role,
    'kepala_sekolah'::public.app_role
  ]) then
    raise exception 'Akses daftar program kelas kelulusan ditolak.'
      using errcode = '42501';
  end if;

  return query
  select school_class.id,
    school_class.name,
    school_class.graduation_program_name,
    coalesce(array_agg(distinct assignment.subject order by assignment.subject)
      filter (where assignment.subject is not null), array[]::text[])
  from public.classes school_class
  left join public.attendance_teacher_subject_assignments assignment
    on assignment.class_id = school_class.id
  where school_class.academic_year_id = p_academic_year_id
    and school_class.grade_level = 12
  group by school_class.id, school_class.name, school_class.graduation_program_name
  order by school_class.name;
end;
$$;

revoke all on function public.get_graduation_class_programs(uuid) from public, anon;
grant execute on function public.get_graduation_class_programs(uuid) to authenticated;

create or replace function public.save_graduation_class_program(
  p_class_id uuid,
  p_program_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_class public.classes;
  v_program_name text := btrim(coalesce(p_program_name, ''));
  v_updated_records integer := 0;
begin
  if auth.uid() is null or not public.has_active_role(array[
    'super_admin'::public.app_role,
    'operator'::public.app_role,
    'kepala_tata_usaha'::public.app_role
  ]) then
    raise exception 'Akses pengaturan program kelas ditolak.'
      using errcode = '42501';
  end if;

  if length(v_program_name) > 160 then
    raise exception 'Nama program kelas maksimal 160 karakter.';
  end if;

  select school_class.*
  into v_class
  from public.classes school_class
  where school_class.id = p_class_id
    and school_class.grade_level = 12
  for update;

  if not found then
    raise exception 'Kelas XII tidak ditemukan.';
  end if;

  if exists (
    select 1
    from public.graduation_campaigns campaign
    where campaign.academic_year_id = v_class.academic_year_id
      and campaign.is_published
  ) then
    raise exception 'Program kelas tidak dapat diubah setelah pengumuman diterbitkan.';
  end if;

  update public.classes
  set graduation_program_name = v_program_name
  where id = v_class.id;

  update public.graduation_records record
  set program_name = v_program_name,
      updated_at = now()
  from public.graduation_campaigns campaign,
    public.students student
  where record.campaign_id = campaign.id
    and campaign.academic_year_id = v_class.academic_year_id
    and not campaign.is_published
    and record.student_id = student.id
    and student.class_id = v_class.id;
  get diagnostics v_updated_records = row_count;

  return jsonb_build_object(
    'class_id', v_class.id,
    'class_name', v_class.name,
    'graduation_program_name', v_program_name,
    'updated_records', v_updated_records
  );
end;
$$;

revoke all on function public.save_graduation_class_program(uuid, text) from public, anon;
grant execute on function public.save_graduation_class_program(uuid, text) to authenticated;

create or replace function public.generate_graduation_skl_numbers(
  p_campaign_id uuid,
  p_save boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign public.graduation_campaigns;
  v_issue_date date;
  v_prefix text;
  v_month_roman text;
  v_item record;
  v_number text;
  v_results jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not public.has_active_role(array[
    'super_admin'::public.app_role,
    'operator'::public.app_role,
    'kepala_tata_usaha'::public.app_role
  ]) then
    raise exception 'Akses generator nomor SKL ditolak.'
      using errcode = '42501';
  end if;

  select campaign.*
  into v_campaign
  from public.graduation_campaigns campaign
  where campaign.id = p_campaign_id
  for update;

  if not found then
    raise exception 'Kampanye kelulusan tidak ditemukan.';
  end if;

  if p_save and v_campaign.is_published then
    raise exception 'Nomor SKL tidak dapat diubah setelah pengumuman diterbitkan.';
  end if;

  v_issue_date := coalesce(
    v_campaign.sk_date,
    (v_campaign.release_at at time zone 'Asia/Makassar')::date
  );
  v_prefix := regexp_replace(
    coalesce(nullif(btrim(v_campaign.skl_number_prefix), ''), '421.3'),
    '/+$',
    ''
  );
  v_month_roman := case extract(month from v_issue_date)::integer
    when 1 then 'I'
    when 2 then 'II'
    when 3 then 'III'
    when 4 then 'IV'
    when 5 then 'V'
    when 6 then 'VI'
    when 7 then 'VII'
    when 8 then 'VIII'
    when 9 then 'IX'
    when 10 then 'X'
    when 11 then 'XI'
    else 'XII'
  end;

  for v_item in
    select ordered.id,
      ordered.student_name,
      ordered.class_name,
      ordered.nisn,
      ordered.sequence_number
    from (
      select record.id,
        record.student_name,
        record.class_name,
        record.nisn,
        row_number() over (
          order by
            case upper(btrim(record.class_name))
              when 'XII F1' then 1
              when 'XII F2' then 2
              when 'XII F3' then 3
              when 'XII F4' then 4
              else 5
            end,
            lower(btrim(record.class_name)),
            lower(btrim(record.student_name)),
            coalesce(record.nisn, '')
        ) as sequence_number
      from public.graduation_records record
      where record.campaign_id = p_campaign_id
        and record.status = 'LULUS'
    ) ordered
    order by ordered.sequence_number
  loop
    if v_prefix ~* '/xxx/SKL/' then
      v_number := regexp_replace(
        v_prefix,
        '/xxx/SKL/',
        '/' || lpad(v_item.sequence_number::text, 3, '0') || '/SKL/',
        'i'
      );
      v_number := regexp_replace(v_number, '/mm/', '/' || v_month_roman || '/', 'i');
      if v_number ~* '/(YYYY|[0-9]{4})$' then
        v_number := regexp_replace(v_number, '/(YYYY|[0-9]{4})$', '/' || to_char(v_issue_date, 'YYYY'), 'i');
      else
        v_number := v_number || '/' || to_char(v_issue_date, 'YYYY');
      end if;
    else
      v_number := format(
        '%s/%s/SKL/UPT.SMA.07/%s/MRS/DISDIK/%s',
        v_prefix,
        lpad(v_item.sequence_number::text, 3, '0'),
        v_month_roman,
        to_char(v_issue_date, 'YYYY')
      );
    end if;

    if p_save then
      update public.graduation_records
      set skl_number = v_number,
          skl_issue_date = v_issue_date,
          updated_at = now()
      where id = v_item.id;
    end if;

    v_results := v_results || jsonb_build_array(jsonb_build_object(
      'record_id', v_item.id,
      'student_name', v_item.student_name,
      'class_name', v_item.class_name,
      'nisn', v_item.nisn,
      'skl_number', v_number,
      'skl_issue_date', v_issue_date
    ));
  end loop;

  return v_results;
end;
$$;

revoke all on function public.generate_graduation_skl_numbers(uuid, boolean) from public, anon;
grant execute on function public.generate_graduation_skl_numbers(uuid, boolean) to authenticated;

comment on function public.publish_graduation_campaign(uuid, boolean) is
  'Publikasi mensyaratkan sinkron siswa dan data nomor/tanggal SKL untuk siswa LULUS; nilai mapel kosong atau belum lengkap tidak menghalangi publikasi.';

commit;
