-- Manual extra meeting dates («הוספת תאריך ידני») must survive soft-sync.
-- Soft-sync with keepMarked deletes unmarked off-schedule rows; without this flag
-- a date added by the user disappears on the next lesson attendance load.

alter table lesson_occurrences
  add column if not exists is_manual boolean not null default false;

comment on column lesson_occurrences.is_manual is
  'True when the meeting was added via «הוספת תאריך ידני». Soft-sync must not delete or cancel these rows.';

create index if not exists idx_lesson_occurrences_manual
  on lesson_occurrences (lesson_id)
  where is_manual;
