begin;

create table if not exists public.attendance_duty_assignments (
  id uuid primary key default gen_random_uuid(),
  school_date date not null,
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  assigned_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint attendance_duty_assignments_date_teacher_key unique (school_date, teacher_id)
);

create index if not exists attendance_duty_assignments_teacher_date_idx
  on public.attendance_duty_assignments (teacher_id, school_date desc);

create table if not exists public.attendance_manual_events (
  id uuid primary key default gen_random_uuid(),
  school_date date not null,
  person_type text not null check (person_type in ('siswa', 'guru_tendik')),
  student_id uuid references public.students(id) on delete set null,
  teacher_id uuid references public.teachers(id) on delete set null,
  person_identifier text not null,
  person_name text not null,
  class_name text,
  event_type text not null check (
    event_type in ('student_early_departure', 'staff_offsite_duty')
  ),
  event_time time not null,
  return_time time,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  constraint attendance_manual_events_person_key check (
    (person_type = 'siswa' and student_id is not null and teacher_id is null
      and event_type = 'student_early_departure')
    or
    (person_type = 'guru_tendik' and teacher_id is not null and student_id is null
      and event_type = 'staff_offsite_duty')
  ),
  constraint attendance_manual_events_return_time_check check (
    return_time is null or return_time >= event_time
  )
);

create index if not exists attendance_manual_events_date_created_idx
  on public.attendance_manual_events (school_date, created_at desc);

alter table public.attendance_duty_assignments enable row level security;
alter table public.attendance_manual_events enable row level security;
revoke all on public.attendance_duty_assignments, public.attendance_manual_events
  from public, anon, authenticated;
grant select, insert, delete on public.attendance_duty_assignments to authenticated;
grant select on public.attendance_manual_events to authenticated;

