-- =============================================================================
-- presence — קובץ יחיד למסד קיים (Supabase SQL Editor)
-- =============================================================================
-- מתי להריץ: פעם אחת על מסד שכבר קיים (לא פרויקט חדש).
-- לפרויקט חדש לגמרי: הריצי רק setup_database.sql (לא את הקובץ הזה).
--
-- מה כלול כאן (בטוח להרצה חוזרת — idempotent):
--   • חופשות / ביטול לימודים + kind
--   • קהל מרובה לשיעור (כולל שכבות מרובות), period_count
--   • סיבת היעדרות, gap_handling, attendance_notes
--   • סנכרון מורות משכר
--   • שדות תלמידה מורחבים (שם פרטי/משפחה, טלפונים, כתובת, ת.ל., תיכון, חץ…)
--   • מקצועות (הורה לשיעורים)
--   • לוח חופשות וטווחי פעילות משותפים לכל השנים (לא נמחקים עם שנה)
--   • שיעור 10 (שעת התחלה ומשך רצוף עד 10)
--   • טווח פעילות גמיש (בחירת תאריכים בלוח בעת יצירת שיעור)
--   • מפגשים מרובים בשבוע לאותו שיעור (lesson_weekly_slots)
--   • שעות 1–13 ביום + שיעור פעם בשבועיים (repeat_every_weeks)
--   • טבלת הרשאות app_access_emails + RLS לפי מייל JWT
--   • מפגש נוכחות לכל שעה (שיעור של 3 שעות = 3 מפגשים). לא מוחק סימונים.
--
-- חשוב ללוגיקה:
--   כיתה / מסלול / התמחות / פסיכולוגיה נשארים ב-student_assignments (לפי שנה).
--   על students נשמרים רק פרטים קבועים של הכרטסת.
-- =============================================================================

-- ---------- אופציונלי: מחיקת תלמידות בלבד (חד־פעמי) ----------
-- הסירי את ההערות משלוש השורות הבאות אם רוצים לנקות תלמידות ולהתחיל מחדש:
-- delete from attendance_change_log where attendance_id in (select id from attendance);
-- delete from attendance;
-- delete from students;  -- cascade: שיבוצים, שיוך לשיעורים, הערות תלמידה וכו'

-- ========== חופשות ==========
create table if not exists holiday_periods (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references academic_years(id) on delete cascade,
  name text not null,
  start_date date not null,
  end_date date not null,
  constraint holiday_periods_dates_check check (end_date >= start_date)
);

create index if not exists idx_holiday_periods_academic_year
  on holiday_periods (academic_year_id);
create index if not exists idx_holiday_periods_dates
  on holiday_periods (academic_year_id, start_date, end_date);

alter table holiday_periods enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'holiday_periods' and policyname = 'authenticated_select_holiday_periods'
  ) then
    create policy "authenticated_select_holiday_periods" on holiday_periods for select to authenticated using (true);
    create policy "authenticated_insert_holiday_periods" on holiday_periods for insert to authenticated with check (true);
    create policy "authenticated_update_holiday_periods" on holiday_periods for update to authenticated using (true) with check (true);
    create policy "authenticated_delete_holiday_periods" on holiday_periods for delete to authenticated using (true);
  end if;
end $$;

alter table holiday_periods add column if not exists kind text;
update holiday_periods set kind = 'vacation' where kind is null;
alter table holiday_periods drop constraint if exists holiday_periods_kind_check;
alter table holiday_periods
  alter column kind set default 'vacation',
  alter column kind set not null;
alter table holiday_periods
  add constraint holiday_periods_kind_check
  check (kind in ('vacation', 'cancelled_studies'));

-- ========== קהל מרובה לשיעור ==========
create table if not exists lesson_audience (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references lessons(id) on delete cascade,
  grade_id uuid references grades(id) on delete cascade,
  class_id uuid references classes(id) on delete cascade,
  track_id uuid references tracks(id) on delete cascade,
  specialization_id uuid references specializations(id) on delete cascade,
  created_at timestamptz default now()
);

alter table lesson_audience
  add column if not exists grade_id uuid references grades(id) on delete cascade;

alter table lesson_audience drop constraint if exists lesson_audience_one_target;
alter table lesson_audience
  add constraint lesson_audience_one_target check (
    (class_id is not null)::int
    + (track_id is not null)::int
    + (specialization_id is not null)::int
    + (grade_id is not null)::int = 1
  );

