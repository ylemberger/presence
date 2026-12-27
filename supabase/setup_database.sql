-- presence: full database schema (run once in Supabase SQL Editor)

create table academic_years (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  is_active boolean default false,
  created_at timestamptz default now()
);

create table grades (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid references academic_years(id) on delete cascade,
  name text not null
);

create table classes (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid references academic_years(id) on delete cascade,
  grade_id uuid references grades(id) on delete cascade,
  name text not null
);

create table tracks (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid references academic_years(id) on delete cascade,
  name text not null
);

create table specializations (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid references academic_years(id) on delete cascade,
  name text not null
);

create table subjects (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references academic_years(id) on delete cascade,
  name text not null,
  unique (academic_year_id, name)
);

-- טווחי פעילות ולוח חופשות הם לוח מוסדי משותף (לא לפי שנה).
-- academic_year_id נשמר לתאימות; מחיקת שנה לא מוחקת את הלוח.
create table activity_ranges (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid references academic_years(id) on delete set null,
  name text not null,
  start_date date not null,
  end_date date not null,
  range_type text check (range_type in ('annual', 'semester_a', 'semester_b', 'course', 'flexible')),
  constraint activity_ranges_dates_check check (end_date >= start_date)
);

-- ימי חופשה / ימים ללא לימודים. לא נוצרים בהם מופעי שיעור, ולכן לא נספרת נוכחות.
create table holiday_periods (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid references academic_years(id) on delete set null,
  name text not null,
  start_date date not null,
  end_date date not null,
  kind text not null default 'vacation'
    check (kind in ('vacation', 'cancelled_studies')),
  constraint holiday_periods_dates_check check (end_date >= start_date)
);

create table attendance_rules (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  max_allowed_absence_percent numeric(5,2) not null
);

create table students (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  first_name text not null default '',
  last_name text not null default '',
  mi text,
  identity_number text unique not null,
  cohort_number integer not null default 1 check (cohort_number >= 1),
  birth_date date,
  birth_date_hebrew text,
  address text,
  city text,
  phone text,
  father_phone text,
  mother_phone text,
  student_phone text,
  high_school text,
  chetz_program boolean not null default false,
  personal_note text,
  is_active boolean default true,
  created_at timestamptz default now()
);

create table student_assignments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid references students(id) on delete cascade,
  academic_year_id uuid references academic_years(id) on delete cascade,
  grade_id uuid references grades(id) on delete cascade,
  class_id uuid references classes(id) on delete cascade,
  track_id uuid references tracks(id) on delete cascade,
  specialization_id uuid references specializations(id),
  start_date date not null,
  end_date date,
  created_at timestamptz default now(),
  constraint student_assignments_dates_check check (end_date is null or end_date >= start_date)
);

create table teachers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  identity_number text unique not null,
  phone text,
  email text,
  is_local boolean default false,
  created_at timestamptz default now()
);

create table teacher_source_records (
  id uuid primary key default gen_random_uuid(),
  external_id text unique not null,
  teacher_identity_number text not null,
  full_name text not null,
  subject text not null,
  source_year text not null,
  teacher_id uuid references teachers(id) on delete restrict,
  salary_subject text,
  salary_track text,
  salary_grade_year text,
  salary_semester text,
  salary_meetings integer,
  payload jsonb,
  synced_at timestamptz default now()
);

create table teacher_teaching_assignments (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid references teachers(id) on delete cascade,
  academic_year_id uuid references academic_years(id) on delete cascade,
  subject text not null,
  class_id uuid references classes(id) on delete cascade,
  specialization_id uuid references specializations(id),
  source_record_id uuid references teacher_source_records(id) on delete set null
);

create table lessons (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid references academic_years(id) on delete cascade,
  teacher_teaching_assignment_id uuid references teacher_teaching_assignments(id) on delete cascade,
  subject_id uuid not null references subjects(id),
  subject text not null,
  grade_id uuid references grades(id) on delete cascade,
  class_id uuid references classes(id),
  track_id uuid references tracks(id),
  specialization_id uuid references specializations(id),
  billing_type text check (billing_type in ('mandatory', 'specialization')) not null,
  day_of_week smallint not null check (day_of_week between 0 and 6),
  lesson_number smallint not null,
  period_count smallint not null default 1,
  constraint lessons_lesson_number_check check (lesson_number between 1 and 14),
  constraint lessons_period_count_check check (period_count between 1 and 13),
  constraint lessons_period_span_check check (
    (lesson_number between 1 and 13 and lesson_number + period_count - 1 between 1 and 13)
    or (lesson_number = 14 and period_count between 1 and 6)
  ),
  repeat_every_weeks smallint not null default 1 check (repeat_every_weeks in (1, 2)),
  activity_range_id uuid references activity_ranges(id) on delete cascade,
  attendance_rule_id uuid references attendance_rules(id) on delete set null,
  created_at timestamptz default now()
);

create table lesson_weekly_slots (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references lessons(id) on delete cascade,
  day_of_week smallint not null check (day_of_week between 0 and 6),
  lesson_number smallint not null,
  period_count smallint not null default 1,
  constraint lesson_weekly_slots_lesson_number_check check (lesson_number between 1 and 14),
  constraint lesson_weekly_slots_period_count_check check (period_count between 1 and 13),
  constraint lesson_weekly_slots_period_span_check check (
    (lesson_number between 1 and 13 and lesson_number + period_count - 1 between 1 and 13)
    or (lesson_number = 14 and period_count between 1 and 6)
  ),
  unique (lesson_id, day_of_week)
);

