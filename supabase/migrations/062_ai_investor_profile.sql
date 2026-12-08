-- Migration 062: the investor profile of the AI assistant (odd/tasks/ai-experience.md S18, S19, T10b).
-- WHY: the assistant adapts its answers to the person: their objective, horizon and tolerance for risk, how much
--   recommendation they want, and short notes about them that they confirmed. The user types it in Asistente IA > Perfil.
--   ai_settings is deleted with the API key, so the profile lives in its own table.
-- WHAT: ai_investor_profile, one row per user: five optional choices, a free text (<= 500 characters), the recommendation
--   level (datos | opinion | perfil, default opinion) and `notes`, a jsonb array of at most 20 { id, text (1..200), created_at }.
-- SAFETY: RLS, owner-only. `authenticated` reads, inserts, updates and deletes only its own row (auth.uid() = user_id,
--   also on the new row of an update, so a row cannot be handed to someone else); rows go with the user through the
--   cascade. `anon` gets nothing. The text reaches the model as data (src/lib/ai/profile.ts sanitises it on write and on read).
-- Proof: scripts/ai-profile-rls-proof.sh (throwaway Docker postgres).
-- Rollback: drop table public.ai_investor_profile; drop function public.ai_investor_notes_valid(jsonb);

begin;

-- A check constraint cannot hold a subquery, so the per-note rules live in a pure function.
create or replace function public.ai_investor_notes_valid(n jsonb) returns boolean
language sql immutable as $$
  select case
    when n is null or jsonb_typeof(n) <> 'array' then false
    when jsonb_array_length(n) > 20 then false
    else not exists (
      select 1 from jsonb_array_elements(n) e
      where jsonb_typeof(e) <> 'object'
        or jsonb_typeof(e -> 'id') is distinct from 'string'
        or jsonb_typeof(e -> 'created_at') is distinct from 'string'
        or jsonb_typeof(e -> 'text') is distinct from 'string'
        or char_length(e ->> 'text') not between 1 and 200
    )
  end
$$;

create table if not exists public.ai_investor_profile (
  user_id uuid primary key references auth.users(id) on delete cascade,
  objective text constraint ai_investor_profile_objective_check check (objective in ('crecer', 'renta', 'cobertura', 'ahorro')),
  horizon text constraint ai_investor_profile_horizon_check check (horizon in ('<1', '1-3', '3-5', '5+')),
  risk text constraint ai_investor_profile_risk_check check (risk in ('baja', 'media', 'alta')),
  experience text constraint ai_investor_profile_experience_check check (experience in ('principiante', 'intermedia', 'avanzada')),
  currency text constraint ai_investor_profile_currency_check check (currency in ('ARS', 'USD')),
  free_text text not null default '' constraint ai_investor_profile_free_text_length_check check (char_length(free_text) <= 500),
  recommendation_level text not null default 'opinion' constraint ai_investor_profile_recommendation_level_check
    check (recommendation_level in ('datos', 'opinion', 'perfil')),
  notes jsonb not null default '[]'::jsonb constraint ai_investor_profile_notes_check check (public.ai_investor_notes_valid(notes)),
  updated_at timestamptz not null default now()
);

alter table public.ai_investor_profile enable row level security;
revoke all on table public.ai_investor_profile from anon, authenticated;
grant select, insert, update, delete on table public.ai_investor_profile to authenticated;

create policy "ai_investor_profile_owner_select"
  on public.ai_investor_profile
  for select to authenticated
  using (auth.uid() = user_id);

create policy "ai_investor_profile_owner_insert"
  on public.ai_investor_profile
  for insert to authenticated
  with check (auth.uid() = user_id);

create policy "ai_investor_profile_owner_update"
  on public.ai_investor_profile
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "ai_investor_profile_owner_delete"
  on public.ai_investor_profile
  for delete to authenticated
  using (auth.uid() = user_id);

commit;
