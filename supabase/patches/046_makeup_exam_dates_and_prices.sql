-- Catalogs for makeup exams: dates and prices, chosen per exam row.
-- Does not delete attendance, students, or existing makeup_exams rows.
-- Run on the ATTENDANCE Supabase project → SQL Editor. Safe to re-run.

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

create index if not exists idx_makeup_exam_dates_year
  on public.makeup_exam_dates (academic_year_id, exam_date);

create index if not exists idx_makeup_exam_prices_year
  on public.makeup_exam_prices (academic_year_id, amount);

create index if not exists idx_makeup_exams_exam_date
  on public.makeup_exams (exam_date_id);

create index if not exists idx_makeup_exams_exam_price
  on public.makeup_exams (exam_price_id);

comment on table public.makeup_exam_dates is
  'Makeup exam dates managed in settings; picked on each makeup exam row.';
comment on table public.makeup_exam_prices is
  'Makeup exam prices managed in settings; picked on each makeup exam row.';

do $$
begin
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'ensure_app_table_rls'
  ) then
    perform public.ensure_app_table_rls('makeup_exam_dates');
    perform public.ensure_app_table_rls('makeup_exam_prices');
  end if;
end $$;

alter table public.makeup_exam_dates enable row level security;
alter table public.makeup_exam_dates force row level security;
alter table public.makeup_exam_prices enable row level security;
alter table public.makeup_exam_prices force row level security;

grant select, insert, update, delete on table public.makeup_exam_dates to authenticated;
grant select, insert, update, delete on table public.makeup_exam_prices to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'makeup_exam_dates'
      and policyname = 'authenticated_select_makeup_exam_dates'
  ) then
    create policy "authenticated_select_makeup_exam_dates"
      on public.makeup_exam_dates for select to authenticated
      using (public.has_app_access() and not public.is_attendance_viewer());
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'makeup_exam_dates'
      and policyname = 'authenticated_insert_makeup_exam_dates'
  ) then
    create policy "authenticated_insert_makeup_exam_dates"
      on public.makeup_exam_dates for insert to authenticated
      with check (not public.cannot_write_attendance());
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'makeup_exam_dates'
      and policyname = 'authenticated_update_makeup_exam_dates'
  ) then
    create policy "authenticated_update_makeup_exam_dates"
      on public.makeup_exam_dates for update to authenticated
      using (not public.cannot_write_attendance())
      with check (not public.cannot_write_attendance());
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'makeup_exam_dates'
      and policyname = 'authenticated_delete_makeup_exam_dates'
  ) then
    create policy "authenticated_delete_makeup_exam_dates"
      on public.makeup_exam_dates for delete to authenticated
      using (not public.cannot_write_attendance());
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'makeup_exam_prices'
      and policyname = 'authenticated_select_makeup_exam_prices'
  ) then
    create policy "authenticated_select_makeup_exam_prices"
      on public.makeup_exam_prices for select to authenticated
      using (public.has_app_access() and not public.is_attendance_viewer());
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'makeup_exam_prices'
      and policyname = 'authenticated_insert_makeup_exam_prices'
  ) then
    create policy "authenticated_insert_makeup_exam_prices"
      on public.makeup_exam_prices for insert to authenticated
      with check (not public.cannot_write_attendance());
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'makeup_exam_prices'
      and policyname = 'authenticated_update_makeup_exam_prices'
  ) then
    create policy "authenticated_update_makeup_exam_prices"
      on public.makeup_exam_prices for update to authenticated
      using (not public.cannot_write_attendance())
      with check (not public.cannot_write_attendance());
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'makeup_exam_prices'
      and policyname = 'authenticated_delete_makeup_exam_prices'
  ) then
    create policy "authenticated_delete_makeup_exam_prices"
      on public.makeup_exam_prices for delete to authenticated
      using (not public.cannot_write_attendance());
  end if;
end $$;

notify pgrst, 'reload schema';

select '046 makeup exam dates and prices ok' as status;