create table lesson_audience (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references lessons(id) on delete cascade,
  grade_id uuid references grades(id) on delete cascade,
  class_id uuid references classes(id) on delete cascade,
  track_id uuid references tracks(id) on delete cascade,
  specialization_id uuid references specializations(id) on delete cascade,
  constraint lesson_audience_one_target check (
    (class_id is not null)::int
    + (track_id is not null)::int
    + (specialization_id is not null)::int
    + (grade_id is not null)::int = 1
  )
);

create table lesson_occurrences (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid references lessons(id) on delete cascade,
  occurrence_date date not null,
  lesson_number integer not null,
  status text check (status in ('scheduled', 'completed', 'cancelled')) default 'scheduled',
  notes text,
  is_manual boolean not null default false,
  constraint lesson_occurrences_hour_check check (lesson_number between 1 and 19),
  unique (lesson_id, occurrence_date, lesson_number)
);

comment on column lesson_occurrences.is_manual is
  'True when the meeting was added via «הוספת תאריך ידני». Soft-sync must not delete or cancel these rows.';

comment on column lesson_occurrences.lesson_number is
  'One attendance meeting for this hour. A lesson of 3 hours has 3 rows on the same date (start, start+1, start+2). Afternoon (14) is always one row.';

create table student_lesson_assignments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid references students(id) on delete cascade,
  lesson_id uuid references lessons(id) on delete cascade,
  assignment_type text check (assignment_type in ('automatic', 'manual')) default 'automatic',
  start_date date not null,
  end_date date,
  constraint student_lesson_assignments_dates_check check (end_date is null or end_date >= start_date)
);

create table attendance (
  id uuid primary key default gen_random_uuid(),
  student_id uuid references students(id) on delete cascade,
  lesson_occurrence_id uuid references lesson_occurrences(id) on delete cascade,
  status text check (status in ('present', 'absent', 'late')) not null,
  reason text check (
    reason is null or char_length(reason) <= 200
  ),
  unique(student_id, lesson_occurrence_id)
);

create table attendance_change_log (
  id uuid primary key default gen_random_uuid(),
  attendance_id uuid references attendance(id) on delete cascade,
  changed_by uuid,
  old_status text,
  new_status text,
  changed_at timestamptz default now()
);

create index idx_grades_academic_year on grades(academic_year_id);
create index idx_classes_academic_year on classes(academic_year_id);
create index idx_classes_grade on classes(grade_id);
create index idx_tracks_academic_year on tracks(academic_year_id);
create index idx_specializations_academic_year on specializations(academic_year_id);
create index idx_activity_ranges_academic_year on activity_ranges(academic_year_id);
create index idx_holiday_periods_academic_year on holiday_periods(academic_year_id);
create index idx_holiday_periods_dates on holiday_periods(academic_year_id, start_date, end_date);
create index idx_student_assignments_student on student_assignments(student_id);
create index idx_student_assignments_year on student_assignments(academic_year_id);
create index idx_student_assignments_dates on student_assignments(start_date, end_date);
create index idx_teacher_teaching_assignments_teacher on teacher_teaching_assignments(teacher_id);
create index idx_teacher_teaching_assignments_year on teacher_teaching_assignments(academic_year_id);
create index idx_lessons_academic_year on lessons(academic_year_id);
create index idx_lesson_audience_lesson on lesson_audience(lesson_id);
create index idx_lesson_weekly_slots_lesson on lesson_weekly_slots(lesson_id);
create unique index idx_lesson_audience_grade
  on lesson_audience (lesson_id, grade_id)
  where grade_id is not null;
create index idx_lesson_occurrences_date on lesson_occurrences(occurrence_date);
create index idx_lesson_occurrences_lesson on lesson_occurrences(lesson_id);
create index idx_student_lesson_assignments_student on student_lesson_assignments(student_id);
create index idx_student_lesson_assignments_lesson on student_lesson_assignments(lesson_id);
create index idx_attendance_student on attendance(student_id);
-- occurrence lookups use idx_attendance_occurrence_student below (no separate single-column index).

create unique index idx_academic_years_single_active
  on academic_years (is_active)
  where is_active = true;

create or replace function check_student_assignment_overlap()
returns trigger as $$
begin
  if exists (
    select 1 from student_assignments sa
    where sa.student_id = new.student_id
      and sa.id is distinct from new.id
      and sa.start_date <= coalesce(new.end_date, '9999-12-31'::date)
      and coalesce(sa.end_date, '9999-12-31'::date) >= new.start_date
  ) then
    raise exception '׳—׳₪׳™׳₪׳× ׳©׳™׳‘׳•׳¦׳™׳: ׳׳×׳׳׳™׳“׳” ׳›׳‘׳¨ ׳§׳™׳™׳ ׳©׳™׳‘׳•׳¥ ׳‘׳˜׳•׳•׳— ׳×׳׳¨׳™׳›׳™׳ ׳–׳”';
  end if;
  return new;
end;
$$ language plpgsql;

create trigger trg_student_assignment_overlap
  before insert or update on student_assignments
  for each row execute function check_student_assignment_overlap();

