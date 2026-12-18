alter table public.letter_incoming
  add column if not exists tracking_token uuid not null default gen_random_uuid();

create unique index if not exists letter_incoming_tracking_token_unique
  on public.letter_incoming (tracking_token);

create or replace function public.guest_track_letter(p_tracking_token uuid)
returns table (status text, received_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $function$
  select incoming.follow_up_status::text, incoming.created_at
  from public.letter_incoming incoming
  where incoming.tracking_token = p_tracking_token;
$function$;

revoke all on function public.guest_track_letter(uuid) from public;
grant execute on function public.guest_track_letter(uuid) to anon, authenticated;

alter table public.library_digital_books
  add column if not exists subject text,
  add column if not exists class_name text;

grant insert (subject, class_name)
  on public.library_digital_books to authenticated;
grant update (subject, class_name)
  on public.library_digital_books to authenticated;

create or replace function public.library_list_digital_books_with_metadata()
returns table (
  id uuid,
  title text,
  author text,
  description text,
  file_path text,
  active boolean,
  drive_url text,
  subject text,
  class_name text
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
    end,
    book.subject,
    book.class_name
  from public.library_digital_books book
  where book.active
  order by book.title;
end;
$function$;

revoke all on function public.library_list_digital_books_with_metadata()
  from public, anon;
grant execute on function public.library_list_digital_books_with_metadata()
  to authenticated;

create or replace function public.school_announcement_visible_to_current_user(
  p_is_published boolean,
  p_audience text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select
    public.superapp_has_active_role(array[
      'super_admin', 'operator', 'kepala_sekolah', 'kepala_tata_usaha',
      'staff_tata_usaha', 'guru', 'guru_bk', 'tendik', 'bendahara',
      'siswa', 'orang_tua'
    ]::text[])
    and (
      (
        p_is_published is true
        and (
          lower(btrim(p_audience)) = 'semua pengguna'
          or (
            lower(btrim(p_audience)) = 'orang tua'
            and public.superapp_has_active_role(array['orang_tua']::text[])
          )
          or (
            lower(btrim(p_audience)) = 'guru'
            and public.superapp_has_active_role(array['guru', 'guru_bk']::text[])
          )
          or (
            lower(btrim(p_audience)) = 'siswa'
            and public.superapp_has_active_role(array['siswa']::text[])
          )
          or (
            lower(btrim(p_audience)) = 'tenaga kependidikan'
            and public.superapp_has_active_role(array[
              'tendik', 'staff_tata_usaha', 'kepala_tata_usaha'
            ]::text[])
          )
          or (
            lower(btrim(p_audience)) = 'operator'
            and public.superapp_has_active_role(array['operator']::text[])
          )
          or (
            lower(btrim(p_audience)) = 'kepala sekolah'
            and public.superapp_has_active_role(array['kepala_sekolah']::text[])
          )
        )
      )
      or public.superapp_has_active_role(array['super_admin', 'operator']::text[])
    );
$function$;

revoke all on function public.school_announcement_visible_to_current_user(boolean, text)
  from public, anon;
grant execute on function public.school_announcement_visible_to_current_user(boolean, text)
  to authenticated;

alter table if exists public.attendance_records
  add column if not exists student_id uuid references public.students(id) on delete set null;
alter table if exists public.library_loans
  add column if not exists student_id uuid references public.students(id) on delete set null;
alter table if exists public.inv_loans
  add column if not exists student_id uuid references public.students(id) on delete set null;

alter type public.app_role add value if not exists 'orang_tua';

create table if not exists public.parent_student_links (
  id uuid primary key default gen_random_uuid(),
  parent_profile_id uuid not null references public.profiles(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null,
  constraint parent_student_links_pair_unique unique (parent_profile_id, student_id)
);

create index if not exists parent_student_links_student_idx
  on public.parent_student_links (student_id);

alter table public.parent_student_links enable row level security;
revoke all on public.parent_student_links from public, anon, authenticated;
grant select, insert, delete on public.parent_student_links to authenticated;

drop policy if exists parent_student_links_admin_read on public.parent_student_links;
create policy parent_student_links_admin_read on public.parent_student_links
  for select to authenticated
  using (public.superapp_has_active_role(array['super_admin', 'operator']::text[]));

drop policy if exists parent_student_links_parent_read on public.parent_student_links;
create policy parent_student_links_parent_read on public.parent_student_links
  for select to authenticated
  using (
    parent_profile_id = auth.uid()
    and exists (
      select 1
      from public.profiles profile
      where profile.id = auth.uid()
        and profile.status::text = 'active'
        and profile.role::text = 'orang_tua'
    )
  );

drop policy if exists parent_student_links_admin_insert on public.parent_student_links;
create policy parent_student_links_admin_insert on public.parent_student_links
  for insert to authenticated
  with check (
    public.superapp_has_active_role(array['super_admin', 'operator']::text[])
    and created_by = auth.uid()
    and exists (
      select 1
      from public.profiles parent
      where parent.id = parent_profile_id
        and parent.status::text = 'active'
        and parent.role::text = 'orang_tua'
    )
  );

drop policy if exists parent_student_links_admin_delete on public.parent_student_links;
create policy parent_student_links_admin_delete on public.parent_student_links
  for delete to authenticated
  using (public.superapp_has_active_role(array['super_admin', 'operator']::text[]));

create or replace function public.get_parent_portal_summary()
returns table (
  student_id uuid,
  student_name text,
  class_name text,
  attendance_today text,
  class_schedule jsonb,
  graduation_status text,
  skl_request_status text,
  library_open_loans bigint,
  inventory_open_loans bigint,
  announcements jsonb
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
      and profile.role::text = 'orang_tua'
  ) then
    raise exception 'Portal ini hanya tersedia untuk akun orang tua aktif.'
      using errcode = '42501';
  end if;

  return query
  select
    student.id,
    student.full_name,
    class.name,
    (
      select attendance.status::text
      from public.attendance_records attendance
      where attendance.student_id = student.id
        and attendance.attendance_date = (now() at time zone 'Asia/Makassar')::date
      order by attendance.created_at desc
      limit 1
    ),
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'weekday', schedule.weekday,
          'start_time', to_char(schedule.start_time, 'HH24:MI'),
          'end_time', to_char(schedule.end_time, 'HH24:MI'),
          'subject', schedule.subject,
          'room', schedule.room
        )
        order by schedule.weekday, schedule.start_time
      )
      from public.academic_lesson_schedules schedule
      join public.academic_years academic_year
        on academic_year.id = schedule.academic_year_id
       and academic_year.is_active
      where schedule.class_id = student.class_id
    ), '[]'::jsonb),
    (
      select graduation.status
      from public.graduation_records graduation
      join public.graduation_campaigns campaign
        on campaign.id = graduation.campaign_id
       and campaign.is_published
       and campaign.release_at <= now()
      where graduation.student_id = student.id
      order by campaign.release_at desc
      limit 1
    ),
    (
      select request.status
      from public.letter_requests request
      where request.requester_id = student.profile_id
        and request.subject like 'Permintaan TTE SKL - %'
      order by request.created_at desc
      limit 1
    ),
    (
      select count(*)::bigint
      from public.library_loans loan
      where loan.student_id = student.id
        and loan.returned_at is null
    ),
    (
      select count(*)::bigint
      from public.inv_loans loan
      where loan.student_id = student.id
        and loan.status <> 'Dikembalikan'
    ),
    coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'title', announcement.title,
          'body', announcement.body,
          'published_at', announcement.published_at
        )
        order by announcement.published_at desc
      )
      from (
        select announcement.title, announcement.body, announcement.published_at
        from public.school_announcements announcement
        where announcement.is_published
          and (
            lower(btrim(announcement.audience)) = 'semua pengguna'
            or lower(btrim(announcement.audience)) = 'orang tua'
          )
        order by announcement.published_at desc
        limit 10
      ) announcement
    ), '[]'::jsonb)
  from public.parent_student_links link
  join public.students student on student.id = link.student_id
  left join public.classes class on class.id = student.class_id
  where link.parent_profile_id = auth.uid()
    and student.status = 'Active'
  order by student.full_name;
end;
$function$;

revoke all on function public.get_parent_portal_summary() from public, anon;
grant execute on function public.get_parent_portal_summary() to authenticated;
