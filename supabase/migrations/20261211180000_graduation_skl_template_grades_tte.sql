begin;

alter table public.graduation_campaigns
  add column if not exists skl_template_html text not null default '',
  add column if not exists skl_letterhead_slot text not null default '1'
    check (skl_letterhead_slot in ('1','2','3')),
  add column if not exists skl_fields_schema jsonb not null default '[]'::jsonb;

alter table public.graduation_records
  add column if not exists tte_status text not null default 'BELUM_DIMINTA'
    check (tte_status in ('BELUM_DIMINTA','MENUNGGU_TTE','SUDAH_DITANDATANGANI','GAGAL')),
  add column if not exists tte_request_id uuid,
  add column if not exists tte_signed_html text,
  add column if not exists tte_updated_at timestamptz;

create table if not exists public.graduation_subject_grades (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.graduation_campaigns(id) on delete cascade,
  record_id uuid not null references public.graduation_records(id) on delete cascade,
  subject text not null check (length(btrim(subject)) between 1 and 120),
  score numeric(5,2) check (score is null or (score >= 0 and score <= 100)),
  notes text not null default '',
  teacher_id uuid references public.teachers(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists graduation_subject_grades_record_subject_idx
  on public.graduation_subject_grades(record_id, subject);
create index if not exists graduation_subject_grades_campaign_idx
  on public.graduation_subject_grades(campaign_id);

alter table public.graduation_subject_grades enable row level security;
revoke all on public.graduation_subject_grades from public, anon;
grant select, insert, update on public.graduation_subject_grades to authenticated;

drop policy if exists graduation_subject_grades_admin_all on public.graduation_subject_grades;
create policy graduation_subject_grades_admin_all
  on public.graduation_subject_grades
  for all
  to authenticated
  using (public.has_active_role(array[
    'super_admin'::public.app_role,
    'operator'::public.app_role,
    'kepala_tata_usaha'::public.app_role
  ]))
  with check (public.has_active_role(array[
    'super_admin'::public.app_role,
    'operator'::public.app_role,
    'kepala_tata_usaha'::public.app_role
  ]));

create or replace function public.save_graduation_skl_format(
  p_campaign_id uuid,
  p_template_html text,
  p_letterhead_slot text,
  p_fields_schema jsonb
)
returns public.graduation_campaigns
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_campaign public.graduation_campaigns;
begin
  if not public.has_active_role(array[
    'super_admin'::public.app_role,
    'operator'::public.app_role,
    'kepala_sekolah'::public.app_role,
    'kepala_tata_usaha'::public.app_role
  ]) then
    raise exception 'Anda tidak memiliki hak mengatur format SKL.'
      using errcode = '42501';
  end if;
  if p_template_html is null or length(p_template_html) > 500000 then
    raise exception 'Format HTML SKL tidak valid.';
  end if;
  if p_letterhead_slot not in ('1','2','3') then
    raise exception 'Pilihan kop surat tidak valid.';
  end if;
  if p_fields_schema is null or jsonb_typeof(p_fields_schema) <> 'array' then
    raise exception 'Daftar field SKL tidak valid.';
  end if;

  update public.graduation_campaigns
  set skl_template_html = p_template_html,
      skl_letterhead_slot = p_letterhead_slot,
      skl_fields_schema = p_fields_schema,
      updated_at = now()
  where id = p_campaign_id
  returning * into v_campaign;
  if not found then raise exception 'Kampanye kelulusan tidak ditemukan.'; end if;
  return v_campaign;
end;
$$;

revoke all on function public.save_graduation_skl_format(uuid,text,text,jsonb) from public, anon;
grant execute on function public.save_graduation_skl_format(uuid,text,text,jsonb) to authenticated;

create or replace function public.get_my_graduation_teacher_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_teacher_id uuid;
  v_year_id uuid;
  v_assignments jsonb := '[]'::jsonb;
  v_records jsonb := '[]'::jsonb;
  v_classes jsonb := '[]'::jsonb;
begin
  v_role := public.letter_current_role();
  if v_role is null then
    v_role := case
      when public.has_active_role(array['wali_kelas'::public.app_role]) then 'wali_kelas'
      when public.has_active_role(array['guru'::public.app_role]) then 'guru'
      else null
    end;
  end if;
  if v_role not in ('guru','wali_kelas') then
    raise exception 'Akses konteks nilai kelulusan ditolak.'
      using errcode = '42501';
  end if;

  select ay.id into v_year_id
  from public.academic_years ay
  where ay.is_active
  order by ay.start_date desc
  limit 1;

  select teacher.id into v_teacher_id
  from public.teachers teacher
  join public.profiles profile
    on profile.id = auth.uid()
   and profile.status = 'active'
   and (teacher.profile_id = profile.id
     or (teacher.profile_id is null and btrim(teacher.nip) = btrim(profile.username)))
  order by (teacher.profile_id = auth.uid()) desc
  limit 1;

  if v_year_id is not null and v_teacher_id is not null then
    select coalesce(jsonb_agg(jsonb_build_object(
      'assignment_id', assignment.id,
      'subject', assignment.subject,
      'class_id', class.id,
      'class_name', class.name
    ) order by class.name, assignment.subject), '[]'::jsonb)
    into v_assignments
    from public.attendance_teacher_subject_assignments assignment
    join public.classes class on class.id = assignment.class_id
    where assignment.teacher_id = v_teacher_id
      and class.academic_year_id = v_year_id
      and class.grade_level = 12;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'record_id', record.id,
    'student_id', record.student_id,
    'student_name', record.student_name,
    'nisn', record.nisn,
    'nis', record.nis,
    'class_name', record.class_name,
    'status', record.status,
    'grades_json', record.grades_json
  ) order by record.class_name, record.student_name), '[]'::jsonb)
  into v_records
  from public.graduation_records record
  join public.students student on student.id = record.student_id
  join public.classes class on class.id = student.class_id
  join public.graduation_campaigns campaign on campaign.id = record.campaign_id
  where campaign.academic_year_id = v_year_id
    and class.grade_level = 12
    and (
      (v_role = 'guru' and v_teacher_id is not null
        and exists (
          select 1 from public.attendance_teacher_subject_assignments assignment
          where assignment.teacher_id = v_teacher_id
            and assignment.class_id = class.id
        ))
      or (v_role = 'wali_kelas' and class.homeroom_teacher_id = auth.uid())
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', class.id,
    'name', class.name
  ) order by class.name), '[]'::jsonb)
  into v_classes
  from public.classes class
  where class.academic_year_id = v_year_id
    and class.grade_level = 12
    and (
      class.homeroom_teacher_id = auth.uid()
      or (v_teacher_id is not null and exists (
        select 1 from public.attendance_teacher_subject_assignments assignment
        where assignment.teacher_id = v_teacher_id
          and assignment.class_id = class.id
      ))
    );

  return jsonb_build_object(
    'eligible', v_year_id is not null,
    'role', v_role,
    'server_now', statement_timestamp(),
    'assignments', v_assignments,
    'classes', v_classes,
    'records', v_records
  );
