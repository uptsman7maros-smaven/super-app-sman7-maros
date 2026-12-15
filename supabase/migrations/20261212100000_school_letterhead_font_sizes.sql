begin;

alter table public.school_settings
  add column if not exists letterhead_1_government_font_size_pt integer not null default 15,
  add column if not exists letterhead_1_department_font_size_pt integer not null default 16,
  add column if not exists letterhead_1_school_name_font_size_pt integer not null default 18,
  add column if not exists letterhead_1_address_font_size_pt integer not null default 8,
  add column if not exists letterhead_2_government_font_size_pt integer not null default 15,
  add column if not exists letterhead_2_department_font_size_pt integer not null default 16,
  add column if not exists letterhead_2_school_name_font_size_pt integer not null default 18,
  add column if not exists letterhead_2_address_font_size_pt integer not null default 8,
  add column if not exists letterhead_3_government_font_size_pt integer not null default 15,
  add column if not exists letterhead_3_department_font_size_pt integer not null default 16,
  add column if not exists letterhead_3_school_name_font_size_pt integer not null default 18,
  add column if not exists letterhead_3_address_font_size_pt integer not null default 8;

create or replace function public.get_my_graduation_portal()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := statement_timestamp();
  v_student_count integer;
  v_student public.students;
  v_class public.classes;
  v_year public.academic_years;
  v_campaign public.graduation_campaigns;
  v_record public.graduation_records;
  v_school public.school_settings;
  v_school_json jsonb;
  v_campaign_json jsonb;
  v_student_json jsonb;
  v_record_json jsonb;
  v_released boolean := false;