create index if not exists idx_lesson_audience_lesson on lesson_audience (lesson_id);
create unique index if not exists idx_lesson_audience_grade
  on lesson_audience (lesson_id, grade_id)
  where grade_id is not null;

alter table lesson_audience enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'lesson_audience' and policyname = 'authenticated_select_lesson_audience'
  ) then
    create policy "authenticated_select_lesson_audience" on lesson_audience for select to authenticated using (true);
    create policy "authenticated_insert_lesson_audience" on lesson_audience for insert to authenticated with check (true);
    create policy "authenticated_update_lesson_audience" on lesson_audience for update to authenticated using (true) with check (true);
    create policy "authenticated_delete_lesson_audience" on lesson_audience for delete to authenticated using (true);
  end if;
end $$;

-- ========== שעות רצופות ==========
alter table lessons add column if not exists period_count integer;
update lessons set period_count = 1 where period_count is null;
alter table lessons alter column period_count set default 1;
alter table lessons alter column period_count set not null;
alter table lessons drop constraint if exists lessons_period_count_check;
alter table lessons add constraint lessons_period_count_check check (period_count >= 1 and period_count <= 10);

-- ========== סיבת היעדרות ==========
alter table attendance drop constraint if exists attendance_reason_check;
alter table attendance add column if not exists reason text;
alter table attendance drop constraint if exists attendance_reason_check;
alter table attendance add constraint attendance_reason_check check (
  reason is null or char_length(reason) <= 200
);
comment on column attendance.reason is
  'Absence note: illness | permission | family | unexcused, or free text up to 200 characters';

-- ========== טיפול בפער נוכחות ==========
alter table lesson_occurrences add column if not exists gap_handling text;
alter table lesson_occurrences drop constraint if exists lesson_occurrences_gap_handling_check;
alter table lesson_occurrences add constraint lesson_occurrences_gap_handling_check check (
  gap_handling is null or gap_handling in ('in_treatment', 'continued')
);
create index if not exists idx_lo_gap_handling on lesson_occurrences (gap_handling);

-- ========== הערות נוכחות (שיעור / תלמידה) ==========
create table if not exists attendance_notes (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references academic_years(id) on delete cascade,
  lesson_id uuid references lessons(id) on delete cascade,
  student_id uuid references students(id) on delete cascade,
  body text not null default '',
  updated_at timestamptz default now(),
  constraint attendance_notes_one_target check (
    (lesson_id is not null and student_id is null)
    or (lesson_id is null and student_id is not null)
  )
);

create unique index if not exists idx_attendance_notes_student
  on attendance_notes (academic_year_id, student_id) where student_id is not null;
create unique index if not exists idx_attendance_notes_lesson
  on attendance_notes (academic_year_id, lesson_id) where lesson_id is not null;

-- Note on one occurrence only (patch 030). Does not delete existing notes.
alter table attendance_notes
  add column if not exists lesson_occurrence_id uuid references lesson_occurrences(id) on delete cascade;

alter table attendance_notes drop constraint if exists attendance_notes_one_target;
alter table attendance_notes drop constraint if exists attendance_notes_check;
alter table attendance_notes
  add constraint attendance_notes_one_target check (
    (student_id is not null and lesson_id is null and lesson_occurrence_id is null)
    or (lesson_id is not null and student_id is null and lesson_occurrence_id is null)
    or (lesson_occurrence_id is not null and student_id is null and lesson_id is null)
  );

create unique index if not exists idx_attendance_notes_occurrence
  on attendance_notes (lesson_occurrence_id)
  where lesson_occurrence_id is not null;

alter table attendance_notes enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'attendance_notes' and policyname = 'authenticated_select_attendance_notes'
  ) then
    create policy "authenticated_select_attendance_notes" on attendance_notes for select to authenticated using (true);
    create policy "authenticated_insert_attendance_notes" on attendance_notes for insert to authenticated with check (true);
    create policy "authenticated_update_attendance_notes" on attendance_notes for update to authenticated using (true) with check (true);
    create policy "authenticated_delete_attendance_notes" on attendance_notes for delete to authenticated using (true);
  end if;
end $$;

-- ========== סנכרון מורות משכר ==========
alter table teacher_source_records
  add column if not exists teacher_id uuid references teachers(id) on delete restrict;