create or replace function log_attendance_change()
returns trigger as $$
begin
  if tg_op = 'INSERT' then
    insert into attendance_change_log (attendance_id, changed_by, old_status, new_status)
    values (new.id, auth.uid(), null, new.status);
  elsif tg_op = 'UPDATE' and old.status is distinct from new.status then
    insert into attendance_change_log (attendance_id, changed_by, old_status, new_status)
    values (new.id, auth.uid(), old.status, new.status);
  end if;
  return new;
end;
$$ language plpgsql security definer;

create trigger trg_attendance_change_log
  after insert or update on attendance
  for each row execute function log_attendance_change();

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

create or replace function maintain_presence_stats()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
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
grant execute on function maintain_presence_stats() to service_role;

alter table academic_years enable row level security;
alter table grades enable row level security;
alter table classes enable row level security;
alter table tracks enable row level security;
alter table specializations enable row level security;
alter table subjects enable row level security;
alter table activity_ranges enable row level security;
alter table holiday_periods enable row level security;
alter table attendance_rules enable row level security;
alter table students enable row level security;
alter table student_assignments enable row level security;
alter table teachers enable row level security;
alter table teacher_source_records enable row level security;
alter table teacher_teaching_assignments enable row level security;
alter table lessons enable row level security;
alter table lesson_weekly_slots enable row level security;
alter table lesson_audience enable row level security;
alter table lesson_occurrences enable row level security;
alter table student_lesson_assignments enable row level security;
alter table attendance enable row level security;
alter table attendance_change_log enable row level security;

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

-- List-only viewers: student/teacher lists (and lessons for a teacher card).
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
  tbl text;
  select_using text;
begin
  foreach tbl in array array[
    'academic_years', 'grades', 'classes', 'tracks', 'specializations', 'subjects',
    'activity_ranges', 'holiday_periods', 'attendance_rules', 'students', 'student_assignments',
    'teachers', 'teacher_source_records', 'teacher_teaching_assignments',
    'lessons', 'lesson_weekly_slots', 'lesson_audience', 'lesson_occurrences', 'student_lesson_assignments',
    'attendance', 'attendance_change_log'
  ]
  loop
    if tbl in (
      'academic_years', 'grades', 'classes', 'tracks', 'specializations',
      'students', 'student_assignments',
      'teachers', 'teacher_source_records', 'teacher_teaching_assignments',
      'lessons'
    ) then
      select_using := 'public.has_app_access()';
    else
      select_using := 'public.has_app_access() and (not public.is_attendance_viewer() or public.viewer_may_read_student_card())';
    end if;
    execute format('create policy "authenticated_select_%s" on %I for select to authenticated using (%s)', tbl, tbl, select_using);
    execute format('create policy "authenticated_insert_%s" on %I for insert to authenticated with check (not public.cannot_write_attendance())', tbl, tbl);
    execute format('create policy "authenticated_update_%s" on %I for update to authenticated using (not public.cannot_write_attendance()) with check (not public.cannot_write_attendance())', tbl, tbl);
    -- students: no DELETE for the app. Permanent entity.
    if tbl <> 'students' then
      execute format('create policy "authenticated_delete_%s" on %I for delete to authenticated using (not public.cannot_write_attendance())', tbl, tbl);
    end if;
  end loop;
end $$;


create extension if not exists btree_gist;
create extension if not exists pg_trgm;

create index if not exists idx_students_active_name
  on students (full_name)
  where is_active = true;

create index if not exists idx_students_full_name
  on students (full_name);

create index if not exists idx_students_full_name_trgm
  on students using gin (full_name gin_trgm_ops);

create index if not exists idx_teachers_full_name
  on teachers (full_name);

create index if not exists idx_teachers_full_name_trgm
  on teachers using gin (full_name gin_trgm_ops);

create index if not exists idx_teachers_email
  on teachers (email)
  where email is not null;

create index if not exists idx_teacher_source_records_year
  on teacher_source_records (source_year);

create index if not exists idx_teacher_source_records_identity
  on teacher_source_records (teacher_identity_number);

create index if not exists idx_teacher_source_records_teacher
  on teacher_source_records (teacher_id);

create index if not exists idx_student_assignments_current_class
  on student_assignments (academic_year_id, class_id, student_id)
  where end_date is null;

create index if not exists idx_student_assignments_current_year
  on student_assignments (academic_year_id, student_id)
  where end_date is null;

create index if not exists idx_student_assignments_student_year
  on student_assignments (student_id, academic_year_id, start_date desc);

create index if not exists idx_student_assignments_grade
  on student_assignments (grade_id);

create index if not exists idx_student_assignments_class
  on student_assignments (class_id);

create index if not exists idx_student_assignments_track
  on student_assignments (track_id);

create index if not exists idx_student_assignments_specialization
  on student_assignments (specialization_id)
  where specialization_id is not null;

create index if not exists idx_student_assignments_overlap
  on student_assignments
  using gist (
    student_id,
    daterange(start_date, end_date, '[]')
  );

create index if not exists idx_lessons_year_day
  on lessons (academic_year_id, day_of_week, lesson_number);

create index if not exists idx_lessons_class
  on lessons (class_id)
  where class_id is not null;

create index if not exists idx_lessons_grade
  on lessons (grade_id);

create index if not exists idx_lessons_track
  on lessons (track_id)
  where track_id is not null;

