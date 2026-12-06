#!/usr/bin/env bash
# Re-runnable RLS proof for migration 058 (ai_usage) in a THROWAWAY local postgres:15 container.
# Not run in CI. Needs docker. Never connects to Supabase: roles and auth.uid() are stubs.
# Usage: scripts/ai-usage-rls-proof.sh   (exit 0 = every assertion passed)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="pg058-proof-$$"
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

-- Seed (service role bypasses RLS): a chat for A, and one usage row per user.
SET ROLE service_role;
INSERT INTO ai_chats (id,user_id,title) VALUES ('a1a1a1a1-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000001','Chat de A');
INSERT INTO ai_chats (id,user_id,title) VALUES ('b1b1b1b1-0000-0000-0000-00000000000b','bbbbbbbb-0000-0000-0000-000000000002','Chat de B');
INSERT INTO ai_usage (id,user_id,chat_id,provider,model,kind,input_tokens,output_tokens,cost_usd,list_cost_usd,cost_estimated) VALUES
  ('a6a6a6a6-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000001','a1a1a1a1-0000-0000-0000-00000000000a','anthropic','claude-x','answer',100,50,0.000123,0.5,true),
  ('b6b6b6b6-0000-0000-0000-00000000000b','bbbbbbbb-0000-0000-0000-000000000002',NULL,'opencode-go','kimi-k3','classifier',10,2,0,0.01,false);