alter table teacher_source_records add column if not exists salary_subject text;
alter table teacher_source_records add column if not exists salary_track text;
alter table teacher_source_records add column if not exists salary_grade_year text;
alter table teacher_source_records add column if not exists salary_semester text;
alter table teacher_source_records add column if not exists salary_meetings integer;
create index if not exists idx_teacher_source_records_teacher
  on teacher_source_records (teacher_id);

-- ========== שיבוץ: התמחות נוספת + פסיכולוגיה ==========
alter table student_assignments
  add column if not exists secondary_specialization_id uuid references specializations(id);
alter table student_assignments add column if not exists is_psychology boolean;
update student_assignments set is_psychology = false where is_psychology is null;
alter table student_assignments
  alter column is_psychology set default false,
  alter column is_psychology set not null;

-- ========== כרטסת תלמידה מורחבת ==========
alter table students add column if not exists cohort_number integer;
update students set cohort_number = 1 where cohort_number is null;
alter table students
  alter column cohort_number set default 1,
  alter column cohort_number set not null;
alter table students drop constraint if exists students_cohort_positive;
alter table students add constraint students_cohort_positive check (cohort_number >= 1);

alter table students add column if not exists personal_note text;

alter table students add column if not exists mi text;
alter table students add column if not exists first_name text;
alter table students add column if not exists last_name text;
alter table students add column if not exists birth_date date;
alter table students add column if not exists birth_date_hebrew text;
alter table students add column if not exists address text;
alter table students add column if not exists city text;
alter table students add column if not exists phone text;
alter table students add column if not exists father_phone text;
alter table students add column if not exists mother_phone text;
alter table students add column if not exists student_phone text;
alter table students add column if not exists high_school text;
alter table students add column if not exists chetz_program boolean;

update students set chetz_program = false where chetz_program is null;
alter table students
  alter column chetz_program set default false,
  alter column chetz_program set not null;

-- פיצול שם מלא קיים (חד־פעמי לשורות שעדיין בלי first/last)
update students
set
  first_name = coalesce(
    nullif(trim(first_name), ''),
    nullif(split_part(trim(full_name), ' ', 1), ''),
    trim(full_name)
  ),
  last_name = coalesce(
    nullif(trim(last_name), ''),
    nullif(trim(substring(trim(full_name) from position(' ' in trim(full_name) || ' ') + 1)), ''),
    ''
  )
where first_name is null or last_name is null;

alter table students alter column first_name set default '';
alter table students alter column last_name set default '';
update students set first_name = coalesce(first_name, '') where first_name is null;
update students set last_name = coalesce(last_name, '') where last_name is null;

create index if not exists idx_students_last_name on students (last_name);
create index if not exists idx_students_city on students (city);

comment on column students.mi is 'עמודת «מי» מהאקסל (סימון קצר חופשי)';
comment on column students.chetz_program is 'תוכנית חץ';
comment on column students.birth_date_hebrew is 'תאריך לידה עברי כטקסט חופשי';

-- ========== מקצועות (הורה לשיעורים) ==========
create table if not exists subjects (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references academic_years(id) on delete cascade,
  name text not null,
  unique (academic_year_id, name)
);

create index if not exists idx_subjects_academic_year
  on subjects (academic_year_id);

alter table subjects enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'subjects' and policyname = 'authenticated_select_subjects'
  ) then
    create policy "authenticated_select_subjects" on subjects for select to authenticated using (true);
    create policy "authenticated_insert_subjects" on subjects for insert to authenticated with check (true);
    create policy "authenticated_update_subjects" on subjects for update to authenticated using (true) with check (true);
    create policy "authenticated_delete_subjects" on subjects for delete to authenticated using (true);
  end if;
end $$;

alter table lessons
  add column if not exists subject_id uuid references subjects(id);

insert into subjects (academic_year_id, name)
select distinct academic_year_id, trim(subject)
from lessons
where subject is not null and trim(subject) <> ''
on conflict (academic_year_id, name) do nothing;

update lessons l
set subject_id = s.id
from subjects s
where l.subject_id is null
  and s.academic_year_id = l.academic_year_id
  and s.name = trim(l.subject);

alter table lessons
  alter column subject_id set not null;

create index if not exists idx_lessons_subject_id on lessons (subject_id);

alter table makeup_exams
  add column if not exists subject_id uuid references subjects(id);