begin
  if v_uid is null or not public.has_active_role(array['siswa'::public.app_role]) then
    return jsonb_build_object(
      'eligible', false,
      'message', 'Pengumuman kelulusan ini khusus untuk peserta didik Kelas XII.',
      'server_now', v_now,
      'is_published', false,
      'released', false,
      'campaign', null,
      'student', null,
      'school', null,
      'record', null
    );
  end if;

  select count(*) into v_student_count
  from public.students s
  join public.classes c on c.id = s.class_id
  where s.profile_id = v_uid
    and s.status = 'Active'
    and c.grade_level = 12;

  if v_student_count <> 1 then
    return jsonb_build_object(
      'eligible', false,
      'message', case
        when v_student_count > 1 then 'Data akun siswa belum tertaut dengan satu data induk. Silakan hubungi Operator Sekolah.'
        else 'Pengumuman kelulusan ini khusus untuk peserta didik Kelas XII.'
      end,
      'server_now', v_now,
      'is_published', false,
      'released', false,
      'campaign', null,
      'student', null,
      'school', null,
      'record', null
    );
  end if;

  select s.*
  into v_student
  from public.students s
  join public.classes c on c.id = s.class_id
  where s.profile_id = v_uid
    and s.status = 'Active'
    and c.grade_level = 12
  limit 1;

  select c.*
  into v_class
  from public.classes c
  where c.id = v_student.class_id;

  select ay.*
  into v_year
  from public.academic_years ay
  where ay.id = v_class.academic_year_id;

  select *
  into v_campaign
  from public.graduation_campaigns gc
  where gc.academic_year_id = v_year.id;

  select *
  into v_school
  from public.school_settings ss
  where ss.id = 1;

  v_school_json := case when v_school.id is null then null else jsonb_build_object(
    'school_name', v_school.school_name,
    'npsn', coalesce(v_school.npsn, ''),
    'school_address', v_school.school_address,
    'logo_url', v_school.logo_url,
    'letterhead', v_school.letterhead,
    'logo_url_2', v_school.logo_url_2,
    'letterhead_2', v_school.letterhead_2,
    'province_logo_url', v_school.province_logo_url,
    'principal_name', v_school.principal_name,
    'principal_nip', v_school.principal_nip,
    'letterhead_1_government_font_size_pt', v_school.letterhead_1_government_font_size_pt,
    'letterhead_1_department_font_size_pt', v_school.letterhead_1_department_font_size_pt,
    'letterhead_1_school_name_font_size_pt', v_school.letterhead_1_school_name_font_size_pt,
    'letterhead_1_address_font_size_pt', v_school.letterhead_1_address_font_size_pt,
    'letterhead_2_government_font_size_pt', v_school.letterhead_2_government_font_size_pt,
    'letterhead_2_department_font_size_pt', v_school.letterhead_2_department_font_size_pt,
    'letterhead_2_school_name_font_size_pt', v_school.letterhead_2_school_name_font_size_pt,
    'letterhead_2_address_font_size_pt', v_school.letterhead_2_address_font_size_pt,
    'letterhead_3_government_font_size_pt', v_school.letterhead_3_government_font_size_pt,
    'letterhead_3_department_font_size_pt', v_school.letterhead_3_department_font_size_pt,
    'letterhead_3_school_name_font_size_pt', v_school.letterhead_3_school_name_font_size_pt,
    'letterhead_3_address_font_size_pt', v_school.letterhead_3_address_font_size_pt
  ) end;

  v_student_json := jsonb_build_object(
    'id', v_student.id,
    'full_name', v_student.full_name,
    'nis', v_student.nis,
    'nisn', v_student.nisn,
    'class_name', v_class.name,
    'birth_date', v_student.birth_date,
    'program_name', null
  );

  if v_campaign.id is null then
    return jsonb_build_object(
      'eligible', true,
      'message', 'Anda terdaftar sebagai peserta didik Kelas XII. Jadwal pengumuman belum ditetapkan.',
      'server_now', v_now,
      'is_published', false,
      'released', false,
      'campaign', null,
      'student', v_student_json,
      'school', v_school_json,
      'record', null
    );
  end if;

  v_released := v_campaign.is_published and v_now >= v_campaign.release_at;
  v_campaign_json := jsonb_build_object(
    'id', v_campaign.id,
    'academic_year_id', v_campaign.academic_year_id,
    'title', v_campaign.title,
    'school_year_label', v_campaign.school_year_label,
    'release_at', v_campaign.release_at,
    'is_published', v_campaign.is_published,
    'sk_number', v_campaign.sk_number,
    'sk_date', v_campaign.sk_date,
    'skl_number_prefix', v_campaign.skl_number_prefix,
    'headmaster_name', v_campaign.headmaster_name,
    'headmaster_nip', v_campaign.headmaster_nip,
    'headmaster_message', v_campaign.headmaster_message,
    'conduct_notice', v_campaign.conduct_notice,
    'allow_skl_download', v_campaign.allow_skl_download,
    'tte_enabled', v_campaign.tte_enabled,
    'tte_code', case when v_released then v_campaign.tte_code else '' end
  );

  if v_released then
    select *
    into v_record
    from public.graduation_records gr
    where gr.campaign_id = v_campaign.id
      and gr.student_id = v_student.id;

    if v_record.id is not null then
      v_record_json := jsonb_build_object(
        'id', v_record.id,
        'campaign_id', v_record.campaign_id,
        'student_id', v_record.student_id,
        'user_id', v_record.user_id,
        'student_name', v_record.student_name,
        'birth_info', v_record.birth_info,
        'nis', v_record.nis,
        'nisn', v_record.nisn,
        'class_name', v_record.class_name,
        'program_name', v_record.program_name,
        'status', v_record.status,
        'skl_number', v_record.skl_number,
        'skl_issue_date', v_record.skl_issue_date,
        'average_score', v_record.average_score,
        'grades_json', v_record.grades_json,
        'verification_token', v_record.verification_token,
        'viewed_at', v_record.viewed_at,
        'skl_downloaded_at', v_record.skl_downloaded_at,
        'counseling_note', v_record.counseling_note
      );
    end if;
  end if;

  return jsonb_build_object(
    'eligible', true,
    'message', case when v_released then 'Pengumuman telah dibuka.' else 'Pengumuman belum dibuka.' end,
    'server_now', v_now,
    'is_published', v_campaign.is_published,
    'released', v_released,
    'campaign', v_campaign_json,
    'student', v_student_json,
    'school', v_school_json,
    'record', v_record_json
  );
end;
$function$;

commit;
