-- Durable named-vs-catalog signal + clean polluted named lessons.
-- Does not delete students or attendance marks. Safe to re-run.

alter table lessons
  add column if not exists audience_kind text;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'lessons_audience_kind_check'
  ) then
    alter table lessons
      add constraint lessons_audience_kind_check
      check (audience_kind is null or audience_kind in ('catalog', 'psychology', 'named'));
  end if;
end $$;

comment on column lessons.audience_kind is
  'catalog | psychology | named. Named roster is manual-only; never auto-matched by grade.';

-- Polluted named lessons: no audience rows, no class/track/spec, but leftover grade_id
-- caused whole-grade automatic links while a manual named roster already exists.
update lessons l
set
  audience_kind = 'named',
  grade_id = null
where coalesce(l.for_psychology, false) = false
  and l.class_id is null
  and l.track_id is null
  and l.specialization_id is null
  and not exists (
    select 1 from lesson_audience la where la.lesson_id = l.id
  )
  and exists (
    select 1
    from student_lesson_assignments s
    where s.lesson_id = l.id
      and s.assignment_type = 'manual'
      and s.end_date is null
  )
  and exists (
    select 1
    from student_lesson_assignments s
    where s.lesson_id = l.id
      and s.assignment_type is distinct from 'manual'
      and s.end_date is null
  );

-- Close open automatic leftovers on named lessons (keeps manual + attendance marks).
update student_lesson_assignments s
set end_date = case
  when current_date < s.start_date then s.start_date
  else current_date
end
where s.end_date is null
  and s.assignment_type is distinct from 'manual'
  and exists (
    select 1
    from lessons l
    where l.id = s.lesson_id
      and l.audience_kind = 'named'
  );

-- Backfill remaining kinds.
update lessons
set audience_kind = 'psychology'
where audience_kind is null
  and coalesce(for_psychology, false) = true;

update lessons
set audience_kind = 'named'
where audience_kind is null
  and coalesce(for_psychology, false) = false
  and grade_id is null
  and class_id is null
  and track_id is null
  and specialization_id is null
  and not exists (
    select 1 from lesson_audience la where la.lesson_id = lessons.id
  );

update lessons
set audience_kind = 'catalog'
where audience_kind is null;

create index if not exists idx_lessons_audience_kind
  on lessons (academic_year_id, audience_kind);

analyze lessons;
analyze student_lesson_assignments;

notify pgrst, 'reload schema';

select '039 lesson audience_kind ok' as status;