update makeup_exams m
set subject_id = l.subject_id
from lessons l
where m.subject_id is null
  and l.id = m.lesson_id;

delete from makeup_exams a
using makeup_exams b
where a.subject_id is not null
  and b.subject_id is not null
  and a.student_id = b.student_id
  and a.subject_id = b.subject_id
  and a.created_at < b.created_at;

delete from makeup_exams a
using makeup_exams b
where a.subject_id is not null
  and b.subject_id is not null
  and a.student_id = b.student_id
  and a.subject_id = b.subject_id
  and a.id < b.id;

delete from makeup_exams where subject_id is null;

alter table makeup_exams drop constraint if exists makeup_exams_student_id_lesson_id_key;

create unique index if not exists makeup_exams_student_subject_uidx
  on makeup_exams (student_id, subject_id);

alter table makeup_exams
  alter column subject_id set not null;

create index if not exists idx_makeup_exams_subject on makeup_exams (subject_id);

-- ========== קיבוץ ידני לחישוב נוכחות ==========
create table if not exists attendance_pools (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references academic_years(id) on delete cascade,
  name text not null,
  unique (academic_year_id, name)
);

create index if not exists idx_attendance_pools_year
  on attendance_pools (academic_year_id);

create table if not exists attendance_pool_members (
  pool_id uuid not null references attendance_pools(id) on delete cascade,
  lesson_id uuid not null references lessons(id) on delete cascade,
  primary key (pool_id, lesson_id)
);

create unique index if not exists attendance_pool_members_lesson_uidx
  on attendance_pool_members (lesson_id);

alter table attendance_pools enable row level security;
alter table attendance_pool_members enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'attendance_pools' and policyname = 'authenticated_select_attendance_pools'
  ) then
    create policy "authenticated_select_attendance_pools" on attendance_pools for select to authenticated using (true);
    create policy "authenticated_insert_attendance_pools" on attendance_pools for insert to authenticated with check (true);
    create policy "authenticated_update_attendance_pools" on attendance_pools for update to authenticated using (true) with check (true);
    create policy "authenticated_delete_attendance_pools" on attendance_pools for delete to authenticated using (true);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'attendance_pool_members' and policyname = 'authenticated_select_attendance_pool_members'
  ) then
    create policy "authenticated_select_attendance_pool_members" on attendance_pool_members for select to authenticated using (true);
    create policy "authenticated_insert_attendance_pool_members" on attendance_pool_members for insert to authenticated with check (true);
    create policy "authenticated_update_attendance_pool_members" on attendance_pool_members for update to authenticated using (true) with check (true);
    create policy "authenticated_delete_attendance_pool_members" on attendance_pool_members for delete to authenticated using (true);
  end if;
end $$;

create table if not exists student_lesson_exclusions (
  student_id uuid not null references students(id) on delete cascade,
  lesson_id uuid not null references lessons(id) on delete cascade,
  created_at timestamptz default now(),
  primary key (student_id, lesson_id)
);

create index if not exists idx_student_lesson_exclusions_lesson
  on student_lesson_exclusions (lesson_id);

alter table student_lesson_exclusions enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'student_lesson_exclusions'
      and policyname = 'authenticated_select_student_lesson_exclusions'
  ) then
    create policy "authenticated_select_student_lesson_exclusions"
      on student_lesson_exclusions for select to authenticated using (true);
    create policy "authenticated_insert_student_lesson_exclusions"
      on student_lesson_exclusions for insert to authenticated with check (true);
    create policy "authenticated_update_student_lesson_exclusions"
      on student_lesson_exclusions for update to authenticated using (true) with check (true);
    create policy "authenticated_delete_student_lesson_exclusions"
      on student_lesson_exclusions for delete to authenticated using (true);
  end if;
end $$;

-- ========== לוח משותף: טווחי פעילות וחופשות לא נמחקים עם שנה ==========
do $$
declare
  r record;
