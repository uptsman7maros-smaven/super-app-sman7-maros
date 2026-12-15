begin;

alter table public.school_settings
  add column if not exists allow_non_admin_password_change boolean not null default true;

create or replace function public.set_non_admin_password_change_enabled(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if auth.uid() is null
    or not public.has_active_role(array['super_admin'::public.app_role]) then
    raise exception 'Hanya Administrator aktif yang dapat mengubah pengaturan Ubah Kata Sandi.'
      using errcode = '42501';
  end if;

  update public.school_settings
  set allow_non_admin_password_change = p_enabled
  where id = (select id from public.school_settings order by id limit 1);

  if not found then
    raise exception 'Pengaturan sekolah belum tersedia.';
  end if;

  return true;
end;
$function$;

revoke all on function public.set_non_admin_password_change_enabled(boolean) from public, anon;
grant execute on function public.set_non_admin_password_change_enabled(boolean) to authenticated;

commit;