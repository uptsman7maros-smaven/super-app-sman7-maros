begin;

alter table public.students
  add column if not exists birth_place text default '';

create or replace function public.graduation_skl_escape_html(p_value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select replace(
    replace(
      replace(
        replace(
          replace(
            replace(coalesce(p_value, ''), '&', '&amp;'),
            '<', '&lt;'
          ),
          '>', '&gt;'
        ),
        '"', '&quot;'
      ),
      '''', '&#39;'
    ),
    '{', '&#123;'
  );
$$;

revoke all on function public.graduation_skl_escape_html(text) from public, anon, authenticated;

create or replace function public.sync_graduation_student_identity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.graduation_records record
  set student_name = new.full_name,
      nis = new.nis,
      nisn = new.nisn,
      birth_info = concat_ws(
        ', ',
        nullif(btrim(new.birth_place), ''),
        case when new.birth_date is not null then to_char(new.birth_date, 'DD-MM-YYYY') else null end
      ),
      class_name = coalesce(class.name, ''),
      program_name = coalesce(nullif(class.graduation_program_name, ''), record.program_name),
      user_id = new.profile_id,
      updated_at = now()
  from public.graduation_campaigns campaign
  left join public.classes class on class.id = new.class_id
  where record.student_id = new.id
    and campaign.id = record.campaign_id
    and campaign.is_published = false;
  return new;
end;
$$;

drop trigger if exists graduation_sync_student_identity on public.students;
create trigger graduation_sync_student_identity
after insert or update on public.students
for each row execute function public.sync_graduation_student_identity();

update public.graduation_records record
set student_name = student.full_name,
    nis = student.nis,
    nisn = student.nisn,
    birth_info = concat_ws(
      ', ',
      nullif(btrim(student.birth_place), ''),
      case when student.birth_date is not null then to_char(student.birth_date, 'DD-MM-YYYY') else null end
    ),
    class_name = coalesce(class.name, ''),
    program_name = coalesce(nullif(class.graduation_program_name, ''), record.program_name),
    user_id = student.profile_id,
    updated_at = now()
from public.students student
left join public.classes class on class.id = student.class_id
where record.student_id = student.id
  and exists (
    select 1 from public.graduation_campaigns campaign
    where campaign.id = record.campaign_id and campaign.is_published = false
  );

create or replace function public.render_graduation_skl_html(p_record_id uuid)
returns text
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
  v_html text;
  v_birth_info text;
  v_program text;
  v_grades_table text;
  v_values jsonb;
  v_token record;
  v_field jsonb;
  v_value text;
begin
  select record.* into v_record
  from public.graduation_records record
  where record.id = p_record_id;
  if not found then raise exception 'Data SKL tidak ditemukan.'; end if;

  select campaign.* into v_campaign
  from public.graduation_campaigns campaign
  where campaign.id = v_record.campaign_id
    and campaign.is_published
    and now() >= campaign.release_at;
  if not found then raise exception 'SKL belum dirilis.'; end if;

  select student.* into v_student
  from public.students student
  where student.id = v_record.student_id;
  select class.* into v_class
  from public.classes class
  where class.id = v_student.class_id;
  select school.* into v_school
  from public.school_settings school
  where school.id = 1;

  v_birth_info := coalesce(
    nullif(concat_ws(
      ', ',
      nullif(btrim(v_student.birth_place), ''),
      case when v_student.birth_date is not null then to_char(v_student.birth_date, 'DD-MM-YYYY') else null end
    ), ''),
    nullif(btrim(v_record.birth_info), ''),
    'Belum tersedia'
  );
  v_program := coalesce(
    nullif(btrim(v_class.graduation_program_name), ''),
    nullif(btrim(v_record.program_name), ''),
    '—'
  );
  select '<table><thead><tr><th>Mata Pelajaran</th><th>Nilai</th><th>Keterangan</th></tr></thead><tbody>'
    || coalesce(string_agg(
      '<tr><td>' || public.graduation_skl_escape_html(coalesce(grade.value ->> 'subject', '')) || '</td><td>'
      || public.graduation_skl_escape_html(coalesce(grade.value ->> 'score', '—')) || '</td><td>'
      || public.graduation_skl_escape_html(coalesce(nullif(grade.value ->> 'group', ''), nullif(grade.value ->> 'notes', ''), '—'))
      || '</td></tr>',
      '' order by grade.value ->> 'subject'
    ), '')
    || '</tbody></table>'
  into v_grades_table
  from jsonb_array_elements(coalesce(v_record.grades_json, '[]'::jsonb)) grade(value);

  v_values := jsonb_build_object(
    'student_name', coalesce(v_student.full_name, '—'),
    'nama_siswa', coalesce(v_student.full_name, '—'),
    'birth_info', v_birth_info,
    'tempat_tanggal_lahir', v_birth_info,
    'nis', coalesce(v_student.nis, '—'),
    'nisn', coalesce(v_student.nisn, '—'),
    'npsn', coalesce(v_school.npsn::text, '—'),
    'school_name', coalesce(v_school.school_name, 'UPT SMA NEGERI 7 MAROS'),
    'satuan_pendidikan', coalesce(v_school.school_name, 'UPT SMA NEGERI 7 MAROS'),
    'class_name', coalesce(v_class.name, v_record.class_name, '—'),
    'kelas', coalesce(v_class.name, v_record.class_name, '—'),
    'program_name', v_program,
    'peminatan', v_program,
    'status_kelulusan', case
      when v_record.status = 'LULUS' then 'LULUS'
      when v_record.status = 'TIDAK_LULUS' then 'TIDAK LULUS'
      else 'DITUNDA'
    end,
    'skl_number', coalesce(nullif(v_record.skl_number, ''), '—'),
    'nomor_skl', coalesce(nullif(v_record.skl_number, ''), '—'),
    'skl_issue_date', coalesce(to_char(v_record.skl_issue_date, 'DD-MM-YYYY'), '—'),
    'tanggal_terbit', coalesce(to_char(v_record.skl_issue_date, 'DD-MM-YYYY'), '—'),
    'average_score', coalesce(v_record.average_score::text, '—'),
    'rata_rata_nilai', coalesce(v_record.average_score::text, '—'),
    'nama_kepala_sekolah', coalesce(nullif(v_campaign.headmaster_name, ''), nullif(v_school.principal_name, ''), '—'),
    'nip_kepala_sekolah', coalesce(nullif(v_campaign.headmaster_nip, ''), nullif(v_school.principal_nip, ''), '—'),
    'grades_table', v_grades_table,
    'tabel_nilai', v_grades_table
  );

  for v_field in
    select item.value
    from jsonb_array_elements(coalesce(v_campaign.skl_fields_schema, '[]'::jsonb)) item(value)
    where item.value ->> 'source' = 'manual'
      and coalesce(item.value ->> 'name', '') ~ '^[a-zA-Z0-9_]+$'
  loop
    v_values := v_values || jsonb_build_object(
      v_field ->> 'name',
      coalesce(v_field ->> 'value', '—')
    );
  end loop;

  v_html := coalesce(nullif(v_campaign.skl_template_html, ''), '<h1>SURAT KETERANGAN LULUS</h1><p>Nomor: {{nomor_skl}}</p><p>{{nama_siswa}} · {{kelas}} · {{peminatan}}</p>{{tabel_nilai}}');
  for v_token in select key, value from jsonb_each_text(v_values)
  loop
    v_value := case
      when v_token.key in ('grades_table', 'tabel_nilai') then v_token.value
      else public.graduation_skl_escape_html(v_token.value)
    end;
    v_html := replace(v_html, '{{' || v_token.key || '}}', v_value);
    v_html := replace(v_html, '{' || v_token.key || '}', v_value);
  end loop;
  return v_html;
end;
$$;

revoke all on function public.render_graduation_skl_html(uuid) from public, anon, authenticated;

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
  v_request_id uuid;
begin
  if not public.has_active_role(array['siswa'::public.app_role]) then
    raise exception 'Hanya akun siswa yang dapat mengajukan TTE SKL.'
      using errcode = '42501';
  end if;

  select record.* into v_record
  from public.students student
  join public.classes class on class.id = student.class_id
  join public.graduation_records record on record.student_id = student.id
  join public.graduation_campaigns campaign on campaign.id = record.campaign_id
  where student.profile_id = auth.uid()
    and student.status = 'Active'
    and class.grade_level = 12
    and campaign.is_published
    and now() >= campaign.release_at
    and campaign.allow_skl_download
    and record.status = 'LULUS'
  limit 1
  for update of record;
  if not found then raise exception 'SKL siswa belum tersedia untuk permintaan TTE.'; end if;

  select campaign.* into v_campaign
  from public.graduation_campaigns campaign
  where campaign.id = v_record.campaign_id;
  select student.* into v_student
  from public.students student
  where student.id = v_record.student_id;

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
  if not found then raise exception 'Template persuratan SKL belum disiapkan administrator.'; end if;

  insert into public.letter_requests (
    template_id, requester_id, requester_name, requester_nip, requester_position,
    subject, form_data, status, submitted_at, tte_kepsek_slots
  )
  values (
    v_template.id, auth.uid(), v_student.full_name, v_student.nisn, 'Siswa',
    'Permintaan TTE SKL - ' || v_student.full_name,
    jsonb_build_object(
      'request_tte_kepsek', true,
      'graduation_record_id', v_record.id,
      'student_name', v_student.full_name,
      'nisn', v_student.nisn,
      'template_source', 'graduation_skl',
      'skl_html', public.render_graduation_skl_html(v_record.id),
      'skl_letterhead_slot', v_campaign.skl_letterhead_slot
    ),
    'submitted', now(), '[1]'::jsonb
  )
  returning id into v_request_id;

  update public.graduation_records
  set tte_status = 'MENUNGGU_TTE',
      tte_request_id = v_request_id,
      tte_updated_at = now()
  where id = v_record.id;

  insert into public.letter_notifications(user_id, title, body, link)
  select profile.id,
    'Permintaan TTE SKL',
    'Ada permintaan TTE SKL siswa yang perlu diproses.',
    '/persuratan/persetujuan'
  from public.profiles profile
  where profile.status = 'active'
    and profile.role::text in ('super_admin', 'kepala_tata_usaha', 'kepala_sekolah');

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
  v_birth_info text;
  v_has_record boolean := false;
begin
  if not public.has_active_role(array['siswa'::public.app_role]) then
    raise exception 'Akses SKL ditolak.'
      using errcode = '42501';
  end if;

  select record.* into v_record
  from public.students student
  join public.classes class on class.id = student.class_id
  join public.graduation_records record on record.student_id = student.id
  join public.graduation_campaigns campaign on campaign.id = record.campaign_id
  where student.profile_id = auth.uid()
    and student.status = 'Active'
    and class.grade_level = 12
    and campaign.is_published
    and now() >= campaign.release_at
  limit 1;
  v_has_record := found;

  if v_has_record then
    select campaign.* into v_campaign from public.graduation_campaigns campaign where campaign.id = v_record.campaign_id;
    select student.* into v_student from public.students student where student.id = v_record.student_id;
    select class.* into v_class from public.classes class where class.id = v_student.class_id;
    select school.* into v_school from public.school_settings school where school.id = 1;
  end if;

  if not v_has_record then
    return jsonb_build_object('available', false, 'message', 'SKL belum tersedia.');
  end if;

  v_birth_info := coalesce(
    nullif(concat_ws(
      ', ',
      nullif(btrim(v_student.birth_place), ''),
      case when v_student.birth_date is not null then to_char(v_student.birth_date, 'DD-MM-YYYY') else null end
    ), ''),
    nullif(btrim(v_record.birth_info), ''),
    'Belum tersedia'
  );
  return jsonb_build_object(
    'available', v_record.status = 'LULUS' and v_campaign.allow_skl_download,
    'template_html', v_campaign.skl_template_html,
    'letterhead_slot', v_campaign.skl_letterhead_slot,
    'fields_schema', v_campaign.skl_fields_schema,
    'tte_status', v_record.tte_status,
    'tte_request_id', v_record.tte_request_id,
    'tte_signed_html', case when v_record.status = 'LULUS' then v_record.tte_signed_html else null end,
    'record', jsonb_build_object(
      'student_name', v_student.full_name,
      'birth_info', v_birth_info,
      'nis', v_student.nis,
      'nisn', v_student.nisn,
      'class_name', v_class.name,
      'program_name', coalesce(nullif(v_class.graduation_program_name, ''), v_record.program_name, ''),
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

create or replace function public.get_my_graduation_teacher_context()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_is_homeroom boolean := false;
  v_teacher_id uuid;
  v_year_id uuid;
  v_assignments jsonb := '[]'::jsonb;
  v_records jsonb := '[]'::jsonb;
  v_classes jsonb := '[]'::jsonb;
begin
  v_is_homeroom := public.has_active_role(array['wali_kelas'::public.app_role]);
  if public.has_active_role(array['guru'::public.app_role]) then
    v_role := 'guru';
  elsif v_is_homeroom then
    v_role := 'wali_kelas';
  else
    raise exception 'Akses konteks nilai kelulusan ditolak.'
      using errcode = '42501';
  end if;

  select year.id into v_year_id
  from public.academic_years year
  where year.is_active
  order by year.start_date desc
  limit 1;

  select teacher.id into v_teacher_id
  from public.teachers teacher
  join public.profiles profile on profile.id = auth.uid() and profile.status = 'active'
  where teacher.profile_id = profile.id
     or (teacher.profile_id is null and btrim(teacher.nip) = btrim(profile.username))
  order by (teacher.profile_id = auth.uid()) desc
  limit 1;

  if v_year_id is not null and v_teacher_id is not null then
    select coalesce(jsonb_agg(jsonb_build_object(
      'assignment_id', assignment.id,
      'subject', assignment.subject,
      'subject_group', assignment.subject_group,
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
    'status', case when campaign.is_published and now() >= campaign.release_at then record.status else 'DITUNDA' end,
    'average_score', case when campaign.is_published and now() >= campaign.release_at then record.average_score else null end,
    'grades_json', case
      when v_role = 'guru' then coalesce((
        select jsonb_agg(grade.value)
        from jsonb_array_elements(coalesce(record.grades_json, '[]'::jsonb)) grade(value)
        where exists (
          select 1
          from public.attendance_teacher_subject_assignments assignment
          where assignment.teacher_id = v_teacher_id
            and assignment.class_id = class.id
            and lower(btrim(assignment.subject)) = lower(btrim(grade.value ->> 'subject'))
        )
      ), '[]'::jsonb)
      else record.grades_json
    end
  ) order by record.class_name, record.student_name), '[]'::jsonb)
  into v_records
  from public.graduation_records record
  join public.students student on student.id = record.student_id
  join public.classes class on class.id = student.class_id
  join public.graduation_campaigns campaign on campaign.id = record.campaign_id
  where campaign.academic_year_id = v_year_id
    and class.grade_level = 12
    and (
      (v_teacher_id is not null and exists (
        select 1
        from public.attendance_teacher_subject_assignments assignment
        where assignment.teacher_id = v_teacher_id
          and assignment.class_id = class.id
      ))
      or (
        v_is_homeroom
        and class.homeroom_teacher_id = auth.uid()
        and campaign.is_published
        and now() >= campaign.release_at
      )
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', class.id,
    'name', class.name,
    'student_count', (
      select count(*) from public.students student
      where student.class_id = class.id and student.status = 'Active'
    )
  ) order by class.name), '[]'::jsonb)
  into v_classes
  from public.classes class
  where class.academic_year_id = v_year_id
    and class.grade_level = 12
    and (
      (v_is_homeroom and class.homeroom_teacher_id = auth.uid())
      or (v_teacher_id is not null and exists (
        select 1 from public.attendance_teacher_subject_assignments assignment
        where assignment.teacher_id = v_teacher_id and assignment.class_id = class.id
      ))
    );

  return jsonb_build_object(
    'eligible', v_year_id is not null,
    'role', v_role,
    'is_homeroom', v_is_homeroom,
    'server_now', statement_timestamp(),
    'assignments', v_assignments,
    'classes', v_classes,
    'records', v_records
  );
end;
$$;

revoke all on function public.get_my_graduation_teacher_context() from public, anon;
grant execute on function public.get_my_graduation_teacher_context() to authenticated;

commit;
