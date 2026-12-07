-- Migration 060: AI daily portfolio summary (odd/tasks/ai-experience.md S4, T7).
-- WHY: Resumen shows a short summary of the day (what moved, what weighed most, which alerts are close). It is generated
--   by the user's own provider once a day, on its own, so it is kept until the next day instead of spending quota on every visit.
-- WHAT: ai_daily_summaries, one row per user and Argentina day: the text, and the provider and model that wrote it.
-- SAFETY: RLS, owner-only. `authenticated` reads and inserts only its own rows (auth.uid() = user_id); there is no update
--   or delete grant, so a day's summary never changes and the first one stored wins (unique (user_id, day), inserted with
--   on conflict do nothing); rows go with the user through the cascade. A user can insert a made-up summary for
--   themselves, which only they see. `anon` gets nothing.
-- Proof: scripts/ai-summary-rls-proof.sh (throwaway Docker postgres).
-- Rollback: drop table public.ai_daily_summaries;

begin;

create table if not exists public.ai_daily_summaries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  text text not null constraint ai_daily_summaries_text_length_check
    check (char_length(text) between 1 and 4000),
  provider text not null,
  model text not null,
  created_at timestamptz not null default now(),
  unique (user_id, day)
);

alter table public.ai_daily_summaries enable row level security;
revoke all on table public.ai_daily_summaries from anon, authenticated;
grant select, insert on table public.ai_daily_summaries to authenticated;

create policy "ai_daily_summaries_owner_select"
  on public.ai_daily_summaries
  for select to authenticated
  using (auth.uid() = user_id);

create policy "ai_daily_summaries_owner_insert"
  on public.ai_daily_summaries
  for insert to authenticated
  with check (auth.uid() = user_id);

commit;
