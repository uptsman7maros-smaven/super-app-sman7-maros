create table if not exists public.guest_account_settings (
  id smallint primary key check (id = 1),
  expiration_hours integer not null default 24
    check (expiration_hours between 1 and 720),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

insert into public.guest_account_settings (id, expiration_hours)
values (1, 24)
on conflict (id) do nothing;

create table if not exists public.guest_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  account_role text not null default 'tamu' check (account_role = 'tamu'),
  status text not null default 'active' check (status in ('active', 'expired', 'revoked')),
  email text not null,
  full_name text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists guest_accounts_expiration_idx
  on public.guest_accounts (expires_at)
  where status = 'active';

alter table public.guest_account_settings enable row level security;
alter table public.guest_accounts enable row level security;

grant select, update on public.guest_account_settings to authenticated;
grant select on public.guest_accounts to authenticated;

drop policy if exists guest_account_settings_admin_read on public.guest_account_settings;
create policy guest_account_settings_admin_read on public.guest_account_settings
for select to authenticated
using (public.has_active_role(array['super_admin', 'operator']::public.app_role[]));

drop policy if exists guest_account_settings_admin_update on public.guest_account_settings;
create policy guest_account_settings_admin_update on public.guest_account_settings
for update to authenticated
using (public.has_active_role(array['super_admin', 'operator']::public.app_role[]))
with check (public.has_active_role(array['super_admin', 'operator']::public.app_role[]));

drop policy if exists guest_accounts_read_self on public.guest_accounts;
create policy guest_accounts_read_self on public.guest_accounts
for select to authenticated
using (user_id = auth.uid());

create or replace function public.create_guest_account_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expiration_hours integer;
  v_full_name text;
begin
  if new.raw_user_meta_data ->> 'account_type' is distinct from 'guest' then
    return new;
  end if;

  select settings.expiration_hours
  into v_expiration_hours
  from public.guest_account_settings settings
  where settings.id = 1;

  v_full_name := nullif(btrim(new.raw_user_meta_data ->> 'full_name'), '');

  insert into public.guest_accounts (
    user_id,
    account_role,
    status,
    email,
    full_name,
    expires_at
  )
  values (
    new.id,
    'tamu',
    'active',
    lower(btrim(new.email)),
    coalesce(v_full_name, 'Tamu'),
    now() + make_interval(hours => coalesce(v_expiration_hours, 24))
  );

  return new;
end;
$$;

revoke all on function public.create_guest_account_for_auth_user() from public, anon, authenticated;

drop trigger if exists create_guest_account_after_auth_signup on auth.users;
create trigger create_guest_account_after_auth_signup
after insert on auth.users
for each row execute function public.create_guest_account_for_auth_user();

create or replace function public.is_active_guest_account()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.guest_accounts guest
    where guest.user_id = auth.uid()
      and guest.account_role = 'tamu'
      and guest.status = 'active'
      and guest.expires_at > now()
  );
$$;

revoke all on function public.is_active_guest_account() from public, anon;
grant execute on function public.is_active_guest_account() to authenticated;

create or replace function public.guest_default_disposition_assignee()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_assignee_id uuid;
begin
  if not public.is_active_guest_account() then
    return null;
  end if;

  select profile.id
  into v_assignee_id
  from public.profiles profile
  where profile.status = 'active'
    and profile.role::text in (
      'staff_tata_usaha',
      'kepala_tata_usaha',
      'kepala_sekolah',
      'operator',
      'super_admin'
    )
  order by case profile.role::text
    when 'staff_tata_usaha' then 1
    when 'kepala_tata_usaha' then 2
    when 'kepala_sekolah' then 3
    when 'operator' then 4
    else 5
  end, profile.full_name
  limit 1;

  return v_assignee_id;
end;
$$;

revoke all on function public.guest_default_disposition_assignee() from public, anon;
grant execute on function public.guest_default_disposition_assignee() to authenticated;

alter table public.letter_incoming
  alter column created_by drop not null;

alter table public.letter_incoming
  drop constraint if exists letter_incoming_created_by_fkey;
alter table public.letter_incoming
  add constraint letter_incoming_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

alter table public.letter_dispositions
  alter column created_by drop not null;

alter table public.letter_dispositions
  drop constraint if exists letter_dispositions_created_by_fkey;
alter table public.letter_dispositions
  add constraint letter_dispositions_created_by_fkey
  foreign key (created_by) references auth.users(id) on delete set null;

drop policy if exists letter_incoming_guest_read_self on public.letter_incoming;
create policy letter_incoming_guest_read_self on public.letter_incoming
for select to authenticated
using (
  created_by = auth.uid()
  and public.is_active_guest_account()
);

drop policy if exists letter_incoming_guest_insert_self on public.letter_incoming;
create policy letter_incoming_guest_insert_self on public.letter_incoming
for insert to authenticated
with check (
  created_by = auth.uid()
  and public.is_active_guest_account()
);

drop policy if exists letter_dispositions_guest_read_self on public.letter_dispositions;
create policy letter_dispositions_guest_read_self on public.letter_dispositions
for select to authenticated
using (
  created_by = auth.uid()
  and public.is_active_guest_account()
  and exists (
    select 1
    from public.letter_incoming incoming
    where incoming.id = incoming_id
      and incoming.created_by = auth.uid()
  )
);

