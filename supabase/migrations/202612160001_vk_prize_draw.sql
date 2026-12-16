-- Run once in Supabase SQL Editor. Do not expose service-role credentials in the website.
create extension if not exists pgcrypto;

create table if not exists public.vk_oauth_states (
  state_hash text primary key,
  code_verifier text not null,
  expires_at timestamptz not null
);
create index if not exists vk_oauth_states_expiry_idx on public.vk_oauth_states(expires_at);

create table if not exists public.vk_sessions (
  token_hash text primary key,
  vk_user_id text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists vk_sessions_expiry_idx on public.vk_sessions(expires_at);

create table if not exists public.prize_draws (
  id bigint generated always as identity primary key,
  vk_user_id text not null unique,
  prize_index smallint not null check (prize_index between 0 and 4),
  drawn_at timestamptz not null default now()
);

alter table public.vk_oauth_states enable row level security;
alter table public.vk_sessions enable row level security;
alter table public.prize_draws enable row level security;
-- No client policies: only the Edge Function's service role accesses these tables.

create or replace function public.draw_prize_once(p_vk_user_id text)
returns table(already_played boolean, prize_index smallint, drawn_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_roll bigint;
  v_bytes bytea;
  v_prize smallint;
  v_existing public.prize_draws%rowtype;
  v_inserted integer;
begin
  -- One atomic insert per VK ID; the unique constraint resolves simultaneous requests.
  if exists (select 1 from public.prize_draws d where d.vk_user_id = p_vk_user_id) then
    select * into v_existing from public.prize_draws d where d.vk_user_id = p_vk_user_id;
    return query select true, v_existing.prize_index, v_existing.drawn_at;
    return;
  end if;

  -- Uniform cryptographic draw in [0, 9999] via rejection sampling.
  loop
    v_bytes := gen_random_bytes(4);
    v_roll := (get_byte(v_bytes, 0)::bigint << 24)
            + (get_byte(v_bytes, 1)::bigint << 16)
            + (get_byte(v_bytes, 2)::bigint << 8)
            + get_byte(v_bytes, 3)::bigint;
    exit when v_roll < 4294960000;
  end loop;
  v_roll := mod(v_roll, 10000);
  v_prize := case
    when v_roll < 500 then 0
    when v_roll < 3000 then 1
    when v_roll < 5500 then 2
    when v_roll < 8000 then 3
    else 4
  end;

  insert into public.prize_draws(vk_user_id, prize_index)
  values (p_vk_user_id, v_prize)
  on conflict (vk_user_id) do nothing;
  get diagnostics v_inserted = row_count;

  select * into v_existing from public.prize_draws d where d.vk_user_id = p_vk_user_id;
  return query select (v_inserted = 0), v_existing.prize_index, v_existing.drawn_at;
end;
$$;

revoke all on function public.draw_prize_once(text) from public, anon, authenticated;
grant execute on function public.draw_prize_once(text) to service_role;
revoke all on public.vk_oauth_states, public.vk_sessions, public.prize_draws from anon, authenticated;
