-- Enable RLS on every public table, FORCE so owners are covered too,
-- ensure standard app policies exist, and auto-enable RLS on future CREATE TABLE.
-- Does NOT delete attendance, students, notes, or any rows. Safe to re-run.
-- Run on the ATTENDANCE database (not salary).

-- ---------------------------------------------------------------------------
-- 1) Helper: apply standard authenticated policies to one table
-- ---------------------------------------------------------------------------
create or replace function public.ensure_app_table_rls(p_table text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  select_using text;
  list_ok boolean;
begin
  if p_table is null or p_table = '' then
    return;
  end if;
  if to_regclass(format('public.%I', p_table)) is null then
    return;
  end if;
  -- Special table: keep its own policies (email allow-list).
  if p_table = 'app_access_emails' then
    execute format('alter table public.%I enable row level security', p_table);
    execute format('alter table public.%I force row level security', p_table);
    return;
  end if;

  execute format('alter table public.%I enable row level security', p_table);
  execute format('alter table public.%I force row level security', p_table);

  list_ok := p_table in (
    'academic_years', 'grades', 'classes', 'tracks', 'specializations',
    'students', 'student_assignments',
    'teachers', 'teacher_source_records', 'teacher_teaching_assignments',
    'lessons'
  );
  select_using := case
    when list_ok then 'public.has_app_access()'
    else 'public.has_app_access() and not public.is_attendance_viewer()'
  end;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = p_table
      and policyname = format('authenticated_select_%s', p_table)
  ) then
    execute format(
      'create policy %I on public.%I for select to authenticated using (%s)',
      format('authenticated_select_%s', p_table),
      p_table,
      select_using
    );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = p_table
      and policyname = format('authenticated_insert_%s', p_table)
  ) then
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (not public.cannot_write_attendance())',
      format('authenticated_insert_%s', p_table),
      p_table
    );
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = p_table
      and policyname = format('authenticated_update_%s', p_table)
  ) then
    execute format(
      'create policy %I on public.%I for update to authenticated using (not public.cannot_write_attendance()) with check (not public.cannot_write_attendance())',
      format('authenticated_update_%s', p_table),
      p_table
    );
  end if;

  -- students: no DELETE policy for authenticated (permanent entity).
  if p_table <> 'students'
     and not exists (
       select 1 from pg_policies
       where schemaname = 'public' and tablename = p_table
         and policyname = format('authenticated_delete_%s', p_table)
     )
  then
    execute format(
      'create policy %I on public.%I for delete to authenticated using (not public.cannot_write_attendance())',
      format('authenticated_delete_%s', p_table),
      p_table
    );
  end if;

  execute format('revoke all on table public.%I from anon', p_table);
  execute format('revoke all on table public.%I from public', p_table);
  if p_table = 'students' then
    execute format('grant select, insert, update on table public.%I to authenticated', p_table);
    execute format('revoke delete on table public.%I from authenticated', p_table);
  else
    execute format(
      'grant select, insert, update, delete on table public.%I to authenticated',
      p_table
    );
  end if;
end;
$$;

revoke all on function public.ensure_app_table_rls(text) from public;
revoke all on function public.ensure_app_table_rls(text) from anon;
grant execute on function public.ensure_app_table_rls(text) to postgres;

-- ---------------------------------------------------------------------------
-- 2) Enable RLS + policies on every existing public table
-- ---------------------------------------------------------------------------
do $$
declare
  t record;
begin
  for t in
    select tablename
    from pg_tables
    where schemaname = 'public'
    order by tablename
  loop
    perform public.ensure_app_table_rls(t.tablename);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3) Future CREATE TABLE in public → auto RLS + default policies
-- ---------------------------------------------------------------------------
create or replace function public.trg_enable_rls_on_new_table()
returns event_trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  obj record;
  tbl text;
begin
  for obj in
    select *
    from pg_event_trigger_ddl_commands()
    where command_tag = 'CREATE TABLE'
      and object_type = 'table'
      and schema_name = 'public'
  loop
    tbl := obj.object_identity;
    -- object_identity is like public.foo — strip schema for ensure helper
    tbl := regexp_replace(tbl, '^public\.', '');
    tbl := trim(both '"' from tbl);
    perform public.ensure_app_table_rls(tbl);
  end loop;
end;
$$;

revoke all on function public.trg_enable_rls_on_new_table() from public;
revoke all on function public.trg_enable_rls_on_new_table() from anon;

drop event trigger if exists enable_rls_on_new_public_table;
create event trigger enable_rls_on_new_public_table
  on ddl_command_end
  when tag in ('CREATE TABLE')
  execute function public.trg_enable_rls_on_new_table();

notify pgrst, 'reload schema';

select '040 rls all tables and future ok' as status;
