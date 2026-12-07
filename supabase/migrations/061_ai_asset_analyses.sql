-- Migration 061: AI analysis of an asset on request (odd/tasks/ai-experience.md S11, T9b).
-- WHY: the asset page has an "Analizar con IA" button that reads the company's balance sheet (strengths, risks, what to
--   watch in the next report). It only runs when the user asks, with their own provider and quota, so the result is kept
--   until the next balance comes out instead of spending quota again.
-- WHAT: ai_asset_analyses, one row per user, ticker and as_of (the date of the latest statement period the analysis was
--   based on): the text, and the provider and model that wrote it. A newer as_of is a new balance and a new row.
-- SAFETY: RLS, owner-only. `authenticated` reads and inserts only its own rows (auth.uid() = user_id); there is no update
--   or delete grant, so an analysis never changes and the first one stored wins (unique (user_id, ticker, as_of), inserted
--   with on conflict do nothing); rows go with the user through the cascade. A user can insert a made-up analysis for
--   themselves, which only they see. `anon` gets nothing.
-- Proof: scripts/ai-asset-analysis-rls-proof.sh (throwaway Docker postgres).
-- Rollback: drop table public.ai_asset_analyses;

begin;

create table if not exists public.ai_asset_analyses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  ticker text not null constraint ai_asset_analyses_ticker_length_check
    check (char_length(ticker) between 1 and 40),
  as_of date not null,
  text text not null constraint ai_asset_analyses_text_length_check
    check (char_length(text) between 1 and 4000),
  provider text not null constraint ai_asset_analyses_provider_length_check
    check (char_length(provider) between 1 and 100),
  model text not null constraint ai_asset_analyses_model_length_check
    check (char_length(model) between 1 and 100),
  created_at timestamptz not null default now(),
  unique (user_id, ticker, as_of)
);

alter table public.ai_asset_analyses enable row level security;
revoke all on table public.ai_asset_analyses from anon, authenticated;
grant select, insert on table public.ai_asset_analyses to authenticated;

create policy "ai_asset_analyses_owner_select"
  on public.ai_asset_analyses
  for select to authenticated
  using (auth.uid() = user_id);

create policy "ai_asset_analyses_owner_insert"
  on public.ai_asset_analyses
  for insert to authenticated
  with check (auth.uid() = user_id);

commit;