drop policy if exists letter_dispositions_guest_insert_self on public.letter_dispositions;
create policy letter_dispositions_guest_insert_self on public.letter_dispositions
for insert to authenticated
with check (
  created_by = auth.uid()
  and public.is_active_guest_account()
  and assigned_to = public.guest_default_disposition_assignee()
  and exists (
    select 1
    from public.letter_incoming incoming
    where incoming.id = incoming_id
      and incoming.created_by = auth.uid()
  )
);

grant select, insert on public.letter_incoming to authenticated;
grant select, insert on public.letter_dispositions to authenticated;

create or replace function public.submit_guest_letter(
  p_sender text,
  p_external_number text,
  p_letter_date date,
  p_subject text,
  p_letter_nature text,
  p_summary text,
  p_instruction text
)
returns table (
  submitted_incoming_id uuid,
  submitted_disposition_id uuid,
  generated_external_number text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_assignee_id uuid;
  v_incoming public.letter_incoming;
  v_disposition public.letter_dispositions;
  v_external_number text;
begin
  if not public.is_active_guest_account() then
    raise exception 'Akun tamu sudah kedaluwarsa atau tidak aktif'
      using errcode = '42501';
  end if;

  if nullif(btrim(p_sender), '') is null or length(p_sender) > 150 then
    raise exception 'Nama/asal pengirim wajib diisi (maksimal 150 karakter)';
  end if;
  if p_letter_date is null then
    raise exception 'Tanggal surat wajib diisi';
  end if;
  if nullif(btrim(p_subject), '') is null or length(p_subject) > 250 then
    raise exception 'Perihal wajib diisi (maksimal 250 karakter)';
  end if;
  if p_letter_nature not in ('Biasa', 'Segera', 'Sangat Segera', 'Rahasia', 'Sangat Rahasia') then
    raise exception 'Sifat surat tidak valid';
  end if;
  if nullif(btrim(p_instruction), '') is null or length(p_instruction) > 4000 then
    raise exception 'Isi disposisi wajib diisi (maksimal 4000 karakter)';
  end if;
  if p_summary is not null and length(p_summary) > 4000 then
    raise exception 'Ringkasan surat maksimal 4000 karakter';
  end if;
  if p_external_number is not null and length(p_external_number) > 100 then
    raise exception 'Nomor surat maksimal 100 karakter';
  end if;

  v_assignee_id := public.guest_default_disposition_assignee();
  if v_assignee_id is null then
    raise exception 'Belum ada petugas TU atau Kepala Sekolah aktif untuk menerima disposisi';
  end if;

  v_external_number := coalesce(
    nullif(btrim(p_external_number), ''),
    'TAMU-' || to_char(timezone('Asia/Makassar', now()), 'YYYYMMDD') || '-' ||
      left(replace(gen_random_uuid()::text, '-', ''), 8)
  );

  insert into public.letter_incoming (
    external_number,
    sender,
    subject,
    letter_date,
    received_date,
    summary,
    follow_up_status,
    created_by,
    letter_nature
  )
  values (
    v_external_number,
    btrim(p_sender),
    btrim(p_subject),
    p_letter_date,
    (timezone('Asia/Makassar', now()))::date,
    nullif(btrim(p_summary), ''),
    'pending',
    auth.uid(),
    p_letter_nature
  )
  returning * into v_incoming;

  insert into public.letter_dispositions (
    incoming_id,
    assigned_to,
    instruction,
    due_date,
    status,
    created_by
  )
  values (
    v_incoming.id,
    v_assignee_id,
    btrim(p_instruction),
    null,
    'assigned',
    auth.uid()
  )
  returning * into v_disposition;

  return query
  select v_incoming.id, v_disposition.id, v_incoming.external_number;
end;
$$;

revoke all on function public.submit_guest_letter(text, text, date, text, text, text, text) from public, anon;
grant execute on function public.submit_guest_letter(text, text, date, text, text, text, text) to authenticated;

create or replace function public.cleanup_expired_guest_accounts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expired_ids uuid[];
  v_deleted_count integer;
begin
  select array_agg(guest.user_id)
  into v_expired_ids
  from public.guest_accounts guest
  where guest.status <> 'active'
     or guest.expires_at <= now();

  if coalesce(array_length(v_expired_ids, 1), 0) = 0 then
    return 0;
  end if;

  update public.letter_incoming incoming
  set created_by = null
  where incoming.created_by = any(v_expired_ids);

  update public.letter_dispositions disposition
  set created_by = null
  where disposition.created_by = any(v_expired_ids);

  delete from auth.users auth_user
  where auth_user.id = any(v_expired_ids);

  get diagnostics v_deleted_count = row_count;
  return v_deleted_count;
end;
$$;

revoke all on function public.cleanup_expired_guest_accounts() from public, anon, authenticated;
grant execute on function public.cleanup_expired_guest_accounts() to postgres;

do $$
declare
  v_job_id bigint;
begin
  for v_job_id in
    select job.jobid
    from cron.job job
    where job.jobname = 'cleanup-expired-guest-accounts'
  loop
    perform cron.unschedule(v_job_id);
  end loop;

  perform cron.schedule(
    'cleanup-expired-guest-accounts',
    '*/15 * * * *',
    'select public.cleanup_expired_guest_accounts();'
  );
end;
$$;

notify pgrst, 'reload schema';
