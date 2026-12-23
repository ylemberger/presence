-- Let h.babad@bybs.org.il open a student card, read-only.
-- Role stays viewer: no writes, and other pages stay closed in the app.
-- Other viewers stay list-only. Does not delete students, attendance, or notes.
-- Run on the ATTENDANCE Supabase project → SQL Editor. Safe to run again.

create or replace function public.viewer_may_read_student_card()
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select public.access_role() is not distinct from 'viewer'
    and lower(trim(coalesce(auth.jwt() ->> 'email', ''))) = 'h.babad@bybs.org.il';
$$;

revoke all on function public.viewer_may_read_student_card() from public;
revoke all on function public.viewer_may_read_student_card() from anon;
grant execute on function public.viewer_may_read_student_card() to authenticated;

do $$
declare
  pol record;
begin
  for pol in
    select tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and cmd = 'SELECT'
      and 'authenticated' = any (roles)
      and tablename <> 'app_access_emails'
      and coalesce(qual, '') like '%is_attendance_viewer%'
  loop
    execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);
    execute format(
      'create policy %I on public.%I for select to authenticated using (public.has_app_access() and (not public.is_attendance_viewer() or public.viewer_may_read_student_card()))',
      pol.policyname,
      pol.tablename
    );
  end loop;
end $$;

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
    else 'public.has_app_access() and (not public.is_attendance_viewer() or public.viewer_may_read_student_card())'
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

notify pgrst, 'reload schema';
