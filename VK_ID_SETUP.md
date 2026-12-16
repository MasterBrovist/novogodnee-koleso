# VK ID + честный розыгрыш

This repository is a static GitHub Pages frontend. The VK OAuth callback and prize draw must run in a trusted server environment; this implementation uses Supabase Edge Functions + Postgres.

## Setup checklist

1. Create a Supabase project.
2. Run `supabase/migrations/202612160001_vk_prize_draw.sql` in the Supabase SQL Editor.
3. Deploy function `supabase/functions/vk-auth/index.ts` as `vk-auth`.
4. Set Edge Function secrets (never commit these):
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `SITE_ORIGIN=https://masterbrovist.github.io`
   - `VK_CLIENT_ID` (APP_ID from the VK ID cabinet)
   - `VK_CLIENT_SECRET` (server secret from VK ID cabinet)
   - `VK_REDIRECT_URI=https://YOUR_PROJECT_REF.supabase.co/functions/v1/vk-auth?action=callback`
5. In VK ID application settings, register the exact redirect URI above for the Web platform.
6. Set `SUPABASE_URL` and the public `SUPABASE_ANON_KEY` in the frontend configuration in `index.html`. The anon key is public; the service role key is NEVER public.
7. Deploy GitHub Pages and test with separate VK accounts.

## Rules and limitations

- One VK ID user ID receives at most one result. Database uniqueness and a server-side transaction enforce this across devices and concurrent requests.
- Prize weights are 5%, 25%, 25%, 25%, 20%. The Edge Function calls a Postgres function that draws using cryptographic random bytes.
- The database stores VK ID and immutable draw result/time. Keep this table private; publish an anonymized audit export if you need public verification.
- VK account login proves control of an account, not one natural person per account. Multiple VK accounts can still bypass a one-account-per-person rule.
- The frontend never submits a desired prize index.
- This is not live until Supabase and VK secrets/settings are configured and deployment is completed.

## VK ID protocol note

The Edge Function uses VK ID's authorization-code flow with PKCE, validates the returned state, exchanges the one-time code server-side, and obtains the stable VK user ID from VK ID user info. Confirm current endpoint/parameter requirements in the VK ID cabinet/docs before production.
