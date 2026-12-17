import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const APP_ID = "54973414";
const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("SITE_ORIGIN") ?? "https://masterbrovist.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Vary": "Origin",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, "0")).join("");
const random = (n: number) => { const b = new Uint8Array(n); crypto.getRandomValues(b); return b; };
const sha = async (s: string) => hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const db = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyLaunchParams(raw: string): Promise<string | null> {
  const secret = Deno.env.get("VK_MINI_APP_SECRET");
  if (!secret || !raw || raw.length > 8000) return null;

  const params = new URLSearchParams(raw);
  const all = [...params.entries()];
  if (all.length === 0 || new Set(all.map(([k]) => k)).size !== all.length) return null;

  const sign = params.get("sign") ?? "";
  const appId = params.get("vk_app_id") ?? "";
  const userId = params.get("vk_user_id") ?? "";
  const timestamp = Number(params.get("vk_ts"));

  if (appId !== APP_ID || !/^\d+$/.test(userId) || !sign || !Number.isInteger(timestamp)) return null;
  const now = Math.floor(Date.now() / 1000);
  if (timestamp > now + 60 || now - timestamp > 15 * 60) return null;

  const signedEntries = all
    .filter(([key]) => key.startsWith("vk_"))
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  if (!signedEntries.length) return null;
  // Match VK's TypeScript example: sorted vk_* keys and encodeURIComponent values.
  const signedString = signedEntries
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");

  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signedString)));
  const expected = b64url(digest);
  return safeEqual(expected, sign) ? userId : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? "init";
  const supabase = db();

  try {
    if (action === "init") {
      if (req.method !== "POST") return json({ error: "POST required" }, 405);
      const body = await req.json().catch(() => ({}));
      const vkId = await verifyLaunchParams(String(body.launchParams ?? ""));
      if (!vkId) return json({ error: "Откройте приложение через VK. Не удалось подтвердить запуск." }, 401);

      const sessionToken = b64url(random(32));
      const { error } = await supabase.from("vk_sessions").insert({
        token_hash: await sha(sessionToken),
        vk_user_id: vkId,
        expires_at: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
      });
      if (error) throw error;
      return json({ ok: true, session: sessionToken });
    }

    if (action === "spin") {
      if (req.method !== "POST") return json({ error: "POST required" }, 405);
      const auth = req.headers.get("Authorization") ?? "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!token) return json({ error: "Сначала откройте приложение через VK." }, 401);
      const tokenHash = await sha(token);
      const { data: session, error: sessionError } = await supabase.from("vk_sessions")
        .select("vk_user_id").eq("token_hash", tokenHash)
        .gt("expires_at", new Date().toISOString()).maybeSingle();
      if (sessionError || !session) return json({ error: "Сессия истекла. Перезапустите приложение VK." }, 401);

      const { data, error } = await supabase.rpc("draw_prize_once", { p_vk_user_id: session.vk_user_id });
      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      return json({ alreadyPlayed: !!result.already_played, prizeIndex: result.prize_index, drawnAt: result.drawn_at });
    }

    return json({ error: "Unknown action" }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: "Ошибка сервера. Попробуйте позже." }, 500);
  }
});
