// Where I've Been: "chat-webhook" Edge Function
// The chat vendor (Stream) calls this for every new, edited or deleted message. We keep a copy in
// public.chat_messages (add-chat.sql) so the history is ours and survives a vendor switch.
// Turn OFF "Enforce JWT verification" for this function: Stream signs its calls with the API secret instead.
// Secrets: STREAM_API_KEY, STREAM_API_SECRET (same as the "chat" function).
// It also sends a notification for each new message to the other circle members' devices (add-push.sql);
// the signing keys are created by the "push" function and read from public.app_keys.
import { createClient } from "npm:@supabase/supabase-js@2";
import { StreamChat } from "npm:stream-chat@9";
import webpush from "npm:web-push@3.6.7";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("ok");
  const key = Deno.env.get("STREAM_API_KEY"), secret = Deno.env.get("STREAM_API_SECRET");
  if (!key || !secret) return new Response("not configured", { status: 500 });
  const raw = await req.text();
  const server = StreamChat.getInstance(key, secret);
  if (!server.verifyWebhook(raw, req.headers.get("x-signature") ?? "")) return new Response("bad signature", { status: 401 });

  const ev = JSON.parse(raw);
  const m = ev.message;
  const cid: string = ev.cid ?? m?.cid ?? "";
  const match = /circle-([0-9a-f-]{36})$/.exec(cid);
  if (!m?.id || !match || !["message.new", "message.updated", "message.deleted", "message.undeleted"].includes(ev.type)) {
    return new Response("ignored");
  }
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const deleted = ev.type === "message.deleted" || m.type === "deleted" || !!m.deleted_at;
  const { error } = await admin.from("chat_messages").upsert({
    provider: "stream",
    external_id: m.id,
    circle_id: match[1],
    user_id: /^[0-9a-f-]{36}$/.test(m.user?.id ?? "") ? m.user.id : null,
    text: deleted ? "" : String(m.text ?? "").slice(0, 5000),
    parent_id: m.parent_id ?? null,
    attachments: deleted ? [] : (m.attachments ?? []).map((a: Record<string, unknown>) => ({ type: a.type, url: a.image_url ?? a.asset_url ?? a.og_scrape_url ?? null, title: a.title ?? null })),
    created_at: m.created_at ?? new Date().toISOString(),
    updated_at: m.updated_at ?? null,
    deleted_at: deleted ? (m.deleted_at ?? new Date().toISOString()) : null,
  }, { onConflict: "provider,external_id" });
  if (error) { console.error(error); return new Response("db error", { status: 500 }); }

  // Notify the other members of the circle about new messages (best effort; never fails the webhook).
  if (ev.type === "message.new" && !deleted && !m.parent_id) {
    try { await notify(admin, match[1], m); } catch (e) { console.error("notify", e); }
  }
  return new Response("ok");
});

// deno-lint-ignore no-explicit-any
async function notify(admin: any, circleId: string, m: any) {
  const { data: k } = await admin.from("app_keys").select("name, value").in("name", ["vapid_public", "vapid_private"]);
  const keys = new Map((k ?? []).map((r: { name: string; value: string }) => [r.name, r.value]));
  if (!keys.get("vapid_public") || !keys.get("vapid_private")) return;   // nobody has turned notifications on yet
  webpush.setVapidDetails("mailto:help@whereihavebeen.com", keys.get("vapid_public")!, keys.get("vapid_private")!);
  const sender = m.user?.id ?? "";
  const [{ data: circle }, { data: members }] = await Promise.all([
    admin.from("circles").select("name").eq("id", circleId).maybeSingle(),
    admin.from("circle_members").select("user_id").eq("circle_id", circleId).neq("user_id", sender),
  ]);
  const ids = (members ?? []).map((r: { user_id: string }) => r.user_id);
  if (!ids.length) return;
  const { data: subs } = await admin.from("push_subscriptions").select("id, endpoint, p256dh, auth").in("user_id", ids);
  if (!subs?.length) return;
  const text = String(m.text ?? "").replace(/\s+/g, " ").trim();
  const payload = JSON.stringify({
    title: circle?.name ?? "Circle chat",
    body: `${m.user?.name ?? "Someone"}: ${text.length > 140 ? text.slice(0, 137) + "…" : text || "sent a message"}`,
    url: `/#chat=${circleId}`,
    tag: `circle-${circleId}`,
  });
  await Promise.all(subs.map(async (s: { id: string; endpoint: string; p256dh: string; auth: string }) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: "normal" });
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await admin.from("push_subscriptions").delete().eq("id", s.id);   // device turned off
    }
  }));
}
