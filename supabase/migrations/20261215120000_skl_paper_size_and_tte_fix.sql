begin;

alter table public.graduation_campaigns
  add column if not exists skl_paper_size text not null default 'F4'
    check (skl_paper_size in ('A4','F4'));

drop function if exists public.save_graduation_skl_format(uuid,text,text,jsonb);

create or replace function public.save_graduation_skl_format(
  p_campaign_id uuid,
  p_template_html text,
  p_letterhead_slot text,
  p_paper_size text,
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
  if p_paper_size not in ('A4','F4') then
    raise exception 'Ukuran kertas SKL tidak valid.';
  end if;
  if p_fields_schema is null or jsonb_typeof(p_fields_schema) <> 'array' then
    raise exception 'Daftar field SKL tidak valid.';
  end if;

  update public.graduation_campaigns
  set skl_template_html = p_template_html,
      skl_letterhead_slot = p_letterhead_slot,
      skl_paper_size = p_paper_size,
      skl_fields_schema = p_fields_schema,
      updated_at = now()
  where id = p_campaign_id
  returning * into v_campaign;
  if not found then raise exception 'Kampanye kelulusan tidak ditemukan.'; end if;
  return v_campaign;
end;
$$;

revoke all on function public.save_graduation_skl_format(uuid,text,text,text,jsonb) from public, anon;
grant execute on function public.save_graduation_skl_format(uuid,text,text,text,jsonb) to authenticated;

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
      'skl_letterhead_slot', v_campaign.skl_letterhead_slot,
      'skl_paper_size', coalesce(v_campaign.skl_paper_size, 'F4')
    ),
    'submitted', now(), '[1]'::jsonb
  )
  returning id into v_request_id;

  update public.graduation_records
  set tte_request_id = v_request_id,
      tte_status = 'MENUNGGU_TTE',
      updated_at = now()
  where id = v_record.id;

  return jsonb_build_object(
    'request_id', v_request_id,
    'status', 'MENUNGGU_TTE',
    'message', 'Permintaan TTE SKL dikirim ke modul Persuratan.'
  );
end;
$$;

revoke all on function public.request_graduation_skl_tte() from public, anon;
grant execute on function public.request_graduation_skl_tte() to authenticated;

create or replace function public.get_my_graduation_skl()
returns jsonb
language plpgsql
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
    'paper_size', coalesce(v_campaign.skl_paper_size, 'F4'),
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
  v_average numeric;
  v_average_text text;
  v_optional_subjects text[] := '{}';
  v_optional_scores text[] := '{}';
  v_index integer;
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

  select student.* into v_student from public.students student where student.id = v_record.student_id;
  select class.* into v_class from public.classes class where class.id = v_student.class_id;
  select school.* into v_school from public.school_settings school where school.id = 1;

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

  update public.graduation_records record
  set grades_json = (
    select coalesce(jsonb_agg(
      jsonb_build_object(
        'subject', grade.subject,
        'score', grade.score,
        'notes', grade.notes
      )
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
  )
  where record.id = v_record.id
    and exists (
      select 1
      from public.graduation_subject_grades grade
      where grade.record_id = record.id
    );

  select record.* into v_record
  from public.graduation_records record
  where record.id = p_record_id;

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

  select avg(grade.score)
  into v_average
  from public.graduation_subject_grades grade
  where grade.record_id = v_record.id
    and grade.score is not null;
  v_average_text := case
    when v_average is null then '—'
    else replace(round(v_average, 2)::text, '.', ',')
  end;

  select
    coalesce(array_agg(assignment.subject order by assignment.subject), '{}'),
    coalesce(array_agg(coalesce(grade.score::text, '—') order by assignment.subject), '{}')
  into v_optional_subjects, v_optional_scores
  from public.attendance_teacher_subject_assignments assignment
  left join public.graduation_subject_grades grade
    on grade.record_id = v_record.id
   and lower(btrim(grade.subject)) = lower(btrim(assignment.subject))
  where assignment.class_id = v_class.id
    and assignment.subject in (
      'Fisika',
      'Kimia',
      'Biologi',
      'Prakarya dan Kewirausahaan',
      'Matematika Tingkat Lanjut',
      'Geografi',
      'Sosiologi',
      'Ekonomi',
      'Bahasa Indonesia Tingkat Lanjut',
      'Sejarah Tingkat Lanjut'
    );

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
    'average_score', v_average_text,
    'rata_rata_nilai', v_average_text,
    'nama_kepala_sekolah', coalesce(nullif(v_campaign.headmaster_name, ''), nullif(v_school.principal_name, ''), '—'),
    'nip_kepala_sekolah', coalesce(nullif(v_campaign.headmaster_nip, ''), nullif(v_school.principal_nip, ''), '—'),
    'nilai_pai', coalesce((select grade.score::text from public.graduation_subject_grades grade where grade.record_id=v_record.id and grade.subject ilike '%Agama Islam%' limit 1),'—'),
    'nilai_pancasila', coalesce((select grade.score::text from public.graduation_subject_grades grade where grade.record_id=v_record.id and (grade.subject ilike '%Pancasila%' or grade.subject ilike 'PPKn') limit 1),'—'),
    'nilai_bahasa_indonesia', coalesce((select grade.score::text from public.graduation_subject_grades grade where grade.record_id=v_record.id and grade.subject='Bahasa Indonesia' limit 1),'—'),
    'nilai_matematika', coalesce((select grade.score::text from public.graduation_subject_grades grade where grade.record_id=v_record.id and grade.subject='Matematika' limit 1),'—'),
    'nilai_ipa', coalesce((select grade.score::text from public.graduation_subject_grades grade where grade.record_id=v_record.id and (grade.subject ilike '%Pengetahuan Alam%' or grade.subject='IPA') limit 1),'—'),
    'nilai_ips', coalesce((select grade.score::text from public.graduation_subject_grades grade where grade.record_id=v_record.id and (grade.subject ilike '%Pengetahuan Sosial%' or grade.subject='IPS') limit 1),'—'),
    'nilai_bahasa_inggris', coalesce((select grade.score::text from public.graduation_subject_grades grade where grade.record_id=v_record.id and grade.subject='Bahasa Inggris' limit 1),'—'),
    'nilai_sejarah', coalesce((select grade.score::text from public.graduation_subject_grades grade where grade.record_id=v_record.id and grade.subject='Sejarah' limit 1),'—'),
    'nilai_pjok', coalesce((select grade.score::text from public.graduation_subject_grades grade where grade.record_id=v_record.id and grade.subject ilike '%Olahraga%' limit 1),'—'),
    'nilai_seni_budaya', coalesce((select grade.score::text from public.graduation_subject_grades grade where grade.record_id=v_record.id and grade.subject ilike '%Seni%' limit 1),'—'),
    'nilai_informatika_umum', coalesce((select grade.score::text from public.graduation_subject_grades grade where grade.record_id=v_record.id and grade.subject='Informatika' limit 1),'—'),
    'grades_table', v_grades_table,
    'tabel_nilai', v_grades_table
  );

  for v_index in 1..5 loop
    v_values := v_values || jsonb_build_object(
      'mapel_pilihan_' || v_index,
      coalesce(v_optional_subjects[v_index], '—')
    ) || jsonb_build_object(
      'nilai_pilihan_' || v_index,
      coalesce(v_optional_scores[v_index], '—')
    );
  end loop;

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

commit;
