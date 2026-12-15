begin;

alter table public.library_digital_books
  alter column file_path drop not null;

alter table public.library_digital_books
  add column if not exists drive_url text;

do $migration$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'library_digital_books'
      and column_name = 'drive_file_id'
  ) then
    execute $statement$
      update public.library_digital_books
      set drive_url = 'https://drive.google.com/file/d/' || drive_file_id || '/view'
      where drive_file_id is not null
        and drive_url is null
    $statement$;
  end if;
end;
$migration$;

alter table public.library_digital_books
  drop constraint if exists library_digital_books_source_check;

drop index if exists public.library_digital_books_drive_file_id_idx;
alter table public.library_digital_books
  drop column if exists drive_file_id;

alter table public.library_digital_books
  add constraint library_digital_books_source_check
  check ((file_path is not null) <> (drive_url is not null));

alter table public.library_digital_books
  drop constraint if exists library_digital_books_drive_url_check;
alter table public.library_digital_books
  add constraint library_digital_books_drive_url_check
  check (
    drive_url is null
    or (
      length(drive_url) <= 2048
      and drive_url ~ '^https://(drive\.google\.com|docs\.google\.com)/'
    )
  );

create table if not exists public.graduation_cleanup_queue (
  campaign_id uuid not null,
  student_id uuid not null,
  profile_id uuid,
  nisn text not null,
  student_name text not null,
  created_at timestamptz not null default now(),
  attempts integer not null default 0,
  last_error text,
  primary key (campaign_id, student_id)
);

alter table public.graduation_cleanup_queue enable row level security;
revoke all on public.graduation_cleanup_queue from public, anon, authenticated;
grant all on public.graduation_cleanup_queue to service_role;

create or replace function public.library_is_head_librarian()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    exists (
      select 1
      from public.library_librarian_assignments assignment
      join public.profiles profile on profile.id = assignment.profile_id
      where assignment.profile_id = auth.uid()
        and assignment.active
        and profile.status::text = 'active'
        and profile.role::text in ('guru', 'tendik')
    )
    or public.superapp_teacher_has_additional_role('Kepala Perpustakaan')
    or public.superapp_teacher_has_additional_role('Tenaga Perpustakaan'),
    false
  );
$function$;

create or replace function public.library_can_manage()
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    public.has_active_role(array[
      'super_admin'::public.app_role,
      'operator'::public.app_role
    ])
    or public.library_is_head_librarian(),
    false
  );
$function$;