create or replace function public.attendance_is_duty_manager(p_school_date date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select public.superapp_has_active_role(array['super_admin', 'operator']::text[])
    or exists (
      select 1
      from public.attendance_duty_assignments duty
      join public.teachers teacher on teacher.id = duty.teacher_id
      join public.profiles profile
        on profile.id = auth.uid()
       and profile.status = 'active'::public.account_status
       and profile.role::text = 'guru'
       and (
         teacher.profile_id = profile.id
         or (
           teacher.profile_id is null
           and btrim(teacher.nip) = btrim(profile.username)
         )
       )
      where duty.school_date = p_school_date
    );
$function$;

revoke all on function public.attendance_is_duty_manager(date) from public, anon;
grant execute on function public.attendance_is_duty_manager(date) to authenticated;

drop policy if exists attendance_duty_assignments_read_scope
  on public.attendance_duty_assignments;
create policy attendance_duty_assignments_read_scope
  on public.attendance_duty_assignments
  for select to authenticated
  using (
    public.superapp_has_active_role(array['super_admin', 'operator']::text[])
    or exists (
      select 1
      from public.teachers teacher
      join public.profiles profile on profile.id = auth.uid()
      where teacher.id = attendance_duty_assignments.teacher_id
        and profile.status = 'active'::public.account_status
        and profile.role::text = 'guru'
        and (
          teacher.profile_id = profile.id
          or (
            teacher.profile_id is null
            and btrim(teacher.nip) = btrim(profile.username)
          )
        )
    )
  );

drop policy if exists attendance_duty_assignments_admin_write
  on public.attendance_duty_assignments;
create policy attendance_duty_assignments_admin_write
  on public.attendance_duty_assignments
  for all to authenticated
  using (public.superapp_has_active_role(array['super_admin', 'operator']::text[]))
  with check (
    public.superapp_has_active_role(array['super_admin', 'operator']::text[])
    and exists (
      select 1
      from public.teachers teacher
      where teacher.id = attendance_duty_assignments.teacher_id
        and teacher.staff_category = 'Guru'
    )
  );

drop policy if exists attendance_manual_events_read_scope
  on public.attendance_manual_events;
create policy attendance_manual_events_read_scope
  on public.attendance_manual_events
  for select to authenticated
  using (public.attendance_is_duty_manager(school_date));

create or replace function public.attendance_create_manual_event(
  p_school_date date,
  p_person_type text,
  p_person_id uuid,
  p_event_type text,
  p_event_time time,
  p_return_time time,
  p_reason text
)
returns public.attendance_manual_events
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_result public.attendance_manual_events;
  v_identifier text;
  v_name text;
  v_class_name text;
begin
  if auth.uid() is null or not public.attendance_is_duty_manager(p_school_date) then
    raise exception 'Hanya administrator atau guru piket pada tanggal tersebut yang dapat mencatat izin.';
  end if;
  if p_school_date is null
    or p_school_date <> (now() at time zone 'Asia/Makassar')::date then
    raise exception 'Pencatatan izin hanya tersedia untuk tanggal hari ini.';
  end if;
  if not public.attendance_is_school_day(p_school_date) then
    raise exception 'Pencatatan izin tidak tersedia pada hari libur sekolah.';
  end if;
  if p_person_id is null
    or p_event_time is null
    or length(btrim(coalesce(p_reason, ''))) < 3
    or length(btrim(coalesce(p_reason, ''))) > 500
    or (p_return_time is not null and p_return_time < p_event_time) then
    raise exception 'Waktu atau alasan pencatatan tidak valid.';
  end if;

  if p_person_type = 'siswa'
    and p_event_type = 'student_early_departure' then
    select btrim(student.nisn), student.full_name, class.name
      into v_identifier, v_name, v_class_name
    from public.students student
    left join public.classes class on class.id = student.class_id
    where student.id = p_person_id
      and student.status = 'Active';
  elsif p_person_type = 'guru_tendik'
    and p_event_type = 'staff_offsite_duty' then
    select btrim(teacher.nip), teacher.full_name, null::text
      into v_identifier, v_name, v_class_name
    from public.teachers teacher
    where teacher.id = p_person_id
      and teacher.staff_category in ('Guru', 'Tendik');
  else
    raise exception 'Jenis pencatatan dan jenis pengguna tidak cocok.';
  end if;

  if nullif(v_identifier, '') is null or nullif(v_name, '') is null then
    raise exception 'Identitas aktif tidak ditemukan pada Data Induk.';
  end if;

  insert into public.attendance_manual_events (
    school_date, person_type, student_id, teacher_id, person_identifier,
    person_name, class_name, event_type, event_time, return_time, reason, created_by
  )
  values (
    p_school_date, p_person_type,
    case when p_person_type = 'siswa' then p_person_id else null end,
    case when p_person_type = 'guru_tendik' then p_person_id else null end,
    v_identifier, v_name, v_class_name, p_event_type, p_event_time,
    p_return_time, btrim(p_reason), auth.uid()
  )
  returning * into v_result;
  return v_result;
end;
$function$;

revoke all on function public.attendance_create_manual_event(date,text,uuid,text,time,time,text)
  from public, anon;
grant execute on function public.attendance_create_manual_event(date,text,uuid,text,time,time,text)
  to authenticated;

create or replace function public.attendance_get_missing_today()
returns table (
  person_type text,
  person_id uuid,
  person_identifier text,
  person_name text,
  class_name text,
  scheduled_start time
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_today date := (now() at time zone 'Asia/Makassar')::date;
begin
  if auth.uid() is null or not public.attendance_is_duty_manager(v_today) then
    raise exception 'Hanya administrator atau guru piket hari ini yang dapat melihat daftar belum absen.';
  end if;
  if not public.attendance_is_school_day(v_today) then
    return;
  end if;

  return query
  select 'siswa'::text, student.id, btrim(student.nisn), student.full_name,
    class.name, null::time
  from public.students student
  left join public.classes class on class.id = student.class_id
  where student.status = 'Active'
    and nullif(btrim(student.nisn), '') is not null
    and not exists (
      select 1
      from public.attendance_records attendance
      where attendance.attendance_date = v_today
        and attendance.person_type = 'siswa'
        and attendance.person_identifier = btrim(student.nisn)
    )
  union all
  select 'guru_tendik'::text, teacher.id, btrim(teacher.nip), teacher.full_name,
    null::text, min(schedule.start_time)
  from (
    select work_schedule.teacher_id, work_schedule.weekday, work_schedule.start_time
    from public.attendance_teacher_work_schedules work_schedule
    union all
    select lesson_schedule.teacher_id, lesson_schedule.weekday, lesson_schedule.start_time
    from public.academic_lesson_schedules lesson_schedule
    join public.academic_years academic_year
      on academic_year.id = lesson_schedule.academic_year_id
     and academic_year.is_active
  ) schedule
  join public.teachers teacher on teacher.id = schedule.teacher_id
  where schedule.weekday = extract(isodow from v_today)::smallint
    and nullif(btrim(teacher.nip), '') is not null
    and teacher.staff_category = 'Guru'
    and not exists (
      select 1
      from public.attendance_records attendance
      where attendance.attendance_date = v_today
        and attendance.person_type = 'guru_tendik'
        and attendance.person_identifier = btrim(teacher.nip)
    )
  group by teacher.id, teacher.nip, teacher.full_name
  order by 1, 4;
end;
$function$;

revoke all on function public.attendance_get_missing_today() from public, anon;
grant execute on function public.attendance_get_missing_today() to authenticated;

create or replace function public.attendance_get_duty_roster()
returns table (
  person_type text,
  person_id uuid,
  person_name text,
  class_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_today date := (now() at time zone 'Asia/Makassar')::date;
begin
  if auth.uid() is null or not public.attendance_is_duty_manager(v_today) then
    raise exception 'Hanya administrator atau guru piket hari ini yang dapat melihat daftar pengguna.';
  end if;
  return query
  select 'siswa'::text, student.id, student.full_name, class.name
  from public.students student
  left join public.classes class on class.id = student.class_id
  where student.status = 'Active'
  union all
  select 'guru_tendik'::text, teacher.id, teacher.full_name, null::text
  from public.teachers teacher
  where teacher.staff_category in ('Guru', 'Tendik')
  order by 1, 3;
end;
$function$;

revoke all on function public.attendance_get_duty_roster() from public, anon;
grant execute on function public.attendance_get_duty_roster() to authenticated;

create or replace function public.attendance_mark_missing_absent(p_people jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_today date := (now() at time zone 'Asia/Makassar')::date;
  v_entry jsonb;
  v_person_type text;
  v_person_id uuid;
  v_identifier text;
  v_name text;
  v_class_name text;
  v_inserted integer := 0;
  v_total integer;
begin
  if auth.uid() is null or not public.attendance_is_duty_manager(v_today) then
    raise exception 'Hanya administrator atau guru piket hari ini yang dapat menandai Alpa.';
  end if;
  if not public.attendance_is_school_day(v_today) then
    raise exception 'Tidak dapat menandai Alpa pada hari libur sekolah.';
  end if;
  if p_people is null or jsonb_typeof(p_people) <> 'array' then
    raise exception 'Daftar siswa/guru yang dipilih tidak valid.';
  end if;
  v_total := jsonb_array_length(p_people);
  if v_total < 1 or v_total > 1000 then
    raise exception 'Pilih antara 1 sampai 1000 orang.';
  end if;

  for v_entry in select value from jsonb_array_elements(p_people)
  loop
    if jsonb_typeof(v_entry) <> 'object'
      or v_entry ->> 'person_type' not in ('siswa', 'guru_tendik')
      or nullif(v_entry ->> 'person_id', '') is null then
      raise exception 'Daftar orang yang dipilih tidak valid.';
    end if;
    v_person_type := v_entry ->> 'person_type';
    v_person_id := (v_entry ->> 'person_id')::uuid;
    v_identifier := null;
    v_name := null;
    v_class_name := null;

    if v_person_type = 'siswa' then
      select btrim(student.nisn), student.full_name, class.name
        into v_identifier, v_name, v_class_name
      from public.students student
      left join public.classes class on class.id = student.class_id
      where student.id = v_person_id
        and student.status = 'Active'
        and not exists (
          select 1 from public.attendance_records attendance
          where attendance.attendance_date = v_today
            and attendance.person_type = 'siswa'
            and attendance.person_identifier = btrim(student.nisn)
        );
    else
      select btrim(teacher.nip), teacher.full_name, null::text
        into v_identifier, v_name, v_class_name
      from public.teachers teacher
      where teacher.id = v_person_id
        and teacher.staff_category = 'Guru'
        and exists (
          select 1 from public.attendance_teacher_work_schedules schedule
          where schedule.teacher_id = teacher.id
            and schedule.weekday = extract(isodow from v_today)::smallint
          union all
          select 1 from public.academic_lesson_schedules lesson_schedule
          join public.academic_years academic_year
            on academic_year.id = lesson_schedule.academic_year_id
           and academic_year.is_active
          where lesson_schedule.teacher_id = teacher.id
            and lesson_schedule.weekday = extract(isodow from v_today)::smallint
        )
        and not exists (
          select 1 from public.attendance_records attendance
          where attendance.attendance_date = v_today
            and attendance.person_type = 'guru_tendik'
            and attendance.person_identifier = btrim(teacher.nip)
        );
    end if;

    if nullif(v_identifier, '') is null or nullif(v_name, '') is null then
      raise exception 'Orang yang dipilih sudah absen, tidak terjadwal, atau tidak lagi aktif.';
    end if;

    insert into public.attendance_records (
      attendance_date, person_type, person_identifier, person_name, class_name,
      status, note, created_by
    )
    values (
      v_today, v_person_type, v_identifier, v_name, v_class_name,
      'alpa', 'Alpa dicatat oleh petugas piket setelah konfirmasi.', auth.uid()
    )
    on conflict (attendance_date, person_type, person_identifier) do nothing;
    if found then
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  return jsonb_build_object('inserted_count', v_inserted, 'selected_count', v_total);
end;
$function$;

revoke all on function public.attendance_mark_missing_absent(jsonb) from public, anon;
grant execute on function public.attendance_mark_missing_absent(jsonb) to authenticated;

alter table public.academic_records
  add column if not exists structured_data jsonb not null default '{}'::jsonb;

alter table public.academic_records
  drop constraint if exists academic_records_category_check;
alter table public.academic_records
  add constraint academic_records_category_check
  check (category in (
    'Jadwal Mengajar', 'Pembagian Tugas', 'Perangkat Ajar', 'Administrasi Guru',
    'Materi Kelas', 'Tugas Kelas', 'Pengumuman', 'Kehadiran Mengajar',
    'Tautan E-learning', 'Jurnal & Kegiatan Kelas', 'Tenggat Administrasi'
  ));

create table if not exists public.academic_lesson_schedules (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  teacher_id uuid not null references public.teachers(id) on delete cascade,
  class_id uuid not null references public.classes(id) on delete cascade,
  subject text not null check (length(btrim(subject)) between 1 and 120),
  weekday smallint not null check (weekday between 1 and 5),
  start_time time not null,
  end_time time not null,
  room text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint academic_lesson_schedules_time_order check (start_time < end_time)
);

create index if not exists academic_lesson_schedules_year_day_idx
  on public.academic_lesson_schedules (academic_year_id, weekday, start_time);
create index if not exists academic_lesson_schedules_teacher_day_idx
  on public.academic_lesson_schedules (teacher_id, weekday, start_time);
create index if not exists academic_lesson_schedules_class_day_idx
  on public.academic_lesson_schedules (class_id, weekday, start_time);

alter table public.academic_lesson_schedules enable row level security;
revoke all on public.academic_lesson_schedules from public, anon, authenticated;
grant select, insert, update, delete on public.academic_lesson_schedules to authenticated;

drop policy if exists academic_lesson_schedules_read_scope
  on public.academic_lesson_schedules;
create policy academic_lesson_schedules_read_scope
  on public.academic_lesson_schedules
  for select to authenticated
  using (
    public.superapp_has_active_role(array['super_admin', 'operator']::text[])
    or exists (
      select 1
      from public.teachers teacher
      join public.profiles profile on profile.id = auth.uid()
      where teacher.id = academic_lesson_schedules.teacher_id
        and profile.status = 'active'::public.account_status
        and profile.role::text = 'guru'
        and (
          teacher.profile_id = profile.id
          or (
            teacher.profile_id is null
            and btrim(teacher.nip) = btrim(profile.username)
          )
        )
    )
    or exists (
      select 1
      from public.students student
      join public.profiles profile
        on profile.id = auth.uid()
       and profile.status = 'active'::public.account_status
       and profile.role::text = 'siswa'
      where student.profile_id = profile.id
        and student.status = 'Active'
        and student.class_id = academic_lesson_schedules.class_id
    )
  );

drop policy if exists academic_lesson_schedules_write_scope
  on public.academic_lesson_schedules;
create policy academic_lesson_schedules_write_scope
  on public.academic_lesson_schedules
  for all to authenticated
  using (
    public.superapp_has_active_role(array['super_admin', 'operator']::text[])
    or (
      public.superapp_has_active_role(array['guru']::text[])
      and exists (
        select 1
        from public.teachers teacher
        join public.profiles profile on profile.id = auth.uid()
        where teacher.id = academic_lesson_schedules.teacher_id
          and (
            teacher.profile_id = profile.id
            or (
              teacher.profile_id is null
              and btrim(teacher.nip) = btrim(profile.username)
            )
          )
          and exists (
            select 1
            from public.attendance_teacher_subject_assignments assignment
            where assignment.teacher_id = teacher.id
              and assignment.class_id = academic_lesson_schedules.class_id
              and lower(btrim(assignment.subject)) = lower(btrim(academic_lesson_schedules.subject))
          )
      )
    )
  )
  with check (
    public.superapp_has_active_role(array['super_admin', 'operator']::text[])
    or (
      public.superapp_has_active_role(array['guru']::text[])
      and exists (
        select 1
        from public.teachers teacher
        join public.profiles profile on profile.id = auth.uid()
        where teacher.id = academic_lesson_schedules.teacher_id
          and profile.status = 'active'::public.account_status
          and (
            teacher.profile_id = profile.id
            or (
              teacher.profile_id is null
              and btrim(teacher.nip) = btrim(profile.username)
            )
          )
          and exists (
            select 1
            from public.attendance_teacher_subject_assignments assignment
            where assignment.teacher_id = teacher.id
              and assignment.class_id = academic_lesson_schedules.class_id
              and lower(btrim(assignment.subject)) = lower(btrim(academic_lesson_schedules.subject))
          )
      )
    )
  );

alter table public.kb_consultations
  add column if not exists service_area text,
  add column if not exists service_type text;
alter table public.kb_consultations
  drop constraint if exists kb_consultations_service_area_check,
  drop constraint if exists kb_consultations_service_type_check;
alter table public.kb_consultations
  add constraint kb_consultations_service_area_check
    check (service_area is null or service_area in ('Pribadi', 'Sosial', 'Belajar', 'Karir')),
  add constraint kb_consultations_service_type_check
    check (service_type is null or service_type in (
      'Konseling Individu', 'Konseling Kelompok', 'Bimbingan Klasikal',
      'Bimbingan Kelompok', 'Konsultasi', 'Mediasi', 'Kunjungan Rumah',
      'Alih Tangan Kasus', 'Layanan Informasi', 'Home Visit',
      'Konferensi Kasus', 'Panggilan Orang Tua', 'Pemanggilan Orang Tua'
    ));

create or replace function public.attendance_teacher_arrival_status(
  p_person_identifier text,
  p_server_now timestamptz
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_local_now timestamp without time zone := p_server_now at time zone 'Asia/Makassar';
  v_settings public.attendance_schedule_settings%rowtype;
  v_teacher_id uuid;
  v_start_time time;
  v_ontime_until time;
begin
  select *
    into strict v_settings
  from public.attendance_schedule_settings
  where id = 1;

  if v_local_now::time > v_settings.teacher_absent_after then
    return 'alpa';
  end if;

  select teacher.id
    into v_teacher_id
  from public.teachers teacher
  where btrim(teacher.nip) = btrim(p_person_identifier)
  order by teacher.id
  limit 1;

  if v_teacher_id is not null then
    select min(schedule.start_time)
      into v_start_time
    from (
      select work_schedule.start_time
      from public.attendance_teacher_work_schedules work_schedule
      where work_schedule.teacher_id = v_teacher_id
        and work_schedule.weekday = extract(isodow from v_local_now)::smallint
      union all
      select lesson_schedule.start_time
      from public.academic_lesson_schedules lesson_schedule
      join public.academic_years academic_year
        on academic_year.id = lesson_schedule.academic_year_id
       and academic_year.is_active
      where lesson_schedule.teacher_id = v_teacher_id
        and lesson_schedule.weekday = extract(isodow from v_local_now)::smallint
    ) schedule;
  end if;

  if v_start_time is null then
    v_ontime_until := v_settings.arrival_ontime_until;
  else
    v_ontime_until := v_start_time
      + make_interval(mins => v_settings.teacher_late_tolerance_minutes::integer);
  end if;

  return case when v_local_now::time > v_ontime_until then 'terlambat' else 'hadir' end;
end;
$function$;

revoke all on function public.attendance_teacher_arrival_status(text,timestamptz)
  from public, anon, authenticated;

create or replace function public.letter_sign_skl_tte(
  p_request_id uuid,
  p_signer_name text,
  p_signer_nip text,
  p_tte_html_snapshot text
)
returns public.letter_issued
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request public.letter_requests;
  v_template public.letter_templates;
  v_record public.graduation_records;
  v_campaign public.graduation_campaigns;
  v_school public.school_settings;
  v_issued public.letter_issued;
  v_letter_number text;
begin
  if public.letter_current_role() <> 'kepala_sekolah' then
    raise exception 'Hanya Kepala Sekolah yang dapat menandatangani TTE SKL.';
  end if;
  if nullif(btrim(coalesce(p_signer_name, '')), '') is null then
    raise exception 'Nama penandatangan Kepala Sekolah wajib diisi.';
  end if;
  if p_tte_html_snapshot is null
    or nullif(btrim(p_tte_html_snapshot), '') is null
    or length(p_tte_html_snapshot) > 2000000 then
    raise exception 'Dokumen TTE SKL tidak valid.';
  end if;

  select * into v_request
  from public.letter_requests request
  where request.id = p_request_id
  for update;
  if not found then
    raise exception 'Antrean TTE SKL tidak ditemukan.';
  end if;
  if v_request.status = 'issued' then
    select * into v_issued
    from public.letter_issued issued
    where issued.request_id = p_request_id;
    if found then return v_issued; end if;
  end if;
  if v_request.status <> 'approved'
    or v_request.form_data ->> 'template_source' <> 'graduation_skl'
    or v_request.form_data -> 'request_tte_kepsek' is distinct from 'true'::jsonb then
    raise exception 'Pengajuan SKL belum disetujui Kepala TU atau bukan permintaan TTE SKL.';
  end if;
  if not exists (
    select 1
    from public.letter_approvals approval
    where approval.request_id = p_request_id
      and approval.approver_role in ('kepala_tu', 'staf_tu', 'administrator')
      and approval.decision = 'approved'
  ) then
    raise exception 'Persetujuan Kepala TU belum tercatat.';
  end if;
  if exists (
    select 1 from public.letter_approvals approval
    where approval.request_id = p_request_id
      and approval.approver_role = 'kepala_sekolah'
      and approval.decision <> 'approved'
  ) then
    raise exception 'Permintaan ini memiliki keputusan Kepala Sekolah yang bukan persetujuan.';
  end if;

  select * into v_template
  from public.letter_templates template
  where template.id = v_request.template_id
    and template.name = 'SKL (Permintaan TTE Kelulusan)'
    and not template.requires_number;
  if not found then
    raise exception 'Template khusus permintaan TTE SKL tidak ditemukan.';
  end if;

  select * into v_record
  from public.graduation_records record
  where record.tte_request_id = p_request_id
    and record.status = 'LULUS'
    and nullif(btrim(record.skl_number), '') is not null
    and record.skl_issue_date is not null
  for update;
  if not found then
    raise exception 'Data SKL tidak siap atau tidak terhubung ke antrean TTE ini.';
  end if;
  select * into v_campaign
  from public.graduation_campaigns campaign
  where campaign.id = v_record.campaign_id
    and campaign.is_published
    and campaign.tte_enabled
    and now() >= campaign.release_at;
  if not found then
    raise exception 'Kampanye SKL belum terbit atau TTE belum diaktifkan.';
  end if;
  if v_record.tte_status = 'SUDAH_DITANDATANGANI' then
    select * into v_issued
    from public.letter_issued issued
    where issued.request_id = p_request_id;
    if found then return v_issued; end if;
  end if;
  if v_record.tte_status <> 'MENUNGGU_TTE' then
    raise exception 'Status TTE SKL bukan antrean yang dapat ditandatangani.';
  end if;

  select * into v_school
  from public.school_settings school
  where school.id = 1;
  if nullif(btrim(v_school.principal_name), '') is not null
    and btrim(p_signer_name) <> btrim(v_school.principal_name) then
    raise exception 'Nama penandatangan tidak sesuai data Kepala Sekolah.';
  end if;
  if nullif(btrim(v_school.principal_nip), '') is not null
    and btrim(coalesce(p_signer_nip, '')) <> btrim(v_school.principal_nip) then
    raise exception 'NIP penandatangan tidak sesuai data Kepala Sekolah.';
  end if;

  v_letter_number := 'SKL-TTE-' || v_record.skl_number || '-' || left(v_record.id::text, 8);
  insert into public.letter_approvals (
    request_id, approver_id, approver_role, decision, note
  )
  values (p_request_id, auth.uid(), 'kepala_sekolah', 'approved', 'TTE SKL disahkan oleh Kepala Sekolah.');

  insert into public.letter_issued (
    request_id, letter_number, sequence_number, category_code, issue_date,
    signer_name, signer_position, signer_nip, issued_by, html_snapshot, tte_html_snapshot
  )
  values (
    p_request_id, v_letter_number, 0, 'SKL', v_record.skl_issue_date,
    btrim(p_signer_name), 'Kepala Sekolah', nullif(btrim(coalesce(p_signer_nip, '')), ''),
    auth.uid(), coalesce(v_request.form_data ->> 'skl_html', ''), p_tte_html_snapshot
  )
  returning * into v_issued;

  update public.letter_requests
  set status = 'issued',
      approved_at = coalesce(approved_at, now()),
      issued_at = now()
  where id = p_request_id;

  return v_issued;
end;
$function$;

revoke all on function public.letter_sign_skl_tte(uuid,text,text,text) from public, anon;
grant execute on function public.letter_sign_skl_tte(uuid,text,text,text) to authenticated;

create or replace function public.verify_skl_qr(p_token uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  select case
    when campaign.id is not null
      and campaign.is_published
      and now() >= campaign.release_at
      and record.status = 'LULUS'
      and nullif(btrim(record.skl_number), '') is not null
      and record.skl_issue_date is not null then
      jsonb_build_object(
        'valid', true,
        'student_name', record.student_name,
        'nisn_masked', case
          when length(regexp_replace(coalesce(record.nisn, ''), '[^0-9]', '', 'g')) >= 4
            then left(regexp_replace(record.nisn, '[^0-9]', '', 'g'), 2)
              || repeat('*', greatest(length(regexp_replace(record.nisn, '[^0-9]', '', 'g')) - 4, 2))
              || right(regexp_replace(record.nisn, '[^0-9]', '', 'g'), 2)
          else null
        end,
        'skl_number', record.skl_number,
        'status', record.status,
        'skl_issue_date', record.skl_issue_date,
        'tte_status', record.tte_status,
        'school_name', coalesce(nullif(btrim(school.school_name), ''), 'UPT SMA Negeri 7 Maros')
      )
    else jsonb_build_object('valid', false)
  end
  from (select 1) seed
  left join public.graduation_records record on record.verification_token = p_token
  left join public.graduation_campaigns campaign on campaign.id = record.campaign_id
  left join public.school_settings school on school.id = 1;
$function$;

revoke all on function public.verify_skl_qr(uuid) from public;
grant execute on function public.verify_skl_qr(uuid) to anon, authenticated;

commit;
