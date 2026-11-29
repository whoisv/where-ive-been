// Where I've Been: "push" Edge Function (chat notifications)
//   action "key":  returns the public key the browser needs to turn notifications on. The first call creates
//                  the signing keys and keeps them in public.app_keys (server-only), so there's nothing to set up.
//   action "test": sends a test notification to every device of the signed-in person.
// No secrets of its own. Leave JWT verification on.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
export async function vapid(admin: any) {
  const { data } = await admin.from("app_keys").select("name, value").in("name", ["vapid_public", "vapid_private"]);
  const m = new Map((data ?? []).map((r: { name: string; value: string }) => [r.name, r.value]));
  if (m.get("vapid_public") && m.get("vapid_private")) return { publicKey: m.get("vapid_public")!, privateKey: m.get("vapid_private")! };
  const k = webpush.generateVAPIDKeys();
  await admin.from("app_keys").upsert([{ name: "vapid_public", value: k.publicKey }, { name: "vapid_private", value: k.privateKey }], { onConflict: "name", ignoreDuplicates: true });
  const again = await admin.from("app_keys").select("name, value").in("name", ["vapid_public", "vapid_private"]);
  const m2 = new Map((again.data ?? []).map((r: { name: string; value: string }) => [r.name, r.value]));
  return { publicKey: m2.get("vapid_public")!, privateKey: m2.get("vapid_private")! };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const asUser = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } }, auth: { persistSession: false } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json({ error: "Not signed in" }, 401);
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false, autoRefreshToken: false } });
    const keys = await vapid(admin);
    const { action } = await req.json().catch(() => ({}));
    if (action === "test") {
      webpush.setVapidDetails("mailto:help@whereihavebeen.com", keys.publicKey, keys.privateKey);
      const { data: subs } = await admin.from("push_subscriptions").select("id, endpoint, p256dh, auth").eq("user_id", user.id);
      let sent = 0;
      for (const s of subs ?? []) {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
            JSON.stringify({ title: "Where I've Been", body: "Notifications are on for this device.", url: "/", tag: "test" }), { TTL: 600 });
          sent++;
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) await admin.from("push_subscriptions").delete().eq("id", s.id);
        }
      }
      return json({ ok: true, sent });
    }
    return json({ publicKey: keys.publicKey });
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