create index if not exists idx_lessons_specialization
  on lessons (specialization_id)
  where specialization_id is not null;

create index if not exists idx_lessons_activity_range
  on lessons (activity_range_id);

create index if not exists idx_lessons_attendance_rule
  on lessons (attendance_rule_id)
  where attendance_rule_id is not null;

create index if not exists idx_lessons_subject_id
  on lessons (subject_id);

create index if not exists idx_subjects_academic_year
  on subjects (academic_year_id);

create index if not exists idx_lessons_teacher_assignment
  on lessons (teacher_teaching_assignment_id);

create index if not exists idx_lesson_occurrences_week
  on lesson_occurrences (occurrence_date, lesson_id)
  include (status)
  where status in ('scheduled', 'completed');

create index if not exists idx_lesson_occurrences_status_date
  on lesson_occurrences (status, occurrence_date);

create index if not exists idx_attendance_occurrence_student
  on attendance (lesson_occurrence_id, student_id)
  include (status);

create index if not exists idx_sla_student_lesson_dates
  on student_lesson_assignments (student_id, lesson_id, start_date, end_date);

create index if not exists idx_sla_lesson_dates
  on student_lesson_assignments (lesson_id, start_date, end_date);

create index if not exists idx_lesson_occurrences_date_status
  on lesson_occurrences (occurrence_date, status);

create index if not exists idx_sla_overlap
  on student_lesson_assignments
  using gist (
    student_id,
    lesson_id,
    daterange(start_date, end_date, '[]')
  );

create index if not exists idx_teacher_assignments_year_teacher
  on teacher_teaching_assignments (academic_year_id, teacher_id);

create index if not exists idx_teacher_assignments_class
  on teacher_teaching_assignments (class_id);

create index if not exists idx_teacher_assignments_specialization
  on teacher_teaching_assignments (specialization_id)
  where specialization_id is not null;

create index if not exists idx_teacher_assignments_source
  on teacher_teaching_assignments (source_record_id)
  where source_record_id is not null;

create index if not exists idx_teacher_assignments_lookup
  on teacher_teaching_assignments (teacher_id, academic_year_id, subject);

create index if not exists idx_activity_ranges_dates
  on activity_ranges (academic_year_id, start_date, end_date);

create index if not exists idx_attendance_change_log_attendance
  on attendance_change_log (attendance_id, changed_at desc);

create index if not exists idx_attendance_change_log_changed_at
  on attendance_change_log (changed_at desc);

analyze academic_years;
analyze grades;
analyze classes;
analyze tracks;
analyze specializations;
analyze activity_ranges;
analyze attendance_rules;
analyze students;
analyze student_assignments;
analyze teachers;
analyze teacher_source_records;
analyze teacher_teaching_assignments;
analyze lessons;
analyze lesson_occurrences;
analyze student_lesson_assignments;
analyze attendance;
analyze attendance_change_log;


-- Business rules: required FKs, billing logic, attendance rule mandatory

-- Normalize existing lesson billing scopes before enforcing check
update lessons
set class_id = null, track_id = null
where billing_type = 'specialization'
  and specialization_id is not null;

update lessons
set specialization_id = null
where billing_type = 'mandatory';

-- Ensure every lesson has an attendance rule
update lessons
set attendance_rule_id = (
  select id from attendance_rules order by name limit 1
)
where attendance_rule_id is null
  and exists (select 1 from attendance_rules);

delete from lessons
where attendance_rule_id is null;

alter table lessons
  drop constraint if exists lessons_attendance_rule_id_fkey;

alter table lessons
  add constraint lessons_attendance_rule_id_fkey
  foreign key (attendance_rule_id) references attendance_rules(id);

alter table lessons
  alter column attendance_rule_id set not null;

alter table lessons
  drop constraint if exists lessons_billing_scope_check;

alter table lessons
  add constraint lessons_billing_scope_check check (
    (
      billing_type = 'specialization'
      and specialization_id is not null
      and class_id is null
      and track_id is null
    )
    or (
      billing_type = 'mandatory'
      and specialization_id is null
    )
  );

-- Teachers: fill blanks/short values then require contact fields
update teachers
set phone = '0500000000'
where phone is null or length(trim(phone)) < 9;

update teachers
set email = coalesce(
  nullif(trim(email), ''),
  identity_number || '@local.invalid'
)
where email is null or length(trim(email)) = 0;

update teachers
set email = identity_number || '@local.invalid'
where email is not null and email !~* '^[^@]+@[^@]+\.[^@]+$';

alter table teachers
  alter column phone set not null,
  alter column email set not null;

alter table teachers
  drop constraint if exists teachers_email_format_check;

alter table teachers
  add constraint teachers_email_format_check
  check (email ~* '^[^@]+@[^@]+\.[^@]+$');

alter table teachers
  drop constraint if exists teachers_phone_not_blank_check;

alter table teachers
  add constraint teachers_phone_not_blank_check
  check (length(trim(phone)) >= 9);

create index if not exists idx_students_identity_number on students (identity_number);
create index if not exists idx_teachers_identity_number on teachers (identity_number);
create index if not exists idx_lessons_attendance_rule on lessons (attendance_rule_id);
create index if not exists idx_lessons_billing_type on lessons (billing_type);


-- Teaching assignments: ׳—׳•׳‘׳”/׳”׳×׳׳—׳•׳× like lessons (class OR track OR specialization)