begin
  for r in
    select rel.relname as tbl, con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    join pg_attribute att
      on att.attrelid = con.conrelid
     and att.attnum = any (con.conkey)
    where nsp.nspname = 'public'
      and rel.relname in ('activity_ranges', 'holiday_periods')
      and con.contype = 'f'
      and att.attname = 'academic_year_id'
  loop
    execute format('alter table public.%I drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

alter table activity_ranges
  alter column academic_year_id drop not null;

alter table holiday_periods
  alter column academic_year_id drop not null;

alter table activity_ranges
  add constraint activity_ranges_academic_year_id_fkey
  foreign key (academic_year_id) references academic_years(id) on delete set null;

alter table holiday_periods
  add constraint holiday_periods_academic_year_id_fkey
  foreign key (academic_year_id) references academic_years(id) on delete set null;

-- ========== שיעור 10 ==========
alter table lessons drop constraint if exists lessons_lesson_number_check;
alter table lessons add constraint lessons_lesson_number_check
  check (lesson_number between 1 and 10);

alter table lessons drop constraint if exists lessons_period_count_check;
alter table lessons add constraint lessons_period_count_check
  check (period_count between 1 and 10);

alter table lessons drop constraint if exists lessons_period_span_check;
alter table lessons add constraint lessons_period_span_check
  check (lesson_number + period_count - 1 between 1 and 10);

-- טווח פעילות גמיש (שיעור בודד, תאריכים מהלוח)
alter table activity_ranges drop constraint if exists activity_ranges_range_type_check;
alter table activity_ranges add constraint activity_ranges_range_type_check
  check (range_type in ('annual', 'semester_a', 'semester_b', 'course', 'flexible'));

-- ========== מפגשים מרובים בשבוע לאותו שיעור ==========
create table if not exists lesson_weekly_slots (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references lessons(id) on delete cascade,
  day_of_week smallint not null check (day_of_week between 0 and 6),
  lesson_number smallint not null check (lesson_number between 1 and 10),
  period_count smallint not null default 1 check (period_count between 1 and 10),
  constraint lesson_weekly_slots_period_span_check
    check (lesson_number + period_count - 1 between 1 and 10),
  unique (lesson_id, day_of_week)
);

create index if not exists idx_lesson_weekly_slots_lesson
  on lesson_weekly_slots (lesson_id);

alter table lesson_weekly_slots enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'lesson_weekly_slots'
      and policyname = 'authenticated_select_lesson_weekly_slots'
  ) then
    create policy "authenticated_select_lesson_weekly_slots"
      on lesson_weekly_slots for select to authenticated using (true);
    create policy "authenticated_insert_lesson_weekly_slots"
      on lesson_weekly_slots for insert to authenticated with check (true);
    create policy "authenticated_update_lesson_weekly_slots"
      on lesson_weekly_slots for update to authenticated using (true) with check (true);
    create policy "authenticated_delete_lesson_weekly_slots"
      on lesson_weekly_slots for delete to authenticated using (true);
  end if;
end $$;

insert into lesson_weekly_slots (lesson_id, day_of_week, lesson_number, period_count)
select l.id, l.day_of_week, l.lesson_number, coalesce(l.period_count, 1)
from lessons l
where not exists (
  select 1 from lesson_weekly_slots s where s.lesson_id = l.id
);

-- ========== שעות 1–13 + אחרי צהריים (14) + פעם בשבועיים ==========
alter table lessons drop constraint if exists lessons_lesson_number_check;
alter table lessons add constraint lessons_lesson_number_check
  check (lesson_number between 1 and 14);

alter table lessons drop constraint if exists lessons_period_count_check;
alter table lessons add constraint lessons_period_count_check
  check (period_count between 1 and 13);

alter table lessons drop constraint if exists lessons_period_span_check;
alter table lessons add constraint lessons_period_span_check
  check (
    (lesson_number between 1 and 13 and lesson_number + period_count - 1 between 1 and 13)
    or (lesson_number = 14 and period_count between 1 and 6)
  );

do $$
begin
  if to_regclass('public.lesson_weekly_slots') is not null then
    alter table lesson_weekly_slots drop constraint if exists lesson_weekly_slots_lesson_number_check;
    alter table lesson_weekly_slots drop constraint if exists lesson_weekly_slots_period_count_check;
    alter table lesson_weekly_slots drop constraint if exists lesson_weekly_slots_period_span_check;

    alter table lesson_weekly_slots
      add constraint lesson_weekly_slots_lesson_number_check
      check (lesson_number between 1 and 14);

    alter table lesson_weekly_slots
      add constraint lesson_weekly_slots_period_count_check
      check (period_count between 1 and 13);

    alter table lesson_weekly_slots
      add constraint lesson_weekly_slots_period_span_check
      check (
        (lesson_number between 1 and 13 and lesson_number + period_count - 1 between 1 and 13)
        or (lesson_number = 14 and period_count between 1 and 6)
      );
  end if;
