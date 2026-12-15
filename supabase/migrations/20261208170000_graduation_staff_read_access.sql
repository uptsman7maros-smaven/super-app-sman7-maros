begin;

drop policy if exists graduation_campaigns_staff_read on public.graduation_campaigns;
create policy graduation_campaigns_staff_read
  on public.graduation_campaigns
  for select
  to authenticated
  using (
    public.superapp_has_active_role(array[
      'super_admin',
      'operator',
      'kepala_sekolah',
      'kepala_tata_usaha',
      'wali_kelas'
    ]::text[])
  );

drop policy if exists graduation_module_wali_class_toggle_read on public.app_module_settings;
create policy graduation_module_wali_class_toggle_read
  on public.app_module_settings
  for select
  to authenticated
  using (
    module_key = 'kelulusan'
    and public.superapp_has_active_role(array['guru', 'wali_kelas']::text[])
  );

drop policy if exists graduation_records_scoped_read on public.graduation_records;
create policy graduation_records_scoped_read
  on public.graduation_records
  for select
  to authenticated
  using (
    public.superapp_has_active_role(array[
      'super_admin',
      'operator',
      'kepala_sekolah',
      'kepala_tata_usaha'
    ]::text[])
    or (
      public.superapp_has_active_role(array['guru', 'wali_kelas']::text[])
      and exists (
        select 1
        from public.students s
        join public.classes c on c.id = s.class_id
        join public.academic_years ay on ay.id = c.academic_year_id
        join public.graduation_campaigns campaign
          on campaign.id = graduation_records.campaign_id
         and campaign.academic_year_id = c.academic_year_id
        where s.id = graduation_records.student_id
          and s.status = 'Active'
          and c.grade_level = 12
          and c.homeroom_teacher_id = auth.uid()
          and ay.is_active
          and campaign.is_published
          and now() >= campaign.release_at
      )
    )
    or (
      public.superapp_has_active_role(array['siswa']::text[])
      and public.graduation_student_owns_record(
        graduation_records.student_id,
        graduation_records.campaign_id
      )
      and public.graduation_campaign_is_released(graduation_records.campaign_id)
    )
  );

create or replace function public.get_my_graduation_monitor()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_year_id uuid;
  v_class_id uuid;
  v_class_name text;
  v_campaign public.graduation_campaigns;
  v_records jsonb;
begin
  if auth.uid() is null
    or not public.superapp_has_active_role(array['guru']::text[]) then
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
      'campaign_title', null,
      'release_at', null,
      'is_released', false,
      'records', '[]'::jsonb,
      'message', 'Tahun ajaran aktif belum tersedia.'
    );
  end if;

  select c.id, c.name
  into v_class_id, v_class_name
  from public.classes c
  where c.homeroom_teacher_id = auth.uid()
    and c.grade_level = 12
    and c.academic_year_id = v_year_id
  order by c.name
  limit 1;

  if v_class_id is null then
    return jsonb_build_object(
      'eligible', false,
      'class_name', null,
      'campaign_title', null,
      'release_at', null,
      'is_released', false,
      'records', '[]'::jsonb,
      'message', 'Akun Anda tidak terdaftar sebagai Wali Kelas XII pada tahun ajaran aktif.'
    );
  end if;

  select campaign.*
  into v_campaign
  from public.graduation_campaigns campaign
  where campaign.academic_year_id = v_year_id;

  if not found then
    return jsonb_build_object(
      'eligible', true,
      'class_name', v_class_name,
      'campaign_title', null,
      'release_at', null,
      'is_released', false,
      'records', '[]'::jsonb,
      'message', 'Kampanye pengumuman untuk kelas perwalian Anda belum dibuat.'
    );
  end if;

  if not v_campaign.is_published or now() < v_campaign.release_at then
    return jsonb_build_object(
      'eligible', true,
      'class_name', v_class_name,
      'campaign_title', v_campaign.title,
      'release_at', v_campaign.release_at,
      'is_released', false,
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
  join public.classes class on class.id = student.class_id
  where record.campaign_id = v_campaign.id
    and student.status = 'Active'
    and class.id = v_class_id
    and class.grade_level = 12
    and class.academic_year_id = v_year_id
    and class.homeroom_teacher_id = auth.uid();

  return jsonb_build_object(
    'eligible', true,
    'class_name', v_class_name,
    'campaign_title', v_campaign.title,
    'release_at', v_campaign.release_at,
    'is_released', true,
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
