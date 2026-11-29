-- Where I've Been: let site admins delete a traveler's account from the admin console
-- Paste into Supabase → SQL Editor → New query, then click Run. Safe to run more than once.
-- Run admin.sql and add-circles.sql first. Used by the "admin-users" Edge Function, which first
-- removes the person's photo files and chat messages (those can't be deleted from SQL).
--
-- admin_delete_user(target): site admins only. Hands each circle the person was the only admin of
-- to its longest-standing member, then deletes the account and everything that belongs to it.
-- An admin can't delete themselves here (use Profile → Delete my account) or another admin.

create or replace function public.admin_delete_user(target uuid)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare c uuid; em text;
begin
  if not public.is_admin() then raise exception 'Admins only'; end if;
  if target = auth.uid() then raise exception 'To delete your own account, use Profile → Delete my account'; end if;
  if exists (select 1 from public.admins where user_id = target) then raise exception 'That person is a site admin. Remove them from the admins list first.'; end if;
  select email into em from auth.users where id = target;
  if em is null then raise exception 'No such account'; end if;

  for c in select circle_id from public.circle_members where user_id = target loop
    perform public._leave_circle(c, target);
  end loop;
  delete from public.circle_invites where email = lower(em);
  delete from public.photos       where user_id = target;
  delete from public.visits       where user_id = target;
  delete from public.state_visits where user_id = target;
  delete from public.park_visits  where user_id = target;
  delete from public.profiles     where user_id = target;
  delete from auth.users          where id      = target;
  return json_build_object('deleted', em);
end;
$$;
revoke all on function public.admin_delete_user(uuid) from public, anon;
grant execute on function public.admin_delete_user(uuid) to authenticated;