alter table teacher_teaching_assignments
  add column if not exists track_id uuid references tracks(id);

alter table teacher_teaching_assignments
  add column if not exists billing_type text;

-- Backfill existing rows as mandatory with class
update teacher_teaching_assignments
set billing_type = case
  when specialization_id is not null and class_id is null then 'specialization'
  else 'mandatory'
end
where billing_type is null;

-- Specialization rows: clear class/track
update teacher_teaching_assignments
set class_id = null, track_id = null
where billing_type = 'specialization';

-- Mandatory rows: clear specialization
update teacher_teaching_assignments
set specialization_id = null
where billing_type = 'mandatory';

-- Rows that still can't satisfy the rule: keep class if present, else delete orphan
delete from teacher_teaching_assignments
where billing_type = 'mandatory'
  and class_id is null
  and track_id is null;

delete from teacher_teaching_assignments
where billing_type = 'specialization'
  and specialization_id is null;

alter table teacher_teaching_assignments
  alter column billing_type set not null;

alter table teacher_teaching_assignments
  drop constraint if exists teacher_teaching_assignments_billing_type_check;

alter table teacher_teaching_assignments
  add constraint teacher_teaching_assignments_billing_type_check
  check (billing_type in ('mandatory', 'specialization'));

alter table teacher_teaching_assignments
  drop constraint if exists teacher_teaching_assignments_scope_check;

alter table teacher_teaching_assignments
  add constraint teacher_teaching_assignments_scope_check check (
    (
      billing_type = 'specialization'
      and specialization_id is not null
      and class_id is null
      and track_id is null
    )
    or (
      billing_type = 'mandatory'
      and specialization_id is null
      and (class_id is not null or track_id is not null)
    )
  );

create index if not exists idx_tta_track on teacher_teaching_assignments (track_id);
create index if not exists idx_tta_billing on teacher_teaching_assignments (billing_type);


-- Teaching assignments: grade scope + clarify classגˆ©track matching in app

alter table teacher_teaching_assignments
  add column if not exists grade_id uuid references grades(id);

-- Backfill grade from linked class when possible
update teacher_teaching_assignments tta
set grade_id = c.grade_id
from classes c
where tta.class_id = c.id
  and tta.grade_id is null;

create index if not exists idx_tta_grade on teacher_teaching_assignments (grade_id);


-- Hot-path indexes for attendance / auto-assign / occurrences

create index if not exists idx_sla_lesson_open
  on student_lesson_assignments (lesson_id)
  where end_date is null;

create index if not exists idx_sla_student_open
  on student_lesson_assignments (student_id)
  where end_date is null;

create index if not exists idx_student_assignments_year_open
  on student_assignments (academic_year_id)
  where end_date is null;

create index if not exists idx_lessons_year_day
  on lessons (academic_year_id, day_of_week);

create index if not exists idx_attendance_occurrence_student
  on attendance (lesson_occurrence_id, student_id);


-- Student extras, teaching types, psychology lessons, cohorts, fixed grades א/ב/ג

-- Cohort stays on the student across years
alter table students
  add column if not exists cohort_number integer;

update students set cohort_number = 1 where cohort_number is null;

alter table students
  alter column cohort_number set not null,
  alter column cohort_number set default 1;

alter table students
  drop constraint if exists students_cohort_positive;
alter table students
  add constraint students_cohort_positive check (cohort_number >= 1);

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

update students
set
  first_name = coalesce(nullif(trim(first_name), ''), nullif(split_part(trim(full_name), ' ', 1), ''), trim(full_name)),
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

alter table holiday_periods
  add column if not exists kind text;

update holiday_periods set kind = 'vacation' where kind is null;

alter table holiday_periods
  drop constraint if exists holiday_periods_kind_check;
alter table holiday_periods
  alter column kind set default 'vacation',
  alter column kind set not null,
  add constraint holiday_periods_kind_check
    check (kind in ('vacation', 'cancelled_studies'));

alter table student_assignments
  add column if not exists secondary_specialization_id uuid references specializations(id),
  add column if not exists is_psychology boolean;

update student_assignments set is_psychology = false where is_psychology is null;

alter table student_assignments
  alter column is_psychology set not null,
  alter column is_psychology set default false;

alter table teacher_teaching_assignments
  add column if not exists for_psychology boolean;

update teacher_teaching_assignments set for_psychology = false where for_psychology is null;

alter table teacher_teaching_assignments
  alter column for_psychology set not null,
  alter column for_psychology set default false;

alter table lessons
  add column if not exists for_psychology boolean;

update lessons set for_psychology = false where for_psychology is null;

alter table lessons
  alter column for_psychology set not null,
  alter column for_psychology set default false;

-- Mandatory: class/track OR psychology destination
alter table lessons drop constraint if exists lessons_billing_scope_check;
alter table lessons
  add constraint lessons_billing_scope_check check (
    (
      billing_type = 'specialization'
      and specialization_id is not null
      and class_id is null
      and track_id is null
      and for_psychology = false
    )
    or (
      billing_type = 'mandatory'
      and specialization_id is null
    )
  );

-- Same rule for teaching assignments (soft check via app; DB for consistency)
alter table teacher_teaching_assignments
  drop constraint if exists tta_billing_scope_check;
