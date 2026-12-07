#!/usr/bin/env bash
# Re-runnable RLS proof for migration 062 (ai_investor_profile) in a THROWAWAY local postgres:15 container.
# Not run in CI. Needs docker. Never connects to Supabase: roles and auth.uid() are stubs.
# Usage: scripts/ai-profile-rls-proof.sh   (exit 0 = every assertion passed)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="pg062-proof-$$"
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
INSERT INTO auth.users VALUES ('aaaaaaaa-0000-0000-0000-000000000001'),('bbbbbbbb-0000-0000-0000-000000000002'),('cccccccc-0000-0000-0000-000000000003');
\i /m/057_ai_assistant.sql
\i /m/058_ai_usage.sql
\i /m/059_ai_usage_cost.sql
\i /m/060_ai_daily_summaries.sql
\i /m/061_ai_asset_analyses.sql
\i /m/062_ai_investor_profile.sql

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

-- Seed (service role bypasses RLS): a profile for A and one for B.
SET ROLE service_role;
INSERT INTO ai_investor_profile (user_id, objective, horizon, risk, experience, currency, free_text, recommendation_level, notes) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'renta', '5+', 'baja', 'principiante', 'USD', 'Perfil de A', 'perfil', '[{"id":"n1","text":"Necesito cobrar una renta","created_at":"2026-12-07T10:00:00Z"}]'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'crecer', '1-3', 'alta', 'avanzada', 'ARS', 'Perfil de B', 'datos', '[]');

-- Defaults: only the user is required.
SELECT expect_rows('a bare row has no choices, an empty text, the opinion level and no notes', $q$INSERT INTO ai_investor_profile (user_id) VALUES ('cccccccc-0000-0000-0000-000000000003') RETURNING 1$q$, 1);
SELECT expect_rows('the defaults are what the design says', $q$SELECT 1 FROM ai_investor_profile WHERE user_id = 'cccccccc-0000-0000-0000-000000000003' AND objective IS NULL AND horizon IS NULL AND risk IS NULL AND experience IS NULL AND currency IS NULL AND free_text = '' AND recommendation_level = 'opinion' AND notes = '[]'::jsonb AND updated_at IS NOT NULL$q$, 1);
DELETE FROM ai_investor_profile WHERE user_id = 'cccccccc-0000-0000-0000-000000000003';

-- Constraints (service role, so only the constraint can be what fails): one user, one row.
SELECT expect_fail('one profile per user', $q$INSERT INTO ai_investor_profile (user_id) VALUES ('aaaaaaaa-0000-0000-0000-000000000001')$q$, 'duplicate key');
SELECT expect_fail('unknown owner', $q$INSERT INTO ai_investor_profile (user_id) VALUES ('dddddddd-0000-0000-0000-000000000004')$q$, 'foreign key');
SELECT expect_fail('null owner', $q$INSERT INTO ai_investor_profile (user_id) VALUES (NULL)$q$, 'null value');
-- Enums: each rejects a value outside its list and takes every value of it.
SELECT expect_fail('objective outside the list', $q$UPDATE ai_investor_profile SET objective = 'especular' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'objective_check');
SELECT expect_fail('horizon outside the list', $q$UPDATE ai_investor_profile SET horizon = '10+' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'horizon_check');
SELECT expect_fail('risk outside the list', $q$UPDATE ai_investor_profile SET risk = 'extrema' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'risk_check');
SELECT expect_fail('experience outside the list', $q$UPDATE ai_investor_profile SET experience = 'experta' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'experience_check');
SELECT expect_fail('currency outside the list', $q$UPDATE ai_investor_profile SET currency = 'EUR' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'currency_check');
SELECT expect_fail('recommendation level outside the list', $q$UPDATE ai_investor_profile SET recommendation_level = 'todo' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'recommendation_level_check');
SELECT expect_fail('recommendation level cannot be null', $q$UPDATE ai_investor_profile SET recommendation_level = NULL WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'null value');
DO $$
DECLARE c record; v text;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('objective', ARRAY['crecer','renta','cobertura','ahorro']), ('horizon', ARRAY['<1','1-3','3-5','5+']), ('risk', ARRAY['baja','media','alta']),
    ('experience', ARRAY['principiante','intermedia','avanzada']), ('currency', ARRAY['ARS','USD']), ('recommendation_level', ARRAY['datos','opinion','perfil'])
  ) t(col, vals) LOOP
    FOREACH v IN ARRAY c.vals LOOP
      EXECUTE format('UPDATE ai_investor_profile SET %I = %L WHERE user_id = %L', c.col, v, 'bbbbbbbb-0000-0000-0000-000000000002');
      RAISE NOTICE 'PASS  % accepts %', c.col, v;
    END LOOP;
  END LOOP;
