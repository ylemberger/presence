-- Read-only helpers that cut round-trips to the database.
-- RLS applies via SECURITY INVOKER. Does not change or delete any rows.
-- Safe to re-run.

-- Open lesson links that start after the lesson's first non-cancelled meeting.
create or replace function public.lesson_links_to_cover(p_lesson_ids uuid[])
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with earliest as (
    select o.lesson_id, min(o.occurrence_date) as earliest_date
    from lesson_occurrences o
    where o.lesson_id = any (p_lesson_ids)
      and o.status <> 'cancelled'
    group by o.lesson_id
  )
  select coalesce(jsonb_agg(jsonb_build_array(s.id, e.earliest_date)), '[]'::jsonb)
  from student_lesson_assignments s
  join earliest e on e.lesson_id = s.lesson_id
  where s.end_date is null
    and s.start_date > e.earliest_date;
$$;

revoke all on function public.lesson_links_to_cover(uuid[]) from public;
revoke all on function public.lesson_links_to_cover(uuid[]) from anon;
grant execute on function public.lesson_links_to_cover(uuid[]) to authenticated;

-- Attendance marks for many meetings in one response (jsonb is not capped at 1000 rows).
create or replace function public.attendance_rows_for_occurrences(
  p_occurrence_ids uuid[],
  p_student_ids uuid[] default null,
  p_with_reason boolean default false
)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select coalesce(
    jsonb_agg(
      case
        when p_with_reason
          then jsonb_build_array(a.student_id, a.lesson_occurrence_id, a.status, a.reason)
        else jsonb_build_array(a.student_id, a.lesson_occurrence_id, a.status)
      end
    ),
    '[]'::jsonb
  )
  from attendance a
  where a.lesson_occurrence_id = any (p_occurrence_ids)
    and (
      p_student_ids is null
      or cardinality(p_student_ids) = 0
      or a.student_id = any (p_student_ids)
    );
$$;

revoke all on function public.attendance_rows_for_occurrences(uuid[], uuid[], boolean) from public;
revoke all on function public.attendance_rows_for_occurrences(uuid[], uuid[], boolean) from anon;
grant execute on function public.attendance_rows_for_occurrences(uuid[], uuid[], boolean) to authenticated;

notify pgrst, 'reload schema';

select '048 faster attendance reads ok' as status;