end;
$$;

revoke all on function public.get_my_graduation_teacher_context() from public, anon;
grant execute on function public.get_my_graduation_teacher_context() to authenticated;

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
  v_campaign public.graduation_campaigns;
  v_grade public.graduation_subject_grades;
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
  where record.id = p_record_id;
  if not found then raise exception 'Data siswa kelulusan tidak ditemukan.'; end if;

  select class.*
  into v_class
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

  update public.graduation_records record
  set grades_json = (
    select coalesce(jsonb_agg(
      jsonb_build_object('subject', grade.subject, 'score', grade.score, 'notes', grade.notes)
      order by grade.subject
    ), '[]'::jsonb)
    from public.graduation_subject_grades grade
    where grade.record_id = record.id
  ),
  average_score = (
    select avg(grade.score)
    from public.graduation_subject_grades grade
    where grade.record_id = record.id
      and grade.score is not null
  ),
  updated_at = now()
  where record.id = v_record.id;

  return v_grade;
end;
$$;

revoke all on function public.save_graduation_teacher_grade(uuid,text,numeric,text) from public, anon;
grant execute on function public.save_graduation_teacher_grade(uuid,text,numeric,text) to authenticated;

create or replace function public.request_graduation_skl_tte()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_record public.graduation_records;
  v_campaign public.graduation_campaigns;
  v_student public.students;
  v_template public.letter_templates;
  v_request public.letter_requests;
  v_request_id uuid;
