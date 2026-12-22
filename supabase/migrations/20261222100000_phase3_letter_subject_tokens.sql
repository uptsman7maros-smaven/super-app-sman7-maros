drop function if exists public.letter_search_subject_profiles(text, text);

create or replace function public.letter_search_subject_profiles(
  p_query text default '',
  p_kind text default 'any'
)
returns table (
  id uuid,
  kind text,
  full_name text,
  nis text,
  nisn text,
  class_name text,
  program_name text,
  birth_place text,
  birth_date date,
  gender text,
  address text,
  parent_name text,
  parent_phone text,
  nip text,
  jabatan text,
  pangkat_golongan text,
  status_kepegawaian text,
  phone text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_role text := public.letter_current_role();
  v_profile_role text;
  v_query text := btrim(coalesce(p_query, ''));
  v_kind text := lower(btrim(coalesce(p_kind, 'any')));
begin
  if auth.uid() is null or v_role is null then
    raise exception 'Akun aktif Persuratan diperlukan.'
      using errcode = '42501';
  end if;

  if v_kind not in ('any', 'student', 'teacher', 'self') then
    raise exception 'Jenis pencarian subjek tidak valid.'
      using errcode = '22023';
  end if;

  if length(v_query) > 100 then
    raise exception 'Kata pencarian maksimal 100 karakter.'
      using errcode = '22023';
  end if;

  select profile.role::text
    into v_profile_role
  from public.profiles profile
  where profile.id = auth.uid()
    and profile.status::text = 'active';

  if v_kind = 'self' then
    if v_role = 'pemohon' then
      return query
      select
        student.id,
        'student'::text,
        coalesce(nullif(btrim(student.full_name), ''), profile.full_name, profile.username),
        student.nis,
        student.nisn,
        class.name,
        class.graduation_program_name,
        student.birth_place,
        student.birth_date,
        student.gender,
        student.address,
        student.parent_name,
        student.parent_phone,
        null::text as jabatan,
        null::text,
        null::text,
        null::text,
        null::text
      from public.students student
      join public.profiles profile on profile.id = student.profile_id
      left join public.classes class on class.id = student.class_id
      where student.profile_id = auth.uid()
        and profile.status::text = 'active'
        and profile.role::text = 'siswa';
    elsif v_role = 'guru_staf' then
      return query
      select
        teacher.id,
        'teacher'::text,
        coalesce(nullif(btrim(teacher.full_name), ''), profile.full_name, profile.username),
        null::text,
        null::text,
        null::text,
        null::text,
        null::text,
        null::date,
        null::text,
        null::text,
        null::text,
        null::text,
        teacher.nip,
        coalesce(nullif(btrim(teacher.primary_role), ''), teacher.employment_status) as jabatan,
        null::text,
        coalesce(nullif(btrim(teacher.staff_category), ''), teacher.employment_type),
        teacher.phone
      from public.teachers teacher
      join public.profiles profile on profile.id = teacher.profile_id
      where teacher.profile_id = auth.uid()
        and profile.status::text = 'active';
    end if;
    return;
  end if;

  if v_profile_role is null or v_profile_role not in (
    'super_admin', 'operator', 'kepala_tata_usaha',
    'staff_tata_usaha', 'kepala_sekolah', 'guru_bk'
  ) then
    raise exception 'Role Anda tidak dapat mencari identitas warga sekolah.'
      using errcode = '42501';
  end if;

  if v_query = '' then
    return;
  end if;

  if v_kind in ('any', 'student') then
    return query
    select
      student.id,
      'student'::text,
      coalesce(nullif(btrim(student.full_name), ''), profile.full_name, profile.username),
      student.nis,
      student.nisn,
      class.name,
      class.graduation_program_name,
      student.birth_place,
      student.birth_date,
      student.gender,
      student.address,
      student.parent_name,
      student.parent_phone,
      null::text as jabatan,
      null::text,
      null::text,
      null::text,
      null::text
    from public.students student
    left join public.profiles profile on profile.id = student.profile_id
    left join public.classes class on class.id = student.class_id
    where student.status = 'Active'
      and (
        student.full_name ilike '%' || v_query || '%'
        or coalesce(student.nis, '') ilike '%' || v_query || '%'
        or coalesce(student.nisn, '') ilike '%' || v_query || '%'
      )
    order by student.full_name
    limit 20;
  end if;

  if v_kind in ('any', 'teacher') then
    return query
    select
      teacher.id,
      'teacher'::text,
      coalesce(nullif(btrim(teacher.full_name), ''), profile.full_name, profile.username),
      null::text,
      null::text,
      null::text,
      null::text,
      null::text,
      null::date,
      null::text,
      null::text,
      null::text,
      null::text,
      teacher.nip,
      coalesce(nullif(btrim(teacher.primary_role), ''), teacher.employment_status) as jabatan,
      null::text,
      coalesce(nullif(btrim(teacher.staff_category), ''), teacher.employment_type),
      teacher.phone
    from public.teachers teacher
    left join public.profiles profile on profile.id = teacher.profile_id
    where teacher.full_name ilike '%' || v_query || '%'
      or coalesce(teacher.nip, '') ilike '%' || v_query || '%'
      or coalesce(teacher.phone, '') ilike '%' || v_query || '%'
    order by teacher.full_name
    limit 20;
  end if;
end;
$function$;

revoke all on function public.letter_search_subject_profiles(text, text)
  from public, anon;
grant execute on function public.letter_search_subject_profiles(text, text)
  to authenticated;

notify pgrst, 'reload schema';