end $$;

alter table lessons
  add column if not exists repeat_every_weeks smallint not null default 1;

alter table lessons
  drop constraint if exists lessons_repeat_every_weeks_check;

alter table lessons
  add constraint lessons_repeat_every_weeks_check
  check (repeat_every_weeks in (1, 2));

-- Presence project only (never the salary database).
-- Login + RLS from app_access_emails (JWT email only). Same as patches/028.

create table if not exists public.app_access_emails (
  email text primary key,
  role text not null check (role in ('editor', 'viewer', 'read_all')),
  created_at timestamptz not null default now()
);

alter table public.app_access_emails enable row level security;

insert into public.app_access_emails (email, role) values
  ('sara.m@bybs.org.il', 'viewer'),
  ('h.babad@bybs.org.il', 'viewer'),
  ('machshev@bybs.org.il', 'viewer'),
  ('zipora.e@bybs.org.il', 'read_all'),
  ('sby7935@gmail.com', 'read_all'),
  ('t025959714@gmail.com', 'editor'),
  ('yehudit.b@bybs.org.il', 'editor'),
  ('shaindi.s@bybs.org.il', 'viewer'),
  ('y.lemberger@bybs.org.il', 'editor')
on conflict (email) do nothing;

create or replace function public.access_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role
  from public.app_access_emails
  where email = lower(trim(coalesce(auth.jwt() ->> 'email', '')))
  limit 1;
$$;

revoke all on function public.access_role() from public;
revoke all on function public.access_role() from anon;
grant execute on function public.access_role() to authenticated;

create or replace function public.has_app_access()
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select public.access_role() is not null;
$$;

revoke all on function public.has_app_access() from public;
revoke all on function public.has_app_access() from anon;
grant execute on function public.has_app_access() to authenticated;

create or replace function public.is_attendance_viewer()
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select public.access_role() is not distinct from 'viewer';
$$;

revoke all on function public.is_attendance_viewer() from public;
revoke all on function public.is_attendance_viewer() from anon;
grant execute on function public.is_attendance_viewer() to authenticated;

-- One list-only viewer may also read the tables a student card needs. No writes.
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

create or replace function public.is_attendance_read_only()
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select public.access_role() is not distinct from 'read_all';
$$;

revoke all on function public.is_attendance_read_only() from public;
revoke all on function public.is_attendance_read_only() from anon;
grant execute on function public.is_attendance_read_only() to authenticated;

create or replace function public.cannot_write_attendance()
returns boolean
language sql
stable
security invoker
set search_path = public
as $$
  select public.access_role() is distinct from 'editor';
$$;

revoke all on function public.cannot_write_attendance() from public;
revoke all on function public.cannot_write_attendance() from anon;
grant execute on function public.cannot_write_attendance() to authenticated;

drop policy if exists "authenticated_select_app_access_emails" on public.app_access_emails;
drop policy if exists "select_own_app_access_emails" on public.app_access_emails;
drop policy if exists "select_all_app_access_emails_editors" on public.app_access_emails;
drop policy if exists "authenticated_insert_app_access_emails" on public.app_access_emails;
drop policy if exists "authenticated_update_app_access_emails" on public.app_access_emails;
drop policy if exists "authenticated_delete_app_access_emails" on public.app_access_emails;

create policy "select_own_app_access_emails"
  on public.app_access_emails
  for select
  to authenticated
  using (email = lower(trim(coalesce(auth.jwt() ->> 'email', ''))));

create policy "select_all_app_access_emails_editors"
  on public.app_access_emails
  for select
  to authenticated
  using (public.access_role() = 'editor');

create policy "authenticated_insert_app_access_emails"
  on public.app_access_emails
  for insert
  to authenticated
  with check (public.access_role() = 'editor');

create policy "authenticated_update_app_access_emails"
  on public.app_access_emails
  for update
  to authenticated
  using (public.access_role() = 'editor')
  with check (public.access_role() = 'editor');

create policy "authenticated_delete_app_access_emails"
  on public.app_access_emails
  for delete
  to authenticated
  using (public.access_role() = 'editor');

do $$
declare
  pol record;
  viewer_ok text[] := array[
    'academic_years', 'grades', 'classes', 'tracks', 'specializations',
    'students', 'student_assignments',
    'teachers', 'teacher_source_records', 'teacher_teaching_assignments',
    'lessons'
  ];
  select_using text;
