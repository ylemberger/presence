-- Return shaindi.s@bybs.org.il to viewer (list-only), as before patch 043.
-- Does not remove login — only editor write access.
-- Run on the ATTENDANCE Supabase project → SQL Editor. Safe to run again.

update public.app_access_emails
set role = 'viewer'
where email = 'shaindi.s@bybs.org.il';

-- If the row was missing, restore viewer access (same as patch 028).
insert into public.app_access_emails (email, role) values
  ('shaindi.s@bybs.org.il', 'viewer')
on conflict (email) do update
set role = 'viewer';