-- Checks (service role, so only the constraint can be what fails).
SELECT expect_fail('negative input tokens', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','answer',-1,0)$q$, 'input_tokens_check');
SELECT expect_fail('negative output tokens', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','answer',0,-1)$q$, 'output_tokens_check');
SELECT expect_fail('unknown kind', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','other',0,0)$q$, 'kind_check');
SELECT expect_fail('negative cost', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens,cost_usd) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','answer',0,0,-0.000001)$q$, 'cost_usd_check');
SELECT expect_fail('negative list cost', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens,list_cost_usd) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','answer',0,0,-1)$q$, 'list_cost_usd_check');
SELECT expect_rows('costs may be null and cost_estimated defaults to false', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','answer',1,1) RETURNING 1$q$, 1);
SELECT expect_rows('the null-cost row defaults to cost_estimated = false', $q$SELECT 1 FROM ai_usage WHERE model = 'm' AND cost_usd IS NULL AND list_cost_usd IS NULL AND NOT cost_estimated$q$, 1);
SELECT expect_rows('costs round to 6 decimals', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens,cost_usd,list_cost_usd) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','answer',1,1,0.1234567,1.0000004) RETURNING 1$q$, 1);
SELECT expect_rows('the rounded values are what is stored', $q$SELECT 1 FROM ai_usage WHERE model = 'm' AND cost_usd = 0.123457 AND list_cost_usd = 1.000000$q$, 1);
SELECT expect_rows('zero tokens are valid', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','classifier',0,0) RETURNING 1$q$, 1);
SELECT expect_fail('unknown owner', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens) VALUES ('cccccccc-0000-0000-0000-000000000003','anthropic','m','answer',0,0)$q$, 'foreign key');
DELETE FROM ai_usage WHERE model = 'm';

-- Authenticated A.
RESET ROLE; SET ROLE authenticated; SET test.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT expect_rows('A reads only own rows', 'SELECT 1 FROM ai_usage', 1);
SELECT expect_rows('A reads the cost columns of own row', $q$SELECT 1 FROM ai_usage WHERE id = 'a6a6a6a6-0000-0000-0000-00000000000a' AND cost_usd = 0.000123 AND list_cost_usd = 0.5 AND cost_estimated$q$, 1);
SELECT expect_rows('A cannot read B rows', $q$SELECT 1 FROM ai_usage WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 0);
SELECT expect_rows('A inserts own row', $q$INSERT INTO ai_usage (user_id,chat_id,provider,model,kind,input_tokens,output_tokens) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','a1a1a1a1-0000-0000-0000-00000000000a','anthropic','claude-x','classifier',5,1) RETURNING 1$q$, 1);
SELECT expect_rows('A inserts own row without a chat', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','claude-x','answer',7,3) RETURNING 1$q$, 1);
SELECT expect_rows('A now reads 3 own rows', 'SELECT 1 FROM ai_usage', 3);
SELECT expect_fail('A inserts a row for B', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens) VALUES ('bbbbbbbb-0000-0000-0000-000000000002','anthropic','m','answer',1,1)$q$, 'row-level security');
SELECT expect_fail('A inserts a row on B''s chat', $q$INSERT INTO ai_usage (user_id,chat_id,provider,model,kind,input_tokens,output_tokens) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','b1b1b1b1-0000-0000-0000-00000000000b','anthropic','m','answer',1,1)$q$, 'row-level security');
SELECT expect_fail('A inserts a row on a chat that does not exist', $q$INSERT INTO ai_usage (user_id,chat_id,provider,model,kind,input_tokens,output_tokens) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','dddddddd-0000-0000-0000-00000000000d','anthropic','m','answer',1,1)$q$, 'row-level security');
SELECT expect_fail('A updates a row (no update grant)', $q$UPDATE ai_usage SET input_tokens = 0$q$, 'permission denied');
SELECT expect_fail('A deletes a row (no delete grant)', 'DELETE FROM ai_usage', 'permission denied');
SELECT expect_fail('A negative cost through the API role', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens,cost_usd,list_cost_usd) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','answer',1,1,-1,0)$q$, 'cost_usd_check');
SELECT expect_fail('A negative list cost through the API role', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens,cost_usd,list_cost_usd) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','answer',1,1,0,-1)$q$, 'list_cost_usd_check');
SELECT expect_rows('A inserts own row with costs', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens,cost_usd,list_cost_usd,cost_estimated) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','opencode-go','kimi-k3','answer',3,3,0,0.002,false) RETURNING 1$q$, 1);
SELECT expect_fail('A negative tokens through the API role', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','answer',-5,0)$q$, 'input_tokens_check');

-- Authenticated B.
SET test.uid = 'bbbbbbbb-0000-0000-0000-000000000002';
SELECT expect_rows('B reads only own row', 'SELECT 1 FROM ai_usage', 1);
SELECT expect_rows('B cannot read A rows', $q$SELECT 1 FROM ai_usage WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 0);
SELECT expect_rows('B cannot see A''s costs', $q$SELECT 1 FROM ai_usage WHERE cost_estimated OR cost_usd = 0.000123$q$, 0);
SELECT expect_rows('B reads the cost columns of own row', $q$SELECT 1 FROM ai_usage WHERE cost_usd = 0 AND list_cost_usd = 0.01 AND NOT cost_estimated$q$, 1);
SELECT expect_fail('B updates nothing (no update grant)', $q$UPDATE ai_usage SET output_tokens = 0$q$, 'permission denied');
SELECT expect_fail('B deletes nothing (no delete grant)', 'DELETE FROM ai_usage', 'permission denied');

-- Anon.
RESET ROLE; SET ROLE anon; SET test.uid = '';
SELECT expect_fail('anon selects', 'SELECT 1 FROM ai_usage', 'permission denied');
SELECT expect_fail('anon inserts', $q$INSERT INTO ai_usage (user_id,provider,model,kind,input_tokens,output_tokens) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','answer',1,1)$q$, 'permission denied');
SELECT expect_fail('anon updates', $q$UPDATE ai_usage SET input_tokens = 0$q$, 'permission denied');
SELECT expect_fail('anon deletes', 'DELETE FROM ai_usage', 'permission denied');

-- Every refused attempt left the data as it was; a deleted chat keeps the stats.
RESET ROLE; SET ROLE service_role;
SELECT expect_rows('rows survived every refused attempt', 'SELECT 1 FROM ai_usage', 5);
DELETE FROM ai_chats WHERE id = 'a1a1a1a1-0000-0000-0000-00000000000a';
SELECT expect_rows('deleting the chat keeps its usage rows', 'SELECT 1 FROM ai_usage WHERE user_id = ''aaaaaaaa-0000-0000-0000-000000000001''', 4);
SELECT expect_rows('their chat_id is set null', 'SELECT 1 FROM ai_usage WHERE chat_id IS NOT NULL', 0);

RESET ROLE;
DELETE FROM auth.users WHERE id = 'bbbbbbbb-0000-0000-0000-000000000002';
SELECT expect_rows('deleting a user deletes its usage rows', $q$SELECT 1 FROM ai_usage WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 0);
SQL
echo "ALL ASSERTIONS PASSED"