begin
  for pol in
    select tablename, policyname, cmd
    from pg_policies
    where schemaname = 'public'
      and tablename <> 'app_access_emails'
      and 'authenticated' = any (roles)
      and cmd in ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
  loop
    execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);
    if pol.cmd = 'SELECT' then
      if pol.tablename = any (viewer_ok) then
        select_using := 'public.has_app_access()';
      else
        select_using := 'public.has_app_access() and (not public.is_attendance_viewer() or public.viewer_may_read_student_card())';
      end if;
      execute format(
        'create policy %I on public.%I for select to authenticated using (%s)',
        pol.policyname,
        pol.tablename,
        select_using
      );
    elsif pol.cmd = 'INSERT' then
      execute format(
        'create policy %I on public.%I for insert to authenticated with check (not public.cannot_write_attendance())',
        pol.policyname,
        pol.tablename
      );
    elsif pol.cmd = 'UPDATE' then
      execute format(
        'create policy %I on public.%I for update to authenticated using (not public.cannot_write_attendance()) with check (not public.cannot_write_attendance())',
        pol.policyname,
        pol.tablename
      );
    elsif pol.cmd = 'DELETE' then
      if pol.tablename = 'students' then
        continue;
      end if;
      execute format(
        'create policy %I on public.%I for delete to authenticated using (not public.cannot_write_attendance())',
        pol.policyname,
        pol.tablename
      );
    end if;
  end loop;
end $$;

do $$
declare
  t record;
begin
  for t in
    select tablename
    from pg_tables
    where schemaname = 'public'
  loop
    execute format('revoke all on table public.%I from anon', t.tablename);
    execute format('revoke all on table public.%I from public', t.tablename);
    if t.tablename = 'students' then
      execute format(
        'grant select, insert, update on table public.%I to authenticated',
        t.tablename
      );
    else
      execute format(
        'grant select, insert, update, delete on table public.%I to authenticated',
        t.tablename
      );
    end if;
  end loop;
  execute 'revoke all on all sequences in schema public from anon';
  execute 'revoke all on all sequences in schema public from public';
  execute 'grant usage, select on all sequences in schema public to authenticated';
  execute 'alter default privileges in schema public revoke all on tables from anon';
  execute 'alter default privileges in schema public revoke all on tables from public';
  execute 'alter default privileges in schema public grant select, insert, update, delete on tables to authenticated';
end $$;

-- ========== מפגש נוכחות לכל שעה (031) ==========
-- שעה 3 למשך 3 שעות = מפגשים בשעות 3, 4 ו־5. סימונים קיימים מועתקים לשעות החדשות. אין מחיקה.

alter table lesson_occurrences
  add column if not exists lesson_number integer;

update lesson_occurrences o
set lesson_number = coalesce(
  (
    select s.lesson_number
    from lesson_weekly_slots s
    where s.lesson_id = o.lesson_id
      and s.day_of_week = extract(dow from o.occurrence_date)::int
    order by s.lesson_number
    limit 1
  ),
  (select l.lesson_number from lessons l where l.id = o.lesson_id),
  1
)
where o.lesson_number is null;

alter table lesson_occurrences drop constraint if exists lesson_occurrences_lesson_id_occurrence_date_key;

do $$
declare
  old_unique record;
begin
  for old_unique in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'lesson_occurrences'
      and con.contype = 'u'
      and pg_get_constraintdef(con.oid) = 'UNIQUE (lesson_id, occurrence_date)'
  loop
    execute format('alter table lesson_occurrences drop constraint %I', old_unique.conname);
  end loop;
end $$;

alter table lesson_occurrences drop constraint if exists lesson_occurrences_hour_check;
alter table lesson_occurrences
  add constraint lesson_occurrences_hour_check check (lesson_number between 1 and 19);

alter table lesson_occurrences alter column lesson_number set not null;

alter table lesson_occurrences
  drop constraint if exists lesson_occurrences_lesson_id_occurrence_date_lesson_number_key;
alter table lesson_occurrences
  add constraint lesson_occurrences_lesson_id_occurrence_date_lesson_number_key
  unique (lesson_id, occurrence_date, lesson_number);

