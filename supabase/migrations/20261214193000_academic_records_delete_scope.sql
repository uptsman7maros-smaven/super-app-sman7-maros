drop policy if exists academic_records_delete_role_scope
  on public.academic_records;

create policy academic_records_delete_role_scope
  on public.academic_records
  as restrictive
  for delete to authenticated
  using (
    public.has_active_role(array[
      'super_admin'::public.app_role,
      'operator'::public.app_role
    ])
  );
