create or replace function public.sync_teacher_profile_from_nip()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  affected_nip text;
  matching_profile_id uuid;
  matching_profile_count integer;
  matching_teacher_count integer;
begin
  for affected_nip in
    select distinct btrim(changed_nip)
    from unnest(array[
      new.nip,
      case when tg_op = 'UPDATE' then old.nip else null end
    ]) as changed(changed_nip)
    where changed_nip is not null
      and btrim(changed_nip) <> ''
  loop
    matching_profile_id := null;

    select count(*)
    into matching_profile_count
    from public.profiles profile
    where btrim(profile.username) = affected_nip
      and profile.role::text in (
        'kepala_sekolah',
        'operator',
        'kepala_tata_usaha',
        'staff_tata_usaha',
        'guru',
        'guru_bk',
        'tendik',
        'bendahara'
      );

    select count(*)
    into matching_teacher_count
    from public.teachers teacher
    where btrim(teacher.nip) = affected_nip;

    if matching_profile_count = 1 and matching_teacher_count = 1 then
      select profile.id
      into matching_profile_id
      from public.profiles profile
      where btrim(profile.username) = affected_nip
        and profile.role::text in (
          'kepala_sekolah',
          'operator',
          'kepala_tata_usaha',
          'staff_tata_usaha',
          'guru',
          'guru_bk',
          'tendik',
          'bendahara'
        )
      limit 1;
    end if;

    update public.teachers teacher
    set profile_id = matching_profile_id
    where btrim(teacher.nip) = affected_nip
      and teacher.profile_id is distinct from matching_profile_id;
  end loop;

  return new;
end;
$function$;

create or replace function public.sync_teacher_profile_from_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  matching_profile_count integer;
  matching_teacher_count integer;
begin
  update public.teachers teacher
  set profile_id = null
  where teacher.profile_id = new.id
    and (
      new.username is null
      or btrim(teacher.nip) is distinct from btrim(new.username)
      or new.role::text not in (
        'kepala_sekolah',
        'operator',
        'kepala_tata_usaha',
        'staff_tata_usaha',
        'guru',
        'guru_bk',
        'tendik',
        'bendahara'
      )
    );

  if new.username is null
    or btrim(new.username) = ''
    or new.role::text not in (
      'kepala_sekolah',
      'operator',
      'kepala_tata_usaha',
      'staff_tata_usaha',
      'guru',
      'guru_bk',
      'tendik',
      'bendahara'
    )
  then
    return new;
  end if;

  select count(*)
  into matching_profile_count
  from public.profiles profile
  where btrim(profile.username) = btrim(new.username)
    and profile.role::text in (
      'kepala_sekolah',
      'operator',
      'kepala_tata_usaha',
      'staff_tata_usaha',
      'guru',
      'guru_bk',
      'tendik',
      'bendahara'
    );

  select count(*)
  into matching_teacher_count
  from public.teachers teacher
  where btrim(teacher.nip) = btrim(new.username);

  if matching_profile_count = 1 and matching_teacher_count = 1 then
    update public.teachers teacher
    set profile_id = new.id
    where btrim(teacher.nip) = btrim(new.username)
      and (teacher.profile_id is null or teacher.profile_id = new.id);
  end if;

  return new;
end;
$function$;