alter table teacher_teaching_assignments
  add constraint tta_billing_scope_check check (
    (
      billing_type = 'specialization'
      and specialization_id is not null
      and class_id is null
      and track_id is null
      and for_psychology = false
    )
    or (
      billing_type = 'mandatory'
      and specialization_id is null
    )
  );

create index if not exists idx_students_cohort on students (cohort_number);
create index if not exists idx_sa_secondary_spec on student_assignments (secondary_specialization_id);
create index if not exists idx_lessons_psychology on lessons (for_psychology);

alter table lessons
  add column if not exists audience_kind text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'lessons_audience_kind_check'
  ) then
    alter table lessons
      add constraint lessons_audience_kind_check
      check (audience_kind is null or audience_kind in ('catalog', 'psychology', 'named'));
  end if;
end $$;

update lessons
set audience_kind = 'psychology'
where audience_kind is null and coalesce(for_psychology, false) = true;

update lessons
set audience_kind = 'named'
where audience_kind is null
  and coalesce(for_psychology, false) = false
  and grade_id is null
  and class_id is null
  and track_id is null
  and specialization_id is null
  and not exists (select 1 from lesson_audience la where la.lesson_id = lessons.id);

update lessons
set audience_kind = 'catalog'
where audience_kind is null;

create index if not exists idx_lessons_audience_kind
  on lessons (academic_year_id, audience_kind);

-- Ensure each existing year has grades ׳ ׳‘ ׳’
insert into grades (academic_year_id, name)
select y.id, g.name
from academic_years y
cross join (values ('׳'), ('׳‘'), ('׳’')) as g(name)
where not exists (
  select 1 from grades existing
  where existing.academic_year_id = y.id and existing.name = g.name
);



-- Gap handling on occurrences + makeup exams + session notes

alter table lesson_occurrences
  add column if not exists is_manual boolean not null default false;

alter table lesson_occurrences
  add column if not exists gap_handling text;

alter table lesson_occurrences
  drop constraint if exists lesson_occurrences_gap_handling_check;

alter table lesson_occurrences
  add constraint lesson_occurrences_gap_handling_check
  check (
    gap_handling is null
    or gap_handling in ('in_treatment', 'continued')
  );

comment on column lesson_occurrences.gap_handling is
  'When past occurrence has no attendance: in_treatment/continued allow proceeding with reminder; null means unresolved.';

create table if not exists makeup_exams (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references academic_years(id) on delete cascade,
  student_id uuid not null references students(id) on delete cascade,
  lesson_id uuid not null references lessons(id) on delete cascade,
  subject_id uuid not null references subjects(id),
  required_exams smallint not null default 1 check (required_exams between 0 and 4),
  completed_exams smallint not null default 0 check (completed_exams >= 0),
  status text not null default 'open'
    check (status in ('open', 'done', 'blocked')),
  notes text,
  exam_date_id uuid,
  exam_price_id uuid,
  created_at timestamptz default now(),
  unique (student_id, subject_id)
);

alter table makeup_exams enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'makeup_exams' and policyname = 'authenticated_select_makeup_exams'
  ) then
    create policy "authenticated_select_makeup_exams" on makeup_exams for select to authenticated using (public.has_app_access() and (not public.is_attendance_viewer() or public.viewer_may_read_student_card()));
    create policy "authenticated_insert_makeup_exams" on makeup_exams for insert to authenticated with check (not public.cannot_write_attendance());
    create policy "authenticated_update_makeup_exams" on makeup_exams for update to authenticated using (not public.cannot_write_attendance()) with check (not public.cannot_write_attendance());
    create policy "authenticated_delete_makeup_exams" on makeup_exams for delete to authenticated using (not public.cannot_write_attendance());
  end if;
end $$;

-- Notes: one student, one whole lesson (legacy), one occurrence, or one day+hour slot.
create table if not exists attendance_notes (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references academic_years(id) on delete cascade,
  student_id uuid references students(id) on delete cascade,
  lesson_id uuid references lessons(id) on delete cascade,
  lesson_occurrence_id uuid references lesson_occurrences(id) on delete cascade,
  slot_date date,
  slot_lesson_number smallint,
  body text not null,
  updated_at timestamptz default now(),
  constraint attendance_notes_one_target check (
    (student_id is not null and lesson_id is null and lesson_occurrence_id is null and slot_date is null and slot_lesson_number is null)
    or (lesson_id is not null and student_id is null and lesson_occurrence_id is null and slot_date is null and slot_lesson_number is null)
    or (lesson_occurrence_id is not null and student_id is null and lesson_id is null and slot_date is null and slot_lesson_number is null)
    or (
      slot_date is not null
      and slot_lesson_number between 1 and 19
      and student_id is null
      and lesson_id is null
      and lesson_occurrence_id is null
    )
  )
);

create unique index if not exists idx_attendance_notes_student
  on attendance_notes (academic_year_id, student_id)
  where student_id is not null;

create unique index if not exists idx_attendance_notes_lesson
  on attendance_notes (academic_year_id, lesson_id)
  where lesson_id is not null;

create unique index if not exists idx_attendance_notes_occurrence
  on attendance_notes (lesson_occurrence_id)
  where lesson_occurrence_id is not null;

create unique index if not exists idx_attendance_notes_slot
  on attendance_notes (academic_year_id, slot_date, slot_lesson_number)
  where slot_date is not null and slot_lesson_number is not null;

