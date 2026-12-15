begin;

create or replace function public.get_public_eosis_live_count()
returns json
language sql
stable
security definer
set search_path = ''
as $function$
  select json_build_object(
    'pemilihan_aktif',
    coalesce((select settings.pemilihan_aktif from public.pengaturan settings order by settings.id limit 1), false),
    'total_suara',
    (select count(*) from public.suara),
    'checked_at',
    pg_catalog.now(),
    'candidates',
    coalesce(
      (
        select json_agg(
          json_build_object(
            'no_urut', candidate.no_urut,
            'nama_ketua', candidate.nama_ketua,
            'nama_wakil', candidate.nama_wakil,
            'foto_url', candidate.foto_url,
            'total_suara', candidate.total_suara
          )
          order by candidate.no_urut
        )
        from public.kandidat candidate
      ),
      '[]'::json
    )
  );
$function$;

commit;
