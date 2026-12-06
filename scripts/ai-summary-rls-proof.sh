#!/usr/bin/env bash
# Re-runnable RLS proof for migration 060 (ai_daily_summaries) in a THROWAWAY local postgres:15 container.
# Not run in CI. Needs docker. Never connects to Supabase: roles and auth.uid() are stubs.
# Usage: scripts/ai-summary-rls-proof.sh   (exit 0 = every assertion passed)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="pg060-proof-$$"
OUT="$(mktemp)"
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true; rm -f "$OUT"' EXIT
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=x -v "$ROOT/supabase/migrations:/m:ro" postgres:15 >/dev/null
for _ in $(seq 1 30); do docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 2
docker exec -i "$NAME" psql -U postgres -v ON_ERROR_STOP=1 -q 2>&1 >/dev/null <<'SQL' | tee "$OUT"
-- Supabase-like stubs: table defaults grant everything to the API roles, as the hosted project does.
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid primary key);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
INSERT INTO auth.users VALUES ('aaaaaaaa-0000-0000-0000-000000000001'),('bbbbbbbb-0000-0000-0000-000000000002');
\i /m/057_ai_assistant.sql
\i /m/058_ai_usage.sql
\i /m/059_ai_usage_cost.sql
\i /m/060_ai_daily_summaries.sql

