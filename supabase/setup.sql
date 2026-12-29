-- Tono's database setup. Run it in the Supabase dashboard: SQL Editor > New query > paste > Run.
-- Safe to run again.

-- "Delete my account": removes the signed-in person's own account, and nobody else's.
create or replace function public.delete_my_account()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from auth.users where id = (select auth.uid());
$$;

-- only people who are signed in may call it
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
