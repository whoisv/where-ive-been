-- Where I've Been: chat notifications on phones and computers (web push)
-- Paste into Supabase → SQL Editor → New query, then click Run. Safe to run more than once.
-- Run add-circles.sql first. Works with the "push" Edge Function and the updated "chat-webhook".
--
--   push_subscriptions   one row per device that turned notifications on (your own rows only)
--   app_keys             server-only settings (the notification signing keys); the website can't read it

create table if not exists public.push_subscriptions (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint    text        not null unique,
  p256dh      text        not null,
  auth        text        not null,
  user_agent  text        not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
drop policy if exists "Read own devices"   on public.push_subscriptions;
drop policy if exists "Remove own devices" on public.push_subscriptions;
create policy "Read own devices"   on public.push_subscriptions for select to authenticated using ((select auth.uid()) = user_id);
create policy "Remove own devices" on public.push_subscriptions for delete to authenticated using ((select auth.uid()) = user_id);

-- Turn notifications on for this device (a shared device moves to whoever turned it on last)
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_user_agent text default '')
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if p_endpoint !~ '^https://' or char_length(p_endpoint) > 1000 then raise exception 'Bad endpoint'; end if;
  delete from public.push_subscriptions where endpoint = p_endpoint;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, user_agent)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(coalesce(p_user_agent, ''), 200));
end;
$$;
revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;

create table if not exists public.app_keys (
  name   text primary key,
  value  text not null,
  created_at timestamptz not null default now()
);
alter table public.app_keys enable row level security;   -- no policies: server functions only
revoke all on public.app_keys from anon, authenticated;
