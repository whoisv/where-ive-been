// Where I've Been: "chat" Edge Function (chat vendor: Stream, free Build plan)
// The website never talks to the chat vendor with a secret. It calls this function, which:
//   action "connect" (default): checks who is signed in, makes sure each of their circles has a chat room
//     whose members and moderators match the circle (admins = moderators), and returns a short-lived
//     chat token plus the list of rooms. Membership always follows Circles, never the other way round.
//   action "forget": deletes the person's chat account and messages at the vendor (used before account deletion).
// To switch vendors: replace the Stream parts below and add a matching adapter in index.html (CHAT_ADAPTERS).
//
// Secrets (Supabase → Edge Functions → Secrets): STREAM_API_KEY, STREAM_API_SECRET.
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
import { createClient } from "npm:@supabase/supabase-js@2";
import { StreamChat } from "npm:stream-chat@9";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const roomId = (circleId: string) => `circle-${circleId}`;
let webhookChecked = false;   // once per function instance

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const key = Deno.env.get("STREAM_API_KEY"), secret = Deno.env.get("STREAM_API_SECRET");
    if (!key || !secret) return json({ error: "Chat isn't set up: add the STREAM_API_KEY and STREAM_API_SECRET secrets." }, 500);

    // Who is calling?
    const asUser = createClient(url, anon, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: "Not signed in" }, 401);
    const body = await req.json().catch(() => ({}));
    const server = StreamChat.getInstance(key, secret);

    if (body.action === "forget") {
      try { await server.deleteUser(user.id, { mark_messages_deleted: true, hard_delete: true }); } catch (_) { /* no chat account */ }
      return json({ ok: true });
    }

    // Archive every message in our own database (chat-webhook), so history survives a vendor switch.
    if (!webhookChecked) {
      webhookChecked = true;
      try { await server.updateAppSettings({ webhook_url: `${url}/functions/v1/chat-webhook` }); } catch (e) { console.error("webhook setup", e); }
    }

    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: mine } = await admin.from("circle_members").select("circle_id").eq("user_id", user.id);
    const circleIds = (mine ?? []).map((m) => m.circle_id);
    const rooms: { circle_id: string; room_id: string; name: string }[] = [];
    let myName = "Traveler";
    const { data: meProf } = await admin.from("profiles").select("screen_name").eq("user_id", user.id).maybeSingle();
    if (meProf?.screen_name?.trim()) myName = meProf.screen_name.trim();

    if (circleIds.length) {
      const [{ data: circles }, { data: members }] = await Promise.all([
        admin.from("circles").select("id, name").in("id", circleIds),
        admin.from("circle_members").select("circle_id, user_id, role").in("circle_id", circleIds),
      ]);
      const people = [...new Set((members ?? []).map((m) => m.user_id))];
      const { data: profs } = await admin.from("profiles").select("user_id, screen_name").in("user_id", people);
      const nameOf = new Map((profs ?? []).map((p) => [p.user_id, (p.screen_name ?? "").trim() || "Traveler"]));
      // Chat accounts carry the screen name only: never email.
      await server.upsertUsers(people.map((id) => ({ id, name: nameOf.get(id) ?? "Traveler" })));

      for (const c of circles ?? []) {
        const want = (members ?? []).filter((m) => m.circle_id === c.id);
        const wantIds = want.map((m) => m.user_id);
        const admins = new Set(want.filter((m) => m.role === "admin").map((m) => m.user_id));
        const ch = server.channel("messaging", roomId(c.id), { name: c.name, created_by_id: user.id } as Record<string, unknown>);
        const state = await ch.create();
        const have = (state.members ?? []) as { user_id?: string; channel_role?: string; is_moderator?: boolean }[];
        const haveIds = have.map((m) => m.user_id!).filter(Boolean);
        const add = wantIds.filter((id) => !haveIds.includes(id));
        const remove = haveIds.filter((id) => !wantIds.includes(id));
        if (add.length) await ch.addMembers(add);
        if (remove.length) await ch.removeMembers(remove);
        const isMod = (m: { channel_role?: string; is_moderator?: boolean }) => m.channel_role === "channel_moderator" || !!m.is_moderator;
        const promote = [...admins].filter((id) => !have.some((m) => m.user_id === id && isMod(m)));
        const demote = have.filter((m) => isMod(m) && m.user_id && !admins.has(m.user_id) && wantIds.includes(m.user_id)).map((m) => m.user_id!);
        if (promote.length) await ch.addModerators(promote);
        if (demote.length) await ch.demoteModerators(demote);
        if ((state.channel as { name?: string } | undefined)?.name !== c.name) await ch.updatePartial({ set: { name: c.name } });
        rooms.push({ circle_id: c.id, room_id: roomId(c.id), name: c.name });
      }
    } else {
      await server.upsertUsers([{ id: user.id, name: myName }]);
    }

    // Leave rooms of circles you're no longer in (left, removed, or the circle was deleted).
    try {
      const keep = new Set(rooms.map((r) => r.room_id));
      const old = await server.queryChannels({ type: "messaging", members: { $in: [user.id] } } as Record<string, unknown>, {}, { limit: 30, state: false, watch: false });
      for (const ch of old) if (ch.id?.startsWith("circle-") && !keep.has(ch.id)) await ch.removeMembers([user.id]);
    } catch (e) { console.error("cleanup", e); }

    return json({
      provider: "stream",
      apiKey: key,                                   // public key: safe for the browser
      token: server.createToken(user.id, Math.floor(Date.now() / 1000) + 24 * 3600),
      user: { id: user.id, name: myName },
      rooms,
    });
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
