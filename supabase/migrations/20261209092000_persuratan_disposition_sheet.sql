begin;

alter table public.letter_incoming
  add column if not exists letter_nature text not null default 'Biasa';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.letter_incoming'::regclass
      and conname = 'letter_incoming_letter_nature_check'
  ) then
    alter table public.letter_incoming
      add constraint letter_incoming_letter_nature_check
      check (letter_nature in ('Biasa', 'Segera', 'Sangat Segera', 'Rahasia', 'Sangat Rahasia'));
  end if;
end;
$$;

commit;
