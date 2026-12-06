-- 059_ai_usage_cost.sql
-- WHY: S9 (odd/tasks/ai-experience.md): Estadísticas shows the dollars of each assistant call, not only its tokens.
-- WHAT: three columns on ai_usage (058). cost_usd is what was charged (OpenCode Go: usually 0 inside the plan) and
--   list_cost_usd the value at the model's list price; both are null when the call has no price. cost_estimated marks
--   values computed from Anthropic's public prices instead of reported by the provider.
-- SAFETY: additive only, idempotent (add column if not exists), so it applies whether or not 058 already ran; existing
--   rows get null costs and cost_estimated false. No grant or policy changes: 058's owner-only select and insert cover
--   the new columns.
-- Proof: scripts/ai-usage-rls-proof.sh (loads 057, 058 and 059 in a throwaway Docker postgres).
-- Rollback: alter table public.ai_usage drop column if exists cost_estimated, drop column if exists list_cost_usd,
--   drop column if exists cost_usd;

begin;

alter table public.ai_usage
  add column if not exists cost_usd numeric(12,6) constraint ai_usage_cost_usd_check
    check (cost_usd >= 0),
  add column if not exists list_cost_usd numeric(12,6) constraint ai_usage_list_cost_usd_check
    check (list_cost_usd >= 0),
  add column if not exists cost_estimated boolean not null default false;

commit;