with inserted as (
  insert into lesson_occurrences (
    lesson_id, occurrence_date, status, lesson_number, gap_handling
  )
  select
    o.lesson_id,
    o.occurrence_date,
    o.status,
    o.lesson_number + g.n,
    o.gap_handling
  from lesson_occurrences o
  join lessons l on l.id = o.lesson_id
  left join lesson_weekly_slots s
    on s.lesson_id = o.lesson_id
   and s.day_of_week = extract(dow from o.occurrence_date)::int
  cross join lateral generate_series(
    1,
    coalesce(s.period_count, l.period_count, 1) - 1
  ) as g(n)
  where o.lesson_number between 1 and 13
    and o.lesson_number = coalesce(s.lesson_number, l.lesson_number)
    and coalesce(s.period_count, l.period_count, 1) > 1
    and o.lesson_number + g.n between 1 and 13
    and not exists (
      select 1
      from lesson_occurrences e
      where e.lesson_id = o.lesson_id
        and e.occurrence_date = o.occurrence_date
        and e.lesson_number = o.lesson_number + g.n
    )
  returning id, lesson_id, occurrence_date, lesson_number
)
insert into attendance (student_id, lesson_occurrence_id, status, reason)
select a.student_id, i.id, a.status, a.reason
from inserted i
join lessons l on l.id = i.lesson_id
left join lesson_weekly_slots s
  on s.lesson_id = i.lesson_id
 and s.day_of_week = extract(dow from i.occurrence_date)::int
join lesson_occurrences start_o
  on start_o.lesson_id = i.lesson_id
 and start_o.occurrence_date = i.occurrence_date
 and start_o.lesson_number = coalesce(s.lesson_number, l.lesson_number)
join attendance a on a.lesson_occurrence_id = start_o.id
where not exists (
  select 1
  from attendance x
  where x.lesson_occurrence_id = i.id
    and x.student_id = a.student_id
);

comment on column lesson_occurrences.lesson_number is
  'One attendance meeting for this hour. A lesson of 3 hours has 3 rows on the same date. Afternoon (14) is one row.';

-- ========== אין מחיקת תלמידות מהאפליקציה (032) ==========
drop policy if exists "authenticated_delete_students" on public.students;
revoke delete on table public.students from authenticated;
revoke delete on table public.students from anon;
revoke delete on table public.students from public;

create or replace function public.forbid_app_student_delete()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('authenticated', 'anon', 'authenticator') then
    raise exception 'אין מחיקה פיזית של תלמידות מהאפליקציה';
  end if;
  return old;
end;
$$;

drop trigger if exists trg_forbid_app_student_delete on public.students;
create trigger trg_forbid_app_student_delete
  before delete on public.students
  for each row
  execute function public.forbid_app_student_delete();

-- ========== אינדקסים לקריאת נוכחות (033) — בלי מחיקה ==========
create index if not exists idx_lo_lesson_date_number_active
  on lesson_occurrences (lesson_id, occurrence_date desc, lesson_number)
  where status is distinct from 'cancelled';

create index if not exists idx_sla_lesson_covering
  on student_lesson_assignments (lesson_id)
  include (student_id, start_date, end_date, assignment_type);

analyze lesson_occurrences;
analyze attendance;
analyze student_lesson_assignments;

-- ========== תאריכי ומחירי מבחני השלמה (046) ==========
create table if not exists public.makeup_exam_dates (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references public.academic_years(id) on delete cascade,
  exam_date date not null,
  created_at timestamptz not null default now(),
  unique (academic_year_id, exam_date)
);

create table if not exists public.makeup_exam_prices (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references public.academic_years(id) on delete cascade,
  amount numeric(10, 2) not null check (amount >= 0),
  created_at timestamptz not null default now(),
  unique (academic_year_id, amount)
);

alter table public.makeup_exams
  add column if not exists exam_date_id uuid references public.makeup_exam_dates(id);

alter table public.makeup_exams
  add column if not exists exam_price_id uuid references public.makeup_exam_prices(id);

alter table public.makeup_exam_dates enable row level security;
alter table public.makeup_exam_dates force row level security;
alter table public.makeup_exam_prices enable row level security;
alter table public.makeup_exam_prices force row level security;

grant select, insert, update, delete on table public.makeup_exam_dates to authenticated;
grant select, insert, update, delete on table public.makeup_exam_prices to authenticated;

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

-- סיום
select 'RUN_ME.sql completed' as status;
