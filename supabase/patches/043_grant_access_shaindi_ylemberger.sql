-- Grant app access (editor) for the two emails below.
-- Run on the ATTENDANCE Supabase project → SQL Editor. Safe to run again.

insert into public.app_access_emails (email, role) values
  ('shaindi.s@bybs.org.il', 'editor'),
  ('y.lemberger@bybs.org.il', 'editor')
on conflict (email) do update
set role = excluded.role;
