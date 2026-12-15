begin;

do $migration$
begin
  if exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'school_settings'
      and column_name = 'allow_non_admin_password_change'
  ) and not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'school_settings'
      and column_name = 'non_admin_password_change_enabled'
  ) then
    alter table public.school_settings
      rename column allow_non_admin_password_change to non_admin_password_change_enabled;
  elsif not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'school_settings'
      and column_name = 'non_admin_password_change_enabled'
  ) then
    alter table public.school_settings
      add column non_admin_password_change_enabled boolean not null default true;
  elsif exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'school_settings'
      and column_name = 'allow_non_admin_password_change'
  ) then
    raise exception 'Both password setting columns exist; reconcile values before applying this migration.';
  end if;
end;
$migration$;

create or replace function public.set_non_admin_password_change_enabled(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null or not exists (
    select 1
    from public.profiles profile
    where profile.id = auth.uid()
      and profile.role::text = 'super_admin'
      and profile.status::text = 'active'
  ) then
    raise exception 'Hanya Administrator aktif yang dapat mengubah pengaturan Ubah Kata Sandi.'
      using errcode = '42501';
  end if;

  update public.school_settings
  set non_admin_password_change_enabled = p_enabled,
      updated_at = pg_catalog.now()
  where id = (
    select settings.id
    from public.school_settings settings
    order by settings.id
    limit 1
  );

  if not found then
    raise exception 'Pengaturan sekolah belum tersedia.';
  end if;

  return true;
end;
$function$;

revoke all on function public.set_non_admin_password_change_enabled(boolean) from public, anon;
grant execute on function public.set_non_admin_password_change_enabled(boolean) to authenticated;

commit;
