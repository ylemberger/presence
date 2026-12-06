-- Faster mark counts + leaner storage. Does not delete attendance, students, or change logs.
-- Safe to re-run.

-- Aggregate counts for calendar / lesson lists (RLS applies via SECURITY INVOKER).
create or replace function attendance_mark_counts(
  p_occurrence_ids uuid[],
  p_student_ids uuid[] default null
)
returns table (lesson_occurrence_id uuid, mark_count bigint)
language sql
stable
security invoker
set search_path = public
as $$
  select a.lesson_occurrence_id, count(*)::bigint as mark_count
  from attendance a
  where a.lesson_occurrence_id = any (p_occurrence_ids)
    and (
      p_student_ids is null
      or cardinality(p_student_ids) = 0
      or a.student_id = any (p_student_ids)
    )
  group by a.lesson_occurrence_id;
$$;

revoke all on function attendance_mark_counts(uuid[], uuid[]) from public;
grant execute on function attendance_mark_counts(uuid[], uuid[]) to authenticated;

-- Duplicate of idx_sla_lesson_dates (same columns).
drop index if exists idx_student_lesson_assignments_lesson_dates;

-- Leading column already covered by idx_attendance_occurrence_student.
drop index if exists idx_attendance_occurrence;

-- gap_handling is usually null — index only the rare non-null rows.
drop index if exists idx_lo_gap_handling;
create index if not exists idx_lo_gap_handling
  on lesson_occurrences (gap_handling)
  where gap_handling is not null;

-- Move compact salary fields out of jsonb duplication, then clear payload bytes.
update teacher_source_records
set
  salary_subject = coalesce(salary_subject, nullif(payload->>'salary_subject', '')),
  salary_track = coalesce(salary_track, nullif(payload->>'salary_track', '')),
  salary_grade_year = coalesce(salary_grade_year, nullif(payload->>'salary_grade_year', '')),
  salary_semester = coalesce(salary_semester, nullif(payload->>'salary_semester', '')),
  salary_meetings = coalesce(
    salary_meetings,
    case
      when coalesce(payload->>'salary_meetings', '') ~ '^-?[0-9]+$'
      then (payload->>'salary_meetings')::integer
      else null
    end
  ),
  payload = null
where payload is not null;

analyze lesson_occurrences;
analyze attendance;
analyze student_lesson_assignments;
analyze teacher_source_records;

notify pgrst, 'reload schema';

select '037 attendance counts and storage ok' as status;
