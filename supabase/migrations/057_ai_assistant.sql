-- Migration 057: AI assistant (odd/tasks/ai-assistant.md S1, S2, S6).
-- WHY: each user brings their own model provider and API key, and chats with an assistant that reads
--   their portfolio; the chats are kept so the user can reopen or delete them.
-- WHAT: ai_settings (one row per user: provider, model, API key encrypted by the app with AES-256-GCM),
--   ai_chats (one row per conversation), ai_messages (one row per user / assistant / tool message;
--   `content` is jsonb so tool calls and alert proposals with their outcome fit).
-- SAFETY: S1, the browser never gets the key. `authenticated` and `anon` get NO privilege on ai_settings: the
--   ciphertext is read and written only by session-verified API routes through the service role, with an
--   explicit user_id filter. provider is validated in the app (the registry stays extensible), the
--   database only bounds its shape. Chats and messages: a user reads, creates and deletes only their own
--   rows (RLS); chats can be renamed; messages cannot be edited; a message can only be added to a chat of
--   the same user. Deleting a user deletes their settings and chats; deleting a chat deletes its messages.
-- Proof: scripts/ai-assistant-rls-proof.sh (throwaway Docker postgres).
-- Rollback: drop table public.ai_messages; drop table public.ai_chats; drop table public.ai_settings;

begin;

create table if not exists public.ai_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  provider text not null constraint ai_settings_provider_check
    check (char_length(provider) between 1 and 40 and provider ~ '^[a-z0-9-]+$'),
  model text not null constraint ai_settings_model_check
    check (char_length(model) between 1 and 200),
  api_key_ciphertext text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.ai_settings enable row level security;
revoke all on table public.ai_settings from anon, authenticated;
-- No policy and no grant for anon / authenticated: only the service role (which bypasses RLS) reaches it.

create table if not exists public.ai_chats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null constraint ai_chats_title_check
    check (char_length(title) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_chats_user_updated_idx
  on public.ai_chats (user_id, updated_at desc);

alter table public.ai_chats enable row level security;
revoke all on table public.ai_chats from anon, authenticated;
grant select, insert, update, delete on table public.ai_chats to authenticated;

create policy "ai_chats_owner_select"
  on public.ai_chats
  for select to authenticated
  using (auth.uid() = user_id);

create policy "ai_chats_owner_insert"
  on public.ai_chats
  for insert to authenticated
  with check (auth.uid() = user_id);

create policy "ai_chats_owner_update"
  on public.ai_chats
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "ai_chats_owner_delete"
  on public.ai_chats
  for delete to authenticated
  using (auth.uid() = user_id);

create table if not exists public.ai_messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.ai_chats(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null constraint ai_messages_role_check
    check (role in ('user', 'assistant', 'tool')),
  content jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists ai_messages_chat_created_idx
  on public.ai_messages (chat_id, created_at);

alter table public.ai_messages enable row level security;
revoke all on table public.ai_messages from anon, authenticated;
grant select, insert, delete on table public.ai_messages to authenticated;

create policy "ai_messages_owner_select"
  on public.ai_messages
  for select to authenticated
  using (auth.uid() = user_id);

-- The chat must belong to the same user: user_id = auth.uid() alone would let A write into B's chat.
create policy "ai_messages_owner_insert"
  on public.ai_messages
  for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (select 1 from public.ai_chats c where c.id = chat_id and c.user_id = auth.uid())
  );

create policy "ai_messages_owner_delete"
  on public.ai_messages
  for delete to authenticated
  using (auth.uid() = user_id);

commit;
