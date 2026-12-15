begin;

do $migration$
declare
  v_definition text;
  v_old_block constant text := $old$
  if v_session.session_type <> 'subject' then
    raise exception 'QR kedatangan/kepulangan sekolah harus berupa QR pribadi siswa yang dipindai petugas.';
  end if;
$old$;
  v_block_count integer;
begin
  v_definition := pg_get_functiondef(
    'public.submit_attendance_qr(text,text,text)'::regprocedure
  );
  v_block_count := (
    length(v_definition) - length(replace(v_definition, v_old_block, ''))
  ) / length(v_old_block);

  if v_block_count = 0
    and position('QR kedatangan/kepulangan sekolah harus berupa QR pribadi siswa yang dipindai petugas.' in v_definition) = 0 then
    return;
  end if;

  if v_block_count <> 1 then
    raise exception
      'Expected one school-session QR rejection block in submit_attendance_qr; found %.',
      v_block_count;
  end if;

  execute replace(v_definition, v_old_block, '');
end;
$migration$;

commit;
