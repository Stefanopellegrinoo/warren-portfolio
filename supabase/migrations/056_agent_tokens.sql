-- Migration 056: personal agent tokens (odd/tasks/agent-cli.md S1, S2).
-- WHY: AI agents read the owner's portfolio through the `warren` CLI with tokens the owner creates
--   in the app ("Agentes de IA"). The app resolves a token to its owner and serves the request with
--   a short-lived Supabase JWT for that owner, so RLS stays the only barrier between users.
-- WHAT: one row per token: owner, name, the 8 chars after `wpt_` (to tell tokens apart) and the
--   SHA-256 (hex) of the value. The value itself is never stored.
-- SAFETY: owners see and revoke only their own tokens (RLS). Tokens are created only by the app with
--   the service role, so `authenticated` gets SELECT and DELETE only (no INSERT, no UPDATE) and
--   `anon` gets nothing. Deleting a user deletes their tokens.
-- Proof: scripts/agent-tokens-rls-proof.sh (throwaway Docker postgres).
-- Rollback: drop table public.agent_tokens;

begin;

create table if not exists public.agent_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null constraint agent_tokens_name_check
    check (char_length(name) between 1 and 60 and name = btrim(name)),
  prefix text not null constraint agent_tokens_prefix_check
    check (prefix ~ '^[A-Za-z0-9_-]{8}$'),
  token_hash text not null constraint agent_tokens_token_hash_key unique
    constraint agent_tokens_token_hash_check check (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

create index if not exists agent_tokens_user_created_idx
  on public.agent_tokens (user_id, created_at desc);

alter table public.agent_tokens enable row level security;

revoke all on table public.agent_tokens from anon, authenticated;
grant select, delete on table public.agent_tokens to authenticated;

create policy "agent_tokens_owner_select"
  on public.agent_tokens
  for select to authenticated
  using (auth.uid() = user_id);

create policy "agent_tokens_owner_delete"
  on public.agent_tokens
  for delete to authenticated
  using (auth.uid() = user_id);

commit;