END $$;
SELECT expect_rows('an enum may go back to null', $q$UPDATE ai_investor_profile SET objective = NULL, horizon = NULL, risk = NULL, experience = NULL, currency = NULL WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002' RETURNING 1$q$, 1);
-- Free text.
SELECT expect_fail('free text over 500 characters', $q$UPDATE ai_investor_profile SET free_text = repeat('x',501) WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'free_text_length_check');
SELECT expect_rows('free text of exactly 500 characters', $q$UPDATE ai_investor_profile SET free_text = repeat('x',500) WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002' RETURNING 1$q$, 1);
SELECT expect_rows('the 500 limit counts characters, not bytes', $q$UPDATE ai_investor_profile SET free_text = repeat('ñ',500) WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002' RETURNING 1$q$, 1);
SELECT expect_fail('free text cannot be null', $q$UPDATE ai_investor_profile SET free_text = NULL WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'null value');
-- Notes: an array of at most 20 objects { id, text 1..200, created_at }.
SELECT expect_fail('notes that are not an array', $q$UPDATE ai_investor_profile SET notes = '{"id":"n","text":"x","created_at":"t"}' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'notes_check');
SELECT expect_fail('notes that are a string', $q$UPDATE ai_investor_profile SET notes = '"hola"' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'notes_check');
SELECT expect_fail('notes cannot be null', $q$UPDATE ai_investor_profile SET notes = NULL WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'null value');
SELECT expect_fail('a note that is not an object', $q$UPDATE ai_investor_profile SET notes = '["hola"]' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'notes_check');
SELECT expect_fail('a note without text', $q$UPDATE ai_investor_profile SET notes = '[{"id":"n","created_at":"t"}]' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'notes_check');
SELECT expect_fail('a note whose text is not a string', $q$UPDATE ai_investor_profile SET notes = '[{"id":"n","text":5,"created_at":"t"}]' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'notes_check');
SELECT expect_fail('a note with an empty text', $q$UPDATE ai_investor_profile SET notes = '[{"id":"n","text":"","created_at":"t"}]' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'notes_check');
SELECT expect_fail('a note text over 200 characters', $q$UPDATE ai_investor_profile SET notes = jsonb_build_array(jsonb_build_object('id','n','text',repeat('x',201),'created_at','t')) WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'notes_check');
SELECT expect_fail('a note without id', $q$UPDATE ai_investor_profile SET notes = '[{"text":"x","created_at":"t"}]' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'notes_check');
SELECT expect_fail('a note without created_at', $q$UPDATE ai_investor_profile SET notes = '[{"id":"n","text":"x"}]' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'notes_check');
SELECT expect_fail('21 notes', $q$UPDATE ai_investor_profile SET notes = (SELECT jsonb_agg(jsonb_build_object('id','n'||i,'text','x','created_at','t')) FROM generate_series(1,21) i) WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'notes_check');
SELECT expect_rows('20 notes of 200 characters', $q$UPDATE ai_investor_profile SET notes = (SELECT jsonb_agg(jsonb_build_object('id','n'||i,'text',repeat('ñ',200),'created_at','t')) FROM generate_series(1,20) i) WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002' RETURNING 1$q$, 1);
SELECT expect_rows('notes back to empty', $q$UPDATE ai_investor_profile SET notes = '[]' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002' RETURNING 1$q$, 1);
-- Restore B's seed values for the role checks below.
UPDATE ai_investor_profile SET objective = 'crecer', horizon = '1-3', risk = 'alta', experience = 'avanzada', currency = 'ARS', free_text = 'Perfil de B', recommendation_level = 'datos' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002';

-- Authenticated A.
RESET ROLE; SET ROLE authenticated; SET test.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT expect_rows('A reads only own row', 'SELECT 1 FROM ai_investor_profile', 1);
SELECT expect_rows('A cannot read B row', $q$SELECT 1 FROM ai_investor_profile WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 0);
SELECT expect_rows('A reads own choices and note', $q$SELECT 1 FROM ai_investor_profile WHERE risk = 'baja' AND recommendation_level = 'perfil' AND jsonb_array_length(notes) = 1$q$, 1);
SELECT expect_fail('A inserts a second own row', $q$INSERT INTO ai_investor_profile (user_id) VALUES ('aaaaaaaa-0000-0000-0000-000000000001')$q$, 'duplicate key');
SELECT expect_fail('A inserts a row for B', $q$INSERT INTO ai_investor_profile (user_id) VALUES ('bbbbbbbb-0000-0000-0000-000000000002')$q$, 'row-level security');
SELECT expect_fail('A inserts a row for C', $q$INSERT INTO ai_investor_profile (user_id) VALUES ('cccccccc-0000-0000-0000-000000000003')$q$, 'row-level security');
SELECT expect_rows('A updates own row', $q$UPDATE ai_investor_profile SET risk = 'media', recommendation_level = 'datos', free_text = 'otro', updated_at = now() WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001' RETURNING 1$q$, 1);
SELECT expect_rows('A reads the update', $q$SELECT 1 FROM ai_investor_profile WHERE risk = 'media' AND recommendation_level = 'datos' AND free_text = 'otro'$q$, 1);
SELECT expect_rows('A adds a note to own row', $q$UPDATE ai_investor_profile SET notes = notes || '[{"id":"n2","text":"Prefiero no tocar cripto","created_at":"2026-12-07T11:00:00Z"}]'::jsonb WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001' RETURNING 1$q$, 1);
SELECT expect_rows('A now has 2 notes', $q$SELECT 1 FROM ai_investor_profile WHERE jsonb_array_length(notes) = 2$q$, 1);
SELECT expect_rows('A cannot update B row', $q$UPDATE ai_investor_profile SET risk = 'baja' WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002' RETURNING 1$q$, 0);
SELECT expect_fail('A cannot move own row to B (the new row must still be A)', $q$UPDATE ai_investor_profile SET user_id = 'bbbbbbbb-0000-0000-0000-000000000002' WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 'row-level security');
SELECT expect_fail('A bad enum through the API role', $q$UPDATE ai_investor_profile SET risk = 'extrema' WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 'risk_check');
SELECT expect_fail('A text over 500 through the API role', $q$UPDATE ai_investor_profile SET free_text = repeat('x',501) WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 'free_text_length_check');
SELECT expect_fail('A 21 notes through the API role', $q$UPDATE ai_investor_profile SET notes = (SELECT jsonb_agg(jsonb_build_object('id','n'||i,'text','x','created_at','t')) FROM generate_series(1,21) i) WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 'notes_check');
SELECT expect_fail('A note over 200 through the API role', $q$UPDATE ai_investor_profile SET notes = jsonb_build_array(jsonb_build_object('id','n','text',repeat('x',201),'created_at','t')) WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 'notes_check');
SELECT expect_rows('A cannot delete B row', $q$DELETE FROM ai_investor_profile WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002' RETURNING 1$q$, 0);

-- Authenticated B: sees its own row, untouched by A's attempts.
SET test.uid = 'bbbbbbbb-0000-0000-0000-000000000002';
SELECT expect_rows('B reads only own row', 'SELECT 1 FROM ai_investor_profile', 1);
SELECT expect_rows('B cannot read A row', $q$SELECT 1 FROM ai_investor_profile WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 0);
SELECT expect_rows('B row is as seeded', $q$SELECT 1 FROM ai_investor_profile WHERE risk = 'alta' AND recommendation_level = 'datos' AND free_text = 'Perfil de B' AND notes = '[]'::jsonb$q$, 1);
SELECT expect_rows('B cannot update A row', $q$UPDATE ai_investor_profile SET risk = 'alta' WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001' RETURNING 1$q$, 0);
SELECT expect_rows('B cannot delete A row', $q$DELETE FROM ai_investor_profile WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001' RETURNING 1$q$, 0);
SELECT expect_rows('B deletes own row', $q$DELETE FROM ai_investor_profile WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002' RETURNING 1$q$, 1);
SELECT expect_rows('B has no row now', 'SELECT 1 FROM ai_investor_profile', 0);
SELECT expect_rows('B inserts a fresh own row', $q$INSERT INTO ai_investor_profile (user_id, recommendation_level) VALUES ('bbbbbbbb-0000-0000-0000-000000000002','datos') RETURNING 1$q$, 1);

-- Anon.
RESET ROLE; SET ROLE anon; SET test.uid = '';
SELECT expect_fail('anon selects', 'SELECT 1 FROM ai_investor_profile', 'permission denied');
SELECT expect_fail('anon inserts', $q$INSERT INTO ai_investor_profile (user_id) VALUES ('cccccccc-0000-0000-0000-000000000003')$q$, 'permission denied');
SELECT expect_fail('anon updates', $q$UPDATE ai_investor_profile SET risk = 'baja'$q$, 'permission denied');
SELECT expect_fail('anon deletes', 'DELETE FROM ai_investor_profile', 'permission denied');

-- Every refused attempt left the data as it was; a deleted user takes its profile.
RESET ROLE; SET ROLE service_role;
SELECT expect_rows('A row survived every refused attempt, with its own edits', $q$SELECT 1 FROM ai_investor_profile WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001' AND risk = 'media' AND jsonb_array_length(notes) = 2$q$, 1);
SELECT expect_rows('two rows in all', 'SELECT 1 FROM ai_investor_profile', 2);
RESET ROLE;
DELETE FROM auth.users WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT expect_rows('deleting a user deletes its profile', $q$SELECT 1 FROM ai_investor_profile WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 0);
SQL
echo "ALL ASSERTIONS PASSED"
