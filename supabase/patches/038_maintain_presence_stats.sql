-- Weekly/keepalive maintenance: refresh planner stats only.
-- Does not DELETE / UPDATE / TRUNCATE attendance, students, or change logs.
-- Safe to re-run.

create or replace function maintain_presence_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  -- ANALYZE only — never VACUUM (cannot run inside a function) and never DELETE.
  analyze academic_years;
  analyze students;
  analyze student_assignments;
  analyze lessons;
  analyze lesson_occurrences;
  analyze student_lesson_assignments;
  analyze attendance;
  analyze attendance_change_log;
  analyze teachers;
  analyze teacher_source_records;

  return jsonb_build_object(
    'ok', true,
    'analyzed_at', timezone('utc', now())
  );
end;
$$;

revoke all on function maintain_presence_stats() from public;
-- Cron uses the service role key; authenticated app users do not need this.
grant execute on function maintain_presence_stats() to service_role;

notify pgrst, 'reload schema';

select '038 maintain_presence_stats ok' as status;
