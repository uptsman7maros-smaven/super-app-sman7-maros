begin;

create or replace function public.set_graduation_class_xii_status(
  p_campaign_id uuid,
  p_status text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_academic_year_id uuid;
  v_is_published boolean;
  v_student_count integer;
  v_missing_count integer;
  v_updated_count integer;
begin
  if auth.uid() is null or not public.has_active_role(array[
    'super_admin'::public.app_role,
    'operator'::public.app_role,
    'kepala_tata_usaha'::public.app_role
  ]) then
    raise exception 'Peran Anda tidak diizinkan memperbarui status kelulusan.';
  end if;

  if p_status is null or p_status not in ('LULUS', 'TIDAK_LULUS') then
    raise exception 'Status massal harus LULUS atau TIDAK_LULUS.';
  end if;

  select campaign.academic_year_id, campaign.is_published
  into v_academic_year_id, v_is_published
  from public.graduation_campaigns campaign
  where campaign.id = p_campaign_id
  for update;

  if not found then
    raise exception 'Kampanye kelulusan tidak ditemukan.';
  end if;

  if v_is_published then
    raise exception 'Tarik pengumuman terlebih dahulu sebelum mengubah status kelulusan.';
  end if;

  select count(*)
  into v_student_count
  from public.students student
  join public.classes school_class on school_class.id = student.class_id
  where student.status = 'Active'
    and school_class.grade_level = 12
    and school_class.academic_year_id = v_academic_year_id;

  if v_student_count = 0 then
    raise exception 'Tidak ada siswa aktif Kelas XII pada tahun ajaran kampanye ini.';
  end if;

  select count(*)
  into v_missing_count
  from public.students student
  join public.classes school_class on school_class.id = student.class_id
  left join public.graduation_records record
    on record.campaign_id = p_campaign_id
   and record.student_id = student.id
  where student.status = 'Active'
    and school_class.grade_level = 12
    and school_class.academic_year_id = v_academic_year_id
    and record.id is null;

  if v_missing_count > 0 then
    raise exception 'Sinkronkan seluruh siswa aktif Kelas XII sebelum menerapkan status massal. % data belum tersinkron.', v_missing_count;
  end if;

  update public.graduation_records record
  set status = p_status,
      updated_at = statement_timestamp()
  from public.students student
  join public.classes school_class on school_class.id = student.class_id
  where record.student_id = student.id
    and record.campaign_id = p_campaign_id
    and student.status = 'Active'
    and school_class.grade_level = 12
    and school_class.academic_year_id = v_academic_year_id;

  get diagnostics v_updated_count = row_count;

  if v_updated_count <> v_student_count then
    raise exception 'Status massal dibatalkan karena jumlah data berubah saat proses. Muat ulang dan coba kembali.';
  end if;

  return v_updated_count;
end;
$function$;

revoke all on function public.set_graduation_class_xii_status(uuid, text) from public, anon;
grant execute on function public.set_graduation_class_xii_status(uuid, text) to authenticated;

create or replace function public.get_my_graduation_monitor()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_now timestamptz := statement_timestamp();
  v_year_id uuid;
  v_class_names jsonb := '[]'::jsonb;
  v_class_name text;
  v_campaign public.graduation_campaigns;
  v_records jsonb;
  v_released boolean := false;
begin
  if auth.uid() is null
    or not public.superapp_has_active_role(array['guru', 'wali_kelas']::text[]) then
    raise exception 'Akses pantauan kelulusan tidak diizinkan.'
      using errcode = '42501';
  end if;

  select ay.id
  into v_year_id
  from public.academic_years ay
  where ay.is_active
  order by ay.start_date desc
  limit 1;

  if v_year_id is null then
    return jsonb_build_object(
      'eligible', false,
      'class_name', null,
      'class_names', v_class_names,
      'campaign_title', null,
      'release_at', null,
      'is_published', false,
      'is_released', false,
      'server_now', v_now,
      'records', '[]'::jsonb,
      'message', 'Tahun ajaran aktif belum tersedia.'
    );
  end if;

  select coalesce(jsonb_agg(school_class.name order by school_class.name), '[]'::jsonb)
  into v_class_names
  from public.classes school_class
  where school_class.homeroom_teacher_id = auth.uid()
    and school_class.grade_level = 12
    and school_class.academic_year_id = v_year_id;

  if jsonb_array_length(v_class_names) = 0 then
    return jsonb_build_object(
      'eligible', false,
      'class_name', null,
      'class_names', v_class_names,
      'campaign_title', null,
      'release_at', null,
      'is_published', false,
      'is_released', false,
      'server_now', v_now,
      'records', '[]'::jsonb,
      'message', 'Akun Anda tidak terdaftar sebagai Wali Kelas XII pada tahun ajaran aktif.'
    );
  end if;

  v_class_name := v_class_names ->> 0;

  select campaign.*
  into v_campaign
  from public.graduation_campaigns campaign
  where campaign.academic_year_id = v_year_id;

  if not found then
    return jsonb_build_object(
      'eligible', true,
      'class_name', v_class_name,
      'class_names', v_class_names,
      'campaign_title', null,
      'release_at', null,
      'is_published', false,
      'is_released', false,
      'server_now', v_now,
      'records', '[]'::jsonb,
      'message', 'Kampanye pengumuman untuk kelas perwalian Anda belum dibuat.'
    );
  end if;

  v_released := v_campaign.is_published and v_now >= v_campaign.release_at;

  if not v_released then
    return jsonb_build_object(
      'eligible', true,
      'class_name', v_class_name,
      'class_names', v_class_names,
      'campaign_title', v_campaign.title,
      'release_at', v_campaign.release_at,
      'is_published', v_campaign.is_published,
      'is_released', false,
      'server_now', v_now,
      'records', '[]'::jsonb,
      'message', case
        when not v_campaign.is_published
          then 'Kampanye belum diterbitkan. Data hasil kelulusan belum tersedia.'
        else 'Pantauan hasil akan tersedia setelah jadwal rilis resmi.'
      end
    );
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'student_name', record.student_name,
        'nisn', record.nisn,
        'class_name', record.class_name,
        'program_name', record.program_name,
        'status', record.status,
        'average_score', record.average_score,
        'skl_number', record.skl_number
      )
      order by record.student_name
    ),
    '[]'::jsonb
  )
  into v_records
  from public.graduation_records record
  join public.students student on student.id = record.student_id
  join public.classes school_class on school_class.id = student.class_id
  where record.campaign_id = v_campaign.id
    and student.status = 'Active'
    and school_class.grade_level = 12
    and school_class.academic_year_id = v_year_id
    and school_class.homeroom_teacher_id = auth.uid();

  return jsonb_build_object(
    'eligible', true,
    'class_name', v_class_name,
    'class_names', v_class_names,
    'campaign_title', v_campaign.title,
    'release_at', v_campaign.release_at,
    'is_published', v_campaign.is_published,
    'is_released', true,
    'server_now', v_now,
    'records', v_records,
    'message', case
      when jsonb_array_length(v_records) = 0
        then 'Belum ada data peserta tersinkron untuk kelas perwalian Anda.'
      else 'Data yang ditampilkan hanya peserta pada kelas perwalian Anda.'
    end
  );
end;
$function$;

revoke all on function public.get_my_graduation_monitor() from public, anon;
grant execute on function public.get_my_graduation_monitor() to authenticated;

commit;