-- assertion helpers (SECURITY INVOKER: they run as whichever role is active)
CREATE FUNCTION expect_fail(label text, stmt text, needle text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE stmt; EXCEPTION WHEN OTHERS THEN
    IF needle = '' OR SQLERRM ILIKE '%' || needle || '%' THEN RAISE NOTICE 'PASS  % (%)', label, SQLERRM; RETURN; END IF;
    RAISE EXCEPTION 'FAIL  % : wrong error: %', label, SQLERRM;
  END;
  RAISE EXCEPTION 'FAIL  % : statement succeeded', label;
END $$;
CREATE FUNCTION expect_rows(label text, stmt text, want bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE got bigint;
BEGIN
  IF stmt ~* '^\s*(insert|update|delete)' THEN EXECUTE 'WITH q AS (' || stmt || ') SELECT count(*) FROM q' INTO got;
  ELSE EXECUTE 'SELECT count(*) FROM (' || stmt || ') q' INTO got; END IF;
  IF got <> want THEN RAISE EXCEPTION 'FAIL  % : got % rows, want %', label, got, want; END IF;
  RAISE NOTICE 'PASS  % (% rows)', label, got;
END $$;
GRANT EXECUTE ON FUNCTION expect_fail, expect_rows TO anon, authenticated, service_role;

-- Seed (service role bypasses RLS): one summary per user for 2026-12-06.
SET ROLE service_role;
INSERT INTO ai_daily_summaries (id,user_id,day,text,provider,model) VALUES
  ('a6a6a6a6-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000001','2026-12-06','- Resumen de A','anthropic','claude-sonnet-5-5'),
  ('b6b6b6b6-0000-0000-0000-00000000000b','bbbbbbbb-0000-0000-0000-000000000002','2026-12-06','- Resumen de B','opencode-go','kimi-k3');

-- Constraints (service role, so only the constraint can be what fails).
SELECT expect_fail('empty text', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-01','','p','m')$q$, 'text_length_check');
SELECT expect_fail('text over 4000 characters', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-01',repeat('x',4001),'p','m')$q$, 'text_length_check');
SELECT expect_rows('text of exactly 1 character', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-01','x','p','m') RETURNING 1$q$, 1);
SELECT expect_rows('text of exactly 4000 characters', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-02',repeat('x',4000),'p','m') RETURNING 1$q$, 1);
SELECT expect_fail('null text', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-03',NULL,'p','m')$q$, 'null value');
SELECT expect_fail('null day', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001',NULL,'x','p','m')$q$, 'null value');
SELECT expect_fail('one summary per user and day', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-06','otra','p','m')$q$, 'duplicate key');
SELECT expect_rows('on conflict do nothing inserts nothing and keeps the first text', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-06','otra','p','m') ON CONFLICT (user_id,day) DO NOTHING RETURNING 1$q$, 0);
SELECT expect_rows('the first text is still there', $q$SELECT 1 FROM ai_daily_summaries WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001' AND day = '2026-12-06' AND text = '- Resumen de A'$q$, 1);
SELECT expect_rows('two users may have a summary for the same day', $q$SELECT 1 FROM ai_daily_summaries WHERE day = '2026-12-06'$q$, 2);
SELECT expect_fail('unknown owner', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('cccccccc-0000-0000-0000-000000000003','2026-12-06','x','p','m')$q$, 'foreign key');
DELETE FROM ai_daily_summaries WHERE day <> '2026-12-06';

-- Authenticated A.
RESET ROLE; SET ROLE authenticated; SET test.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT expect_rows('A reads only own rows', 'SELECT 1 FROM ai_daily_summaries', 1);
SELECT expect_rows('A cannot read B rows', $q$SELECT 1 FROM ai_daily_summaries WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 0);
SELECT expect_rows('A inserts own summary for another day', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-07','- Mañana','anthropic','claude-x') RETURNING 1$q$, 1);
SELECT expect_rows('A now reads 2 own rows', 'SELECT 1 FROM ai_daily_summaries', 2);
SELECT expect_fail('A inserts a summary for B', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('bbbbbbbb-0000-0000-0000-000000000002','2026-12-08','x','p','m')$q$, 'row-level security');
SELECT expect_fail('A a second summary for the same day', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-07','otra','p','m')$q$, 'duplicate key');
SELECT expect_rows('A on conflict do nothing through the API role inserts nothing', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-07','otra','p','m') ON CONFLICT (user_id,day) DO NOTHING RETURNING 1$q$, 0);
SELECT expect_fail('A empty text through the API role', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-09','','p','m')$q$, 'text_length_check');
SELECT expect_fail('A text over 4000 through the API role', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-09',repeat('x',4001),'p','m')$q$, 'text_length_check');
SELECT expect_fail('A updates a summary (no update grant)', $q$UPDATE ai_daily_summaries SET text = 'cambiado'$q$, 'permission denied');
SELECT expect_fail('A deletes a summary (no delete grant)', 'DELETE FROM ai_daily_summaries', 'permission denied');

-- Authenticated B.
SET test.uid = 'bbbbbbbb-0000-0000-0000-000000000002';
SELECT expect_rows('B reads only own row', 'SELECT 1 FROM ai_daily_summaries', 1);
SELECT expect_rows('B cannot read A rows', $q$SELECT 1 FROM ai_daily_summaries WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 0);
SELECT expect_rows('B reads its own text', $q$SELECT 1 FROM ai_daily_summaries WHERE text = '- Resumen de B' AND provider = 'opencode-go' AND model = 'kimi-k3'$q$, 1);
SELECT expect_fail('B updates nothing (no update grant)', $q$UPDATE ai_daily_summaries SET text = 'x'$q$, 'permission denied');
SELECT expect_fail('B deletes nothing (no delete grant)', 'DELETE FROM ai_daily_summaries', 'permission denied');

-- Anon.
RESET ROLE; SET ROLE anon; SET test.uid = '';
SELECT expect_fail('anon selects', 'SELECT 1 FROM ai_daily_summaries', 'permission denied');
SELECT expect_fail('anon inserts', $q$INSERT INTO ai_daily_summaries (user_id,day,text,provider,model) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','2026-12-10','x','p','m')$q$, 'permission denied');
SELECT expect_fail('anon updates', $q$UPDATE ai_daily_summaries SET text = 'x'$q$, 'permission denied');
SELECT expect_fail('anon deletes', 'DELETE FROM ai_daily_summaries', 'permission denied');

-- Every refused attempt left the data as it was; a deleted user takes its summaries.
RESET ROLE; SET ROLE service_role;
SELECT expect_rows('rows survived every refused attempt', 'SELECT 1 FROM ai_daily_summaries', 3);
RESET ROLE;
DELETE FROM auth.users WHERE id = 'bbbbbbbb-0000-0000-0000-000000000002';
SELECT expect_rows('deleting a user deletes its summaries', $q$SELECT 1 FROM ai_daily_summaries WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 0);
SQL
echo "ALL ASSERTIONS PASSED"
