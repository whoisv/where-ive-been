// Where I've Been: "admin-users" Edge Function (site admins only)
// action "delete" { user_id }: removes the person's photo files and their chat account/messages,
// then calls admin_delete_user() (admin-delete-user.sql) to hand over their circles and delete the account.
// Secrets: none of its own. Uses STREAM_API_KEY / STREAM_API_SECRET if chat is set up.
import { createClient } from "npm:@supabase/supabase-js@2";
import { StreamChat } from "npm:stream-chat@9";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false } });
    const { data: isAdmin } = await asUser.rpc("is_admin");
    if (isAdmin !== true) return json({ error: "Admins only" }, 403);

    const { action, user_id } = await req.json();
    if (action !== "delete" || !/^[0-9a-f-]{36}$/.test(user_id ?? "")) return json({ error: "Send { action: 'delete', user_id }" }, 400);
    const { data: { user: me } } = await asUser.auth.getUser();
    if (me?.id === user_id) return json({ error: "To delete your own account, use Profile → Delete my account" }, 400);

    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
    // 1. Photo files (and their small copies)
    const { data: rows } = await admin.from("photos").select("path").eq("user_id", user_id);
    const paths = (rows ?? []).flatMap((r) => [r.path, r.path.replace(/\.jpg$/, "_t.jpg")]);
    for (let i = 0; i < paths.length; i += 100) await admin.storage.from("photos").remove(paths.slice(i, i + 100));
    // 2. Chat account and messages, if chat is set up
    const key = Deno.env.get("STREAM_API_KEY"), secret = Deno.env.get("STREAM_API_SECRET");
    if (key && secret) {
      try { await StreamChat.getInstance(key, secret).deleteUser(user_id, { mark_messages_deleted: true, hard_delete: true }); } catch (_) { /* no chat account */ }
    }
    // 3. Circles hand-over, data and the account itself (checks admin rights again in SQL)
    const { data, error } = await asUser.rpc("admin_delete_user", { target: user_id });
    if (error) return json({ error: error.message }, 400);
    return json({ ok: true, deleted: data?.deleted ?? null, photos_removed: paths.length / 2 });
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
