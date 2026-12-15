-- Notes that staff can pick when printing a student / attendance report.
-- Does not delete attendance, students, or existing notes. Safe to re-run.

create table if not exists report_print_notes (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  body text not null,
  kind text not null default 'general'
    check (kind in ('general', 'half_a', 'half_b', 'student', 'custom')),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_report_print_notes_active
  on report_print_notes (is_active, sort_order, label);

alter table report_print_notes enable row level security;
alter table report_print_notes force row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'report_print_notes'
      and policyname = 'authenticated_select_report_print_notes'
  ) then
    create policy "authenticated_select_report_print_notes"
      on report_print_notes for select to authenticated
      using (public.has_app_access());
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'report_print_notes'
      and policyname = 'authenticated_insert_report_print_notes'
  ) then
    create policy "authenticated_insert_report_print_notes"
      on report_print_notes for insert to authenticated
      with check (not public.cannot_write_attendance());
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'report_print_notes'
      and policyname = 'authenticated_update_report_print_notes'
  ) then
    create policy "authenticated_update_report_print_notes"
      on report_print_notes for update to authenticated
      using (not public.cannot_write_attendance())
      with check (not public.cannot_write_attendance());
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'report_print_notes'
      and policyname = 'authenticated_delete_report_print_notes'
  ) then
    create policy "authenticated_delete_report_print_notes"
      on report_print_notes for delete to authenticated
      using (not public.cannot_write_attendance());
  end if;
end $$;

comment on table report_print_notes is
  'Reusable header notes for printing student cards and attendance reports (e.g. מחצית א).';

notify pgrst, 'reload schema';

select '041 report print notes ok' as status;
