begin;

create or replace function public.cancel_graduation_campaign(p_campaign_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_deleted_id uuid;
begin
  if auth.uid() is null or not public.has_active_role(array[
    'super_admin'::public.app_role,
    'operator'::public.app_role
  ]) then
    raise exception 'Hanya Administrator yang dapat membatalkan kampanye kelulusan.';
  end if;

  delete from public.graduation_campaigns
  where id = p_campaign_id
  returning id into v_deleted_id;

  if v_deleted_id is null then
    raise exception 'Kampanye kelulusan tidak ditemukan atau sudah dibatalkan.';
  end if;

  return v_deleted_id;
end;
$$;

revoke all on function public.cancel_graduation_campaign(uuid) from public, anon;
grant execute on function public.cancel_graduation_campaign(uuid) to authenticated;

commit;