begin
  if not public.has_active_role(array['siswa'::public.app_role]) then
    raise exception 'Hanya akun siswa yang dapat mengajukan TTE SKL.'
      using errcode = '42501';
  end if;

  select record.*
  into v_record
  from public.students student
  join public.classes class on class.id = student.class_id
  join public.graduation_records record on record.student_id = student.id
  join public.graduation_campaigns campaign on campaign.id = record.campaign_id
  where student.profile_id = auth.uid()
    and student.status = 'Active'
    and class.grade_level = 12
    and campaign.is_published
    and now() >= campaign.release_at
    and record.status = 'LULUS'
  limit 1;
  if v_record.id is not null then
    select campaign.* into v_campaign
    from public.graduation_campaigns campaign
    where campaign.id = v_record.campaign_id;
    select student.* into v_student
    from public.students student
    where student.id = v_record.student_id;
  end if;

  if v_record.id is null then raise exception 'SKL siswa belum tersedia untuk permintaan TTE.'; end if;
  if not v_campaign.tte_enabled then raise exception 'Permintaan TTE SKL belum diaktifkan administrator.'; end if;
  if v_record.tte_request_id is not null then
    return jsonb_build_object(
      'request_id', v_record.tte_request_id,
      'status', v_record.tte_status,
      'message', 'Permintaan TTE sudah tercatat.'
    );
  end if;

  select template.* into v_template
  from public.letter_templates template
  where template.name = 'SKL (Permintaan TTE Kelulusan)'
    and template.is_active
  limit 1;

  if v_template.id is null then
    raise exception 'Template persuratan SKL belum disiapkan administrator.';
  end if;

  insert into public.letter_requests (
    template_id, requester_id, requester_name, requester_nip, requester_position,
    subject, form_data, status, submitted_at
  )
  values (
    v_template.id, auth.uid(), v_student.full_name, v_student.nisn, 'Siswa',
    'Permintaan TTE SKL - ' || v_student.full_name,
    jsonb_build_object(
      'request_tte_kepsek', true,
      'graduation_record_id', v_record.id,
      'student_name', v_student.full_name,
      'nisn', v_student.nisn,
      'template_source', 'graduation_skl'
    ),
    'submitted', now()
  )
  returning id into v_request_id;

  update public.graduation_records
  set tte_status = 'MENUNGGU_TTE',
      tte_request_id = v_request_id,
      tte_updated_at = now()
  where id = v_record.id;

  insert into public.letter_notifications(user_id,title,body,link)
  select profile.id,
    'Permintaan TTE SKL',
    'Ada permintaan TTE SKL siswa yang perlu diproses.',
    '/persuratan/persetujuan'
  from public.profiles profile
  where profile.status = 'active'
    and profile.role::text in ('super_admin','kepala_tata_usaha','kepala_sekolah');

  return jsonb_build_object(
    'request_id', v_request_id,
    'status', 'MENUNGGU_TTE',
    'message', 'Permintaan TTE SKL dikirim ke modul persuratan.'
  );
end;
$$;

revoke all on function public.request_graduation_skl_tte() from public, anon;
grant execute on function public.request_graduation_skl_tte() to authenticated;

create or replace function public.get_my_graduation_skl()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_record public.graduation_records;
  v_campaign public.graduation_campaigns;
  v_student public.students;
  v_class public.classes;
  v_school public.school_settings;
