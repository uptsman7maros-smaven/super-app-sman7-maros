-- Allow staff/admin LPJ users to delete a package and cascade child items.
-- Safe to run repeatedly.

create or replace function public.lpj_delete_package(p_package_id uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.lpj_is_allowed() then
    raise exception 'Hak akses LPJ ditolak';
  end if;
  if p_package_id is null then
    raise exception 'Paket LPJ tidak valid';
  end if;

  delete from public.lpj_packages
  where id = p_package_id;

  return found;
end;
$$;

revoke all on function public.lpj_delete_package(uuid) from public, anon;
grant execute on function public.lpj_delete_package(uuid) to authenticated;