alter table attendance_notes enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'attendance_notes' and policyname = 'authenticated_select_attendance_notes'
  ) then
    create policy "authenticated_select_attendance_notes" on attendance_notes for select to authenticated using (public.has_app_access() and (not public.is_attendance_viewer() or public.viewer_may_read_student_card()));
    create policy "authenticated_insert_attendance_notes" on attendance_notes for insert to authenticated with check (not public.cannot_write_attendance());
    create policy "authenticated_update_attendance_notes" on attendance_notes for update to authenticated using (not public.cannot_write_attendance()) with check (not public.cannot_write_attendance());
    create policy "authenticated_delete_attendance_notes" on attendance_notes for delete to authenticated using (not public.cannot_write_attendance());
  end if;
end $$;

create index if not exists idx_makeup_exams_year on makeup_exams (academic_year_id);
create index if not exists idx_makeup_exams_student on makeup_exams (student_id);
create index if not exists idx_makeup_exams_subject on makeup_exams (subject_id);

create table if not exists makeup_exam_dates (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references academic_years(id) on delete cascade,
  exam_date date not null,
  created_at timestamptz not null default now(),
  unique (academic_year_id, exam_date)
);

create table if not exists makeup_exam_prices (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references academic_years(id) on delete cascade,
  amount numeric(10, 2) not null check (amount >= 0),
  created_at timestamptz not null default now(),
  unique (academic_year_id, amount)
);

alter table makeup_exams
  add column if not exists exam_date_id uuid references makeup_exam_dates(id);
alter table makeup_exams
  add column if not exists exam_price_id uuid references makeup_exam_prices(id);

do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
    where table_schema = 'public'
      and table_name = 'makeup_exams'
      and constraint_name = 'makeup_exams_exam_date_id_fkey'
  ) then
    alter table makeup_exams
      add constraint makeup_exams_exam_date_id_fkey
      foreign key (exam_date_id) references makeup_exam_dates(id);
  end if;
  if not exists (
    select 1 from information_schema.table_constraints
    where table_schema = 'public'
      and table_name = 'makeup_exams'
      and constraint_name = 'makeup_exams_exam_price_id_fkey'
  ) then
    alter table makeup_exams
      add constraint makeup_exams_exam_price_id_fkey
      foreign key (exam_price_id) references makeup_exam_prices(id);
  end if;
end $$;

create index if not exists idx_makeup_exam_dates_year
  on makeup_exam_dates (academic_year_id, exam_date);
create index if not exists idx_makeup_exam_prices_year
  on makeup_exam_prices (academic_year_id, amount);

alter table makeup_exam_dates enable row level security;
alter table makeup_exam_dates force row level security;
alter table makeup_exam_prices enable row level security;
alter table makeup_exam_prices force row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'makeup_exam_dates' and policyname = 'authenticated_select_makeup_exam_dates'
  ) then
    create policy "authenticated_select_makeup_exam_dates" on makeup_exam_dates for select to authenticated using (public.has_app_access() and (not public.is_attendance_viewer() or public.viewer_may_read_student_card()));
    create policy "authenticated_insert_makeup_exam_dates" on makeup_exam_dates for insert to authenticated with check (not public.cannot_write_attendance());
    create policy "authenticated_update_makeup_exam_dates" on makeup_exam_dates for update to authenticated using (not public.cannot_write_attendance()) with check (not public.cannot_write_attendance());
    create policy "authenticated_delete_makeup_exam_dates" on makeup_exam_dates for delete to authenticated using (not public.cannot_write_attendance());
  end if;
  if not exists (
    select 1 from pg_policies
    where tablename = 'makeup_exam_prices' and policyname = 'authenticated_select_makeup_exam_prices'
  ) then
    create policy "authenticated_select_makeup_exam_prices" on makeup_exam_prices for select to authenticated using (public.has_app_access() and (not public.is_attendance_viewer() or public.viewer_may_read_student_card()));
    create policy "authenticated_insert_makeup_exam_prices" on makeup_exam_prices for insert to authenticated with check (not public.cannot_write_attendance());
    create policy "authenticated_update_makeup_exam_prices" on makeup_exam_prices for update to authenticated using (not public.cannot_write_attendance()) with check (not public.cannot_write_attendance());
    create policy "authenticated_delete_makeup_exam_prices" on makeup_exam_prices for delete to authenticated using (not public.cannot_write_attendance());
  end if;
end $$;

-- Reusable notes for print headers (half-year letter, custom text, etc.)
create table if not exists report_print_notes (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  body text not null,
  kind text not null default 'general'
    check (kind in ('general', 'half_a', 'half_b', 'student', 'custom')),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_report_print_notes_active
  on report_print_notes (is_active, sort_order, label);

alter table report_print_notes enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'report_print_notes' and policyname = 'authenticated_select_report_print_notes'
  ) then
    create policy "authenticated_select_report_print_notes" on report_print_notes for select to authenticated using (public.has_app_access());
    create policy "authenticated_insert_report_print_notes" on report_print_notes for insert to authenticated with check (not public.cannot_write_attendance());
    create policy "authenticated_update_report_print_notes" on report_print_notes for update to authenticated using (not public.cannot_write_attendance()) with check (not public.cannot_write_attendance());
    create policy "authenticated_delete_report_print_notes" on report_print_notes for delete to authenticated using (not public.cannot_write_attendance());
  end if;