begin
  if not public.has_active_role(array['siswa'::public.app_role]) then
    raise exception 'Akses SKL ditolak.'
      using errcode = '42501';
  end if;

  select record.*
  into v_record
  from public.students student
  join public.classes class on class.id = student.class_id
  join public.graduation_records record on record.student_id = student.id
  join public.graduation_campaigns campaign on campaign.id = record.campaign_id
  left join public.school_settings school on school.id = 1
  where student.profile_id = auth.uid()
    and student.status = 'Active'
    and class.grade_level = 12
    and campaign.is_published
    and now() >= campaign.release_at
  limit 1;

  if v_record.id is not null then
    select campaign.* into v_campaign
    from public.graduation_campaigns campaign
    where campaign.id = v_record.campaign_id;
    select student.* into v_student
    from public.students student
    where student.id = v_record.student_id;
    select class.* into v_class
    from public.classes class
    where class.id = v_student.class_id;
    select school.* into v_school
    from public.school_settings school
    where school.id = 1;
  end if;

  if v_record.id is null then
    return jsonb_build_object(
      'available', false,
      'message', 'SKL belum tersedia.'
    );
  end if;

  return jsonb_build_object(
    'available', v_record.status = 'LULUS',
    'template_html', v_campaign.skl_template_html,
    'letterhead_slot', v_campaign.skl_letterhead_slot,
    'fields_schema', v_campaign.skl_fields_schema,
    'tte_status', v_record.tte_status,
    'tte_request_id', v_record.tte_request_id,
    'tte_signed_html', v_record.tte_signed_html,
    'record', jsonb_build_object(
      'student_name', v_student.full_name,
      'birth_info', case
        when nullif(btrim(v_record.birth_info),'') is not null then v_record.birth_info
        else v_student.birth_date::text
      end,
      'nis', v_student.nis,
      'nisn', v_student.nisn,
      'class_name', v_class.name,
      'program_name', v_record.program_name,
      'npsn', v_school.npsn,
      'school_name', v_school.school_name,
      'skl_number', v_record.skl_number,
      'skl_issue_date', v_record.skl_issue_date,
      'average_score', v_record.average_score,
      'grades_json', v_record.grades_json,
      'verification_token', v_record.verification_token
    )
  );
end;
$$;

revoke all on function public.get_my_graduation_skl() from public, anon;
grant execute on function public.get_my_graduation_skl() to authenticated;

create or replace function public.sync_graduation_tte_issued()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.letter_requests;
  v_record_id text;
begin
  if tg_op not in ('INSERT','UPDATE') or new.request_id is null then
    return new;
  end if;
  select * into v_request
  from public.letter_requests
  where id = new.request_id;
  v_record_id := v_request.form_data ->> 'graduation_record_id';
  if v_record_id is null or v_record_id = '' then
    return new;
  end if;

  update public.graduation_records
  set tte_status = 'SUDAH_DITANDATANGANI',
      tte_signed_html = coalesce(new.tte_html_snapshot, new.html_snapshot),
      tte_updated_at = now()
  where id = v_record_id::uuid;
  return new;
end;
$$;

revoke all on function public.sync_graduation_tte_issued() from public, anon;

drop trigger if exists graduation_sync_tte_issued on public.letter_issued;
create trigger graduation_sync_tte_issued
after insert or update on public.letter_issued
for each row execute function public.sync_graduation_tte_issued();

insert into public.letter_categories(code,name,is_active)
values ('SKL','Surat Keterangan Kelulusan',true)
on conflict (code) do update set name = excluded.name, is_active = true;

insert into public.letter_templates(
  category_id,name,description,subject,html_content,fields_schema,
  requires_principal_approval,requires_number,is_active,available_to_teacher,hide_requester_identity
)
select category.id,
  'SKL (Permintaan TTE Kelulusan)',
  'Template pengalihan otomatis permintaan TTE Surat Keterangan Lulus dari modul kelulusan.',
  'Permintaan TTE SKL',
  '<article>{skl_html}</article>',
  '[{"name":"skl_html","label":"Isi SKL","type":"textarea","required":true}]'::jsonb,
  true,false,true,true,true
from public.letter_categories category
where category.code = 'SKL'
on conflict do nothing;

commit;
