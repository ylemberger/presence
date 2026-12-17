-- Repair meetings that vanished or were blocked after reassign / holiday scrub.
-- Safe to re-run. Does not delete attendance or students.
-- Requires is_manual (042_manual_occurrence.sql).

alter table lesson_occurrences
  add column if not exists is_manual boolean not null default false;

-- 1) Any meeting with marks must survive soft-sync / holiday hide.
update lesson_occurrences o
set is_manual = true
where coalesce(o.is_manual, false) = false
  and exists (
    select 1 from attendance a where a.lesson_occurrence_id = o.id
  );

-- 2) Marked meetings cancelled by holiday scrub → reopen as manual so they can be filled.
update lesson_occurrences o
set
  status = 'scheduled',
  is_manual = true,
  gap_handling = null
where o.status = 'cancelled'
  and exists (
    select 1 from attendance a where a.lesson_occurrence_id = o.id
  )
  and exists (
    select 1
    from holiday_periods h
    where o.occurrence_date between h.start_date and h.end_date
  );

-- Counts (no PII):
select
  (select count(*) from lesson_occurrences where is_manual) as manual_meetings,
  (select count(*) from lesson_occurrences o
     where o.is_manual
       and exists (select 1 from attendance a where a.lesson_occurrence_id = o.id)
  ) as manual_with_marks;
