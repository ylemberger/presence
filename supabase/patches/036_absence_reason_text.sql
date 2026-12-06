-- Absence note may be one of the four codes or free text.
-- Does not delete attendance rows. Safe to re-run.

alter table attendance drop constraint if exists attendance_reason_check;
alter table attendance add constraint attendance_reason_check check (
  reason is null or char_length(reason) <= 200
);

comment on column attendance.reason is
  'Absence note: illness | permission | family | unexcused, or free text up to 200 characters';