create or replace function public.library_list_digital_books()
returns table (
  id uuid,
  title text,
  author text,
  description text,
  file_path text,
  active boolean,
  drive_url text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or not exists (
    select 1
    from public.profiles profile
    where profile.id = auth.uid()
      and profile.status::text = 'active'
  ) then
    raise exception 'Akun sekolah aktif diperlukan untuk melihat katalog buku digital.'
      using errcode = '42501';
  end if;

  return query
  select
    book.id,
    book.title,
    book.author,
    book.description,
    book.file_path,
    book.active,
    case
      when public.library_can_manage() then book.drive_url
      when public.has_active_role(array['siswa'::public.app_role])
        and exists (
          select 1
          from public.library_digital_access access
          where access.digital_book_id = book.id
            and access.student_id = auth.uid()
            and access.status = 'active'
            and access.expires_at > now()
        )
        then book.drive_url
      else null::text
    end
  from public.library_digital_books book
  where book.active
  order by book.title;
end;
$function$;

revoke all on function public.library_list_digital_books() from public, anon;
grant execute on function public.library_list_digital_books() to authenticated;

revoke all on function public.library_is_head_librarian() from public, anon;
grant execute on function public.library_is_head_librarian() to authenticated;

create or replace function public.library_assign_head_librarian(p_profile_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null
    or not public.has_active_role(array[
      'super_admin'::public.app_role,
      'operator'::public.app_role
    ]) then
    raise exception 'Hanya Administrator yang dapat menetapkan petugas perpustakaan.';
  end if;

  if not exists (
    select 1
    from public.profiles profile
    where profile.id = p_profile_id
      and profile.status::text = 'active'
      and profile.role::text in ('guru', 'tendik')
  ) then
    raise exception 'Pilih akun guru atau tenaga kependidikan yang aktif.';
  end if;

  insert into public.library_librarian_assignments (profile_id, active, assigned_by, assigned_at)
  values (p_profile_id, true, auth.uid(), now())
  on conflict (profile_id) do update
    set active = true,
        assigned_by = excluded.assigned_by,
        assigned_at = now();
end;
$function$;

revoke all on function public.library_assign_head_librarian(uuid) from public, anon;
grant execute on function public.library_assign_head_librarian(uuid) to authenticated;

drop policy if exists library_librarian_assignments_admin_write
  on public.library_librarian_assignments;
create policy library_librarian_assignments_admin_write
  on public.library_librarian_assignments
  for all to authenticated
  using (public.has_active_role(array[
    'super_admin'::public.app_role,
    'operator'::public.app_role
  ]))
  with check (
    public.has_active_role(array[
      'super_admin'::public.app_role,
      'operator'::public.app_role
    ])
    and exists (
      select 1
      from public.profiles profile
      where profile.id = library_librarian_assignments.profile_id
        and profile.status::text = 'active'
        and profile.role::text in ('guru', 'tendik')
    )
  );

revoke all on table public.library_digital_books from public, anon, authenticated;
grant select (
  id,
  title,
  author,
  description,
  file_path,
  active,
  created_by,
  created_at
) on public.library_digital_books to authenticated;
grant insert (title, author, description, file_path, drive_url, created_by)
  on public.library_digital_books to authenticated;
grant update (title, author, description, file_path, drive_url, active)
  on public.library_digital_books to authenticated;
grant delete on public.library_digital_books to authenticated;

create or replace function public.queue_graduation_cleanup(p_campaign_id uuid)
returns table (
  student_id uuid,
  profile_id uuid,
  nisn text,
  student_name text
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_campaign public.graduation_campaigns%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Operasi pembersihan lulusan hanya tersedia melalui backend.'
      using errcode = '42501';
  end if;

  select campaign.*
  into v_campaign
  from public.graduation_campaigns campaign
  where campaign.id = p_campaign_id
  for update;

  if not found or not v_campaign.is_published or v_campaign.release_at > now() then
    raise exception 'Kampanye belum dirilis secara resmi.';
  end if;

  if not exists (
    select 1
    from public.graduation_records record
    join public.students student on student.id = record.student_id
    join public.classes class on class.id = student.class_id
    where record.campaign_id = p_campaign_id
      and record.status = 'LULUS'
      and class.grade_level = 12
      and class.academic_year_id = v_campaign.academic_year_id
  ) then
    raise exception 'Tidak ada siswa Kelas XII berstatus LULUS untuk dibersihkan.';
  end if;

  if v_campaign.release_at > now() - interval '30 days'
    and exists (
      select 1
      from public.graduation_records record
      join public.students student on student.id = record.student_id
      join public.classes class on class.id = student.class_id
      where record.campaign_id = p_campaign_id
        and record.status = 'LULUS'
        and record.viewed_at is null
        and class.grade_level = 12
        and class.academic_year_id = v_campaign.academic_year_id
    ) then
    raise exception 'Tunggu 30 hari sejak rilis atau pastikan semua siswa LULUS telah melihat hasilnya.';
  end if;

  insert into public.graduation_cleanup_queue (
    campaign_id, student_id, profile_id, nisn, student_name
  )
  select
    p_campaign_id,
    student.id,
    student.profile_id,
    record.nisn,
    record.student_name
  from public.graduation_records record
  join public.students student on student.id = record.student_id
  join public.classes class on class.id = student.class_id
  where record.campaign_id = p_campaign_id
    and record.status = 'LULUS'
    and class.grade_level = 12
    and class.academic_year_id = v_campaign.academic_year_id
  on conflict (campaign_id, student_id) do update
    set profile_id = excluded.profile_id,
        nisn = excluded.nisn,
        student_name = excluded.student_name;

  return query
  select queue.student_id, queue.profile_id, queue.nisn, queue.student_name
  from public.graduation_cleanup_queue queue
  where queue.campaign_id = p_campaign_id
  order by queue.student_name;
end;
$function$;

create or replace function public.finalize_graduation_cleanup(
  p_campaign_id uuid,
  p_student_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_year_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Operasi pembersihan lulusan hanya tersedia melalui backend.'
      using errcode = '42501';
  end if;

  if not exists (
    select 1
    from public.graduation_cleanup_queue queue
    where queue.campaign_id = p_campaign_id
      and queue.student_id = p_student_id
  ) then
    raise exception 'Pembersihan lulusan tidak tercatat dalam antrean.';
  end if;

  select campaign.academic_year_id
  into v_year_id
  from public.graduation_campaigns campaign
  where campaign.id = p_campaign_id
    and campaign.is_published
    and campaign.release_at <= now();

  if v_year_id is null then
    raise exception 'Kampanye tidak lagi dirilis.';
  end if;

  if exists (
    select 1
    from public.students student
    join public.classes class on class.id = student.class_id
    where student.id = p_student_id
      and (
        class.grade_level <> 12
        or class.academic_year_id <> v_year_id
      )
  ) then
    raise exception 'Siswa tidak lagi termasuk Kelas XII pada kampanye ini.';
  end if;

  if exists (
    select 1
    from public.students student
    where student.id = p_student_id
  ) and not exists (
    select 1
    from public.graduation_records record
    where record.campaign_id = p_campaign_id
      and record.student_id = p_student_id
      and record.status = 'LULUS'
  ) then
    raise exception 'Status siswa bukan LULUS pada kampanye ini.';
  end if;

  delete from public.student_class_history history
  where history.student_id = p_student_id;

  delete from public.students student
  where student.id = p_student_id;

  return p_student_id;
end;
$function$;

revoke all on function public.queue_graduation_cleanup(uuid) from public, anon, authenticated;
revoke all on function public.finalize_graduation_cleanup(uuid, uuid) from public, anon, authenticated;
grant execute on function public.queue_graduation_cleanup(uuid) to service_role;
grant execute on function public.finalize_graduation_cleanup(uuid, uuid) to service_role;

notify pgrst, 'reload schema';

commit;
