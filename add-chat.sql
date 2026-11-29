-- Where I've Been: circle chat archive
-- Paste into Supabase → SQL Editor → New query, then click Run. Safe to run more than once.
-- Run add-circles.sql first. Safe for the live site: it only ADDS a table.
--
-- Chat itself runs on a chat service (Stream today), reached through the "chat" Edge Function.
-- The "chat-webhook" Edge Function copies every message here, so:
--   - the history is ours: switching chat vendors keeps it
--   - the app can use conversations later (for example on place pages)
-- Only members of a circle can read its messages. Nobody writes here from the website.

create table if not exists public.chat_messages (
  provider     text        not null default 'stream',
  external_id  text        not null,                 -- the message id at the chat vendor
  circle_id    uuid        not null references public.circles (id) on delete cascade,
  user_id      uuid        references auth.users (id) on delete set null,
  text         text        not null default '',
  parent_id    text,                                  -- reply threads, if used
  attachments  jsonb       not null default '[]'::jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz,
  deleted_at   timestamptz,
  primary key (provider, external_id)
);
create index if not exists chat_messages_circle_idx on public.chat_messages (circle_id, created_at);

-- "Am I in this circle?" (circle_members is only reachable through functions)
create or replace function public.is_circle_member(circle uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.circle_members where circle_id = circle and user_id = auth.uid());
$$;
revoke all on function public.is_circle_member(uuid) from public, anon;
grant execute on function public.is_circle_member(uuid) to authenticated;

alter table public.chat_messages enable row level security;
drop policy if exists "Circle members read chat" on public.chat_messages;
create policy "Circle members read chat" on public.chat_messages for select to authenticated
  using (deleted_at is null and public.is_circle_member(circle_id));
-- No insert/update/delete policies: only the chat-webhook function (service role) writes here.
