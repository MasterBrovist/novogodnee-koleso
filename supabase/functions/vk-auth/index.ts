import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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
const site = () => Deno.env.get("SITE_ORIGIN") ?? "https://masterbrovist.github.io";
const redirectUri = () => Deno.env.get("VK_REDIRECT_URI")!;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const action = url.searchParams.get("action") ?? (req.method === "POST" ? "spin" : "start");
  const supabase = db();

  try {
    if (action === "start") {
      const state = b64url(random(32));
      const verifier = b64url(random(48));
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
      const { error } = await supabase.from("vk_oauth_states").insert({
        state_hash: await sha(state), code_verifier: verifier,
        expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      });
      if (error) throw error;
      const params = new URLSearchParams({
        client_id: Deno.env.get("VK_CLIENT_ID")!,
        redirect_uri: redirectUri(), response_type: "code",
        code_challenge: challenge, code_challenge_method: "s256", state,
        scope: "vkid.personal_info",
      });
      return Response.redirect("https://id.vk.ru/authorize?" + params.toString(), 302);
    }

    if (action === "callback") {
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state");
      const deviceId = url.searchParams.get("device_id");
      if (!code || !state || !deviceId) return Response.redirect(site() + "/?vk_error=missing_callback_data", 302);

      const stateHash = await sha(state);
      const { data: pending, error: stateError } = await supabase.from("vk_oauth_states")
        .select("code_verifier").eq("state_hash", stateHash).gt("expires_at", new Date().toISOString()).maybeSingle();
      if (stateError || !pending) return Response.redirect(site() + "/?vk_error=invalid_state", 302);
      await supabase.from("vk_oauth_states").delete().eq("state_hash", stateHash);

      const tokenParams = new URLSearchParams({
        grant_type: "authorization_code",
        client_id: Deno.env.get("VK_CLIENT_ID")!,
        client_secret: Deno.env.get("VK_CLIENT_SECRET")!,
        redirect_uri: redirectUri(), code_verifier: pending.code_verifier,
        state, device_id: deviceId,
      });
      const tokenResponse = await fetch("https://id.vk.ru/oauth2/auth?" + tokenParams.toString(), {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code }),
      });
      const tokens = await tokenResponse.json();
      if (!tokenResponse.ok || tokens.error || tokens.state !== state || !tokens.access_token) {
        return Response.redirect(site() + "/?vk_error=token_exchange_failed", 302);
      }

      const infoResponse = await fetch("https://id.vk.ru/oauth2/user_info?client_id=" + encodeURIComponent(Deno.env.get("VK_CLIENT_ID")!), {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ access_token: tokens.access_token }),
      });
      const info = await infoResponse.json();
      const vkId = String(info.user?.user_id ?? info.user?.id ?? tokens.user_id ?? "");
      if (!infoResponse.ok || !/^\d+$/.test(vkId)) return Response.redirect(site() + "/?vk_error=profile_lookup_failed", 302);

      const sessionToken = b64url(random(32));
      const { error: sessionError } = await supabase.from("vk_sessions").insert({
        token_hash: await sha(sessionToken), vk_user_id: vkId,
        expires_at: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString(),
      });
      if (sessionError) throw sessionError;
      return Response.redirect(site() + "/?vk_session=" + encodeURIComponent(sessionToken), 302);
    }

    if (action === "spin") {
      if (req.method !== "POST") return json({ error: "POST required" }, 405);
      const auth = req.headers.get("Authorization") ?? "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
      if (!token) return json({ error: "VK login required" }, 401);
      const tokenHash = await sha(token);
      const { data: session, error: sessionError } = await supabase.from("vk_sessions")
        .select("vk_user_id").eq("token_hash", tokenHash).gt("expires_at", new Date().toISOString()).maybeSingle();
      if (sessionError || !session) return json({ error: "Session expired; sign in again" }, 401);

      const { data, error } = await supabase.rpc("draw_prize_once", { p_vk_user_id: session.vk_user_id });
      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      return json({ alreadyPlayed: !!result.already_played, prizeIndex: result.prize_index, drawnAt: result.drawn_at });
    }
    return json({ error: "Unknown action" }, 404);
  } catch (e) {
    console.error(e);
    return json({ error: "Server error" }, 500);
  }
});