end $$;
create index if not exists idx_lo_gap_handling
  on lesson_occurrences (gap_handling)
  where gap_handling is not null;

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

create index if not exists idx_attendance_pool_members_pool
  on attendance_pool_members (pool_id);

alter table attendance_pools enable row level security;
alter table attendance_pool_members enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'attendance_pools' and policyname = 'authenticated_select_attendance_pools'
  ) then
    create policy "authenticated_select_attendance_pools" on attendance_pools for select to authenticated using (public.has_app_access() and (not public.is_attendance_viewer() or public.viewer_may_read_student_card()));
    create policy "authenticated_insert_attendance_pools" on attendance_pools for insert to authenticated with check (not public.cannot_write_attendance());
    create policy "authenticated_update_attendance_pools" on attendance_pools for update to authenticated using (not public.cannot_write_attendance()) with check (not public.cannot_write_attendance());
    create policy "authenticated_delete_attendance_pools" on attendance_pools for delete to authenticated using (not public.cannot_write_attendance());
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where tablename = 'attendance_pool_members' and policyname = 'authenticated_select_attendance_pool_members'
  ) then
    create policy "authenticated_select_attendance_pool_members" on attendance_pool_members for select to authenticated using (public.has_app_access() and (not public.is_attendance_viewer() or public.viewer_may_read_student_card()));
    create policy "authenticated_insert_attendance_pool_members" on attendance_pool_members for insert to authenticated with check (not public.cannot_write_attendance());
    create policy "authenticated_update_attendance_pool_members" on attendance_pool_members for update to authenticated using (not public.cannot_write_attendance()) with check (not public.cannot_write_attendance());
    create policy "authenticated_delete_attendance_pool_members" on attendance_pool_members for delete to authenticated using (not public.cannot_write_attendance());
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
      on student_lesson_exclusions for select to authenticated using (public.has_app_access() and (not public.is_attendance_viewer() or public.viewer_may_read_student_card()));
    create policy "authenticated_insert_student_lesson_exclusions"
      on student_lesson_exclusions for insert to authenticated with check (not public.cannot_write_attendance());
    create policy "authenticated_update_student_lesson_exclusions"
      on student_lesson_exclusions for update to authenticated using (not public.cannot_write_attendance()) with check (not public.cannot_write_attendance());
    create policy "authenticated_delete_student_lesson_exclusions"
      on student_lesson_exclusions for delete to authenticated using (not public.cannot_write_attendance());
  end if;
end $$;

alter table student_assignments drop column if exists teaching_type_id;
alter table teachers drop column if exists teaching_type_id;
drop table if exists teaching_types cascade;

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
  execute 'drop policy if exists "authenticated_delete_students" on public.students';
  execute 'revoke delete on table public.students from authenticated';
  execute 'revoke delete on table public.students from anon';
  execute 'revoke delete on table public.students from public';
  execute 'revoke all on all sequences in schema public from anon';
  execute 'revoke all on all sequences in schema public from public';
  execute 'grant usage, select on all sequences in schema public to authenticated';
  execute 'alter default privileges in schema public revoke all on tables from anon';
  execute 'alter default privileges in schema public revoke all on tables from public';
  execute 'alter default privileges in schema public grant select, insert, update, delete on tables to authenticated';
end $$;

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

-- Hot-path read indexes for attendance (no data changes).
create index if not exists idx_lo_lesson_date_number_active
  on lesson_occurrences (lesson_id, occurrence_date desc, lesson_number)
  where status is distinct from 'cancelled';

create index if not exists idx_sla_lesson_covering
  on student_lesson_assignments (lesson_id)
  include (student_id, start_date, end_date, assignment_type);

-- Auto-enable RLS (+ FORCE + default policies) for future public tables.
-- Full backfill for an existing DB: patches/040_rls_all_tables_and_future.sql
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
end;
$$;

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
    tbl := regexp_replace(obj.object_identity, '^public\.', '');
    tbl := trim(both '"' from tbl);
    perform public.ensure_app_table_rls(tbl);
  end loop;
end;
$$;

drop event trigger if exists enable_rls_on_new_public_table;
create event trigger enable_rls_on_new_public_table
  on ddl_command_end
  when tag in ('CREATE TABLE')
  execute function public.trg_enable_rls_on_new_table();

-- FORCE RLS on core tables so even the table owner is covered.
do $$
declare
  t text;
begin
  foreach t in array array[
    'academic_years', 'grades', 'classes', 'tracks', 'specializations', 'subjects',
    'activity_ranges', 'holiday_periods', 'attendance_rules', 'students', 'student_assignments',
    'teachers', 'teacher_source_records', 'teacher_teaching_assignments',
    'lessons', 'lesson_weekly_slots', 'lesson_audience', 'lesson_occurrences',
    'student_lesson_assignments', 'attendance', 'attendance_change_log',
    'app_access_emails', 'makeup_exams', 'makeup_exam_dates', 'makeup_exam_prices',
    'attendance_notes', 'report_print_notes',
    'attendance_pools', 'attendance_pool_members', 'student_lesson_exclusions'
  ]
  loop
    if to_regclass(format('public.%I', t)) is not null then
      execute format('alter table public.%I force row level security', t);
    end if;
  end loop;
end $$;


