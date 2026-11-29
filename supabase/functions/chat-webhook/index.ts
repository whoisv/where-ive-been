// Where I've Been: "chat-webhook" Edge Function
// The chat vendor (Stream) calls this for every new, edited or deleted message. We keep a copy in
// public.chat_messages (add-chat.sql) so the history is ours and survives a vendor switch.
// Turn OFF "Enforce JWT verification" for this function: Stream signs its calls with the API secret instead.
// Secrets: STREAM_API_KEY, STREAM_API_SECRET (same as the "chat" function).
import { createClient } from "npm:@supabase/supabase-js@2";
import { StreamChat } from "npm:stream-chat@9";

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
  return new Response("ok");
});
