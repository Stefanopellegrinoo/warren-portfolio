-- Migration 058: AI assistant token usage (odd/tasks/ai-experience.md S8).
-- WHY: the user wants to see how many tokens the assistant spends, per provider, model and day. The providers
--   report input and output tokens on every call; nothing kept them.
-- WHAT: ai_usage (one row per provider call: the classifier call of a message, and each answer step). The tokens are
--   what the provider reported; chat_id is set null when the chat is deleted, so the stats survive it.
-- SAFETY: RLS, owner-only. `authenticated` reads and inserts only its own rows (auth.uid() = user_id); there is no
--   update or delete grant, so a row never changes; a row may point only at a chat of its own user (or none), so
--   nobody attaches usage to another user's chat or probes chat ids; rows go with the user through the cascade. A user can insert
--   made-up rows for themselves, which only skews their own stats. `anon` gets nothing.
-- S9 (odd/tasks/ai-experience.md): the dollars of each call. cost_usd is what was charged (OpenCode Go: usually 0 inside
--   the plan) and list_cost_usd the value at the model's list price; both are null when the call has no price.
--   cost_estimated marks values computed from Anthropic's public prices instead of reported by the provider.
-- Proof: scripts/ai-usage-rls-proof.sh (throwaway Docker postgres).
-- Rollback: drop table public.ai_usage;

begin;

create table if not exists public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  chat_id uuid references public.ai_chats(id) on delete set null,
  provider text not null,
  model text not null,
  kind text not null constraint ai_usage_kind_check
    check (kind in ('answer', 'classifier')),
  input_tokens int not null constraint ai_usage_input_tokens_check
    check (input_tokens >= 0),
  output_tokens int not null constraint ai_usage_output_tokens_check
    check (output_tokens >= 0),
  cost_usd numeric(12,6) constraint ai_usage_cost_usd_check
    check (cost_usd >= 0),
  list_cost_usd numeric(12,6) constraint ai_usage_list_cost_usd_check
    check (list_cost_usd >= 0),
  cost_estimated boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists ai_usage_user_created_idx
  on public.ai_usage (user_id, created_at desc);

alter table public.ai_usage enable row level security;
revoke all on table public.ai_usage from anon, authenticated;
grant select, insert on table public.ai_usage to authenticated;

create policy "ai_usage_owner_select"
  on public.ai_usage
  for select to authenticated
  using (auth.uid() = user_id);

create policy "ai_usage_owner_insert"
  on public.ai_usage
  for insert to authenticated
  with check (
    auth.uid() = user_id
    and (
      chat_id is null
      or exists (select 1 from public.ai_chats c where c.id = chat_id and c.user_id = auth.uid())
    )
  );

commit;
