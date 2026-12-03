#!/usr/bin/env bash
# Re-runnable RLS proof for migration 057 (ai_settings, ai_chats, ai_messages) in a THROWAWAY local postgres:15 container.
# Not run in CI. Needs docker. Never connects to Supabase: roles and auth.uid() are stubs.
# Usage: scripts/ai-assistant-rls-proof.sh   (exit 0 = every assertion passed)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="pg057-proof-$$"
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

-- ai_settings: only the service role touches it (S1: the browser never gets the key).
SET ROLE service_role;
INSERT INTO ai_settings (user_id, provider, model, api_key_ciphertext) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','claude-x','v1:AAAA'),
  ('bbbbbbbb-0000-0000-0000-000000000002','opencode-go','kimi-k3','v1:BBBB');
SELECT expect_rows('service role reads a user''s settings by user_id', $q$SELECT 1 FROM ai_settings WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 1);
SELECT expect_rows('service role updates settings', $q$UPDATE ai_settings SET model = 'claude-y' WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001' RETURNING 1$q$, 1);
SELECT expect_fail('provider with uppercase', $q$INSERT INTO ai_settings (user_id,provider,model,api_key_ciphertext) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','Bad','m','c')$q$, 'provider_check');
SELECT expect_fail('provider over 40 chars', $q$UPDATE ai_settings SET provider = repeat('a',41)$q$, 'provider_check');
SELECT expect_fail('empty model', $q$UPDATE ai_settings SET model = ''$q$, 'model_check');
SELECT expect_fail('model over 200 chars', $q$UPDATE ai_settings SET model = repeat('m',201)$q$, 'model_check');
SELECT expect_fail('unknown owner', $q$INSERT INTO ai_settings (user_id,provider,model,api_key_ciphertext) VALUES ('cccccccc-0000-0000-0000-000000000003','anthropic','m','c')$q$, 'foreign key');

RESET ROLE; SET ROLE authenticated; SET test.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT expect_fail('authenticated selects settings', 'SELECT 1 FROM ai_settings', 'permission denied');
SELECT expect_fail('authenticated selects the ciphertext column', 'SELECT api_key_ciphertext FROM ai_settings', 'permission denied');
SELECT expect_fail('authenticated inserts own settings', $q$INSERT INTO ai_settings (user_id,provider,model,api_key_ciphertext) VALUES ('cccccccc-0000-0000-0000-000000000003','anthropic','m','c')$q$, 'permission denied');
SELECT expect_fail('authenticated updates settings', $q$UPDATE ai_settings SET model = 'z'$q$, 'permission denied');
SELECT expect_fail('authenticated deletes settings', 'DELETE FROM ai_settings', 'permission denied');
RESET ROLE; SET ROLE anon; SET test.uid = '';
SELECT expect_fail('anon selects settings', 'SELECT 1 FROM ai_settings', 'permission denied');
SELECT expect_fail('anon inserts settings', $q$INSERT INTO ai_settings (user_id,provider,model,api_key_ciphertext) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','anthropic','m','c')$q$, 'permission denied');
SELECT expect_fail('anon updates settings', $q$UPDATE ai_settings SET model = 'z'$q$, 'permission denied');
SELECT expect_fail('anon deletes settings', 'DELETE FROM ai_settings', 'permission denied');
RESET ROLE; SET ROLE service_role;
SELECT expect_rows('settings survived every refused attempt', 'SELECT 1 FROM ai_settings', 2);

-- ai_chats / ai_messages: seed one chat with one message per user.
INSERT INTO ai_chats (id,user_id,title) VALUES
  ('a1a1a1a1-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000001','Chat de A'),
  ('b2b2b2b2-0000-0000-0000-00000000000b','bbbbbbbb-0000-0000-0000-000000000002','Chat de B');
INSERT INTO ai_messages (id,chat_id,user_id,role,content) VALUES
  ('a3a3a3a3-0000-0000-0000-00000000000a','a1a1a1a1-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000001','user','"hola A"'),
  ('b4b4b4b4-0000-0000-0000-00000000000b','b2b2b2b2-0000-0000-0000-00000000000b','bbbbbbbb-0000-0000-0000-000000000002','user','"hola B"');
SELECT expect_fail('empty chat title', $q$INSERT INTO ai_chats (user_id,title) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','')$q$, 'title_check');
SELECT expect_fail('chat title over 200 chars', $q$INSERT INTO ai_chats (user_id,title) VALUES ('aaaaaaaa-0000-0000-0000-000000000001',repeat('t',201))$q$, 'title_check');
SELECT expect_fail('message with an unknown role', $q$INSERT INTO ai_messages (chat_id,user_id,role,content) VALUES ('a1a1a1a1-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000001','system','"x"')$q$, 'role_check');

RESET ROLE; SET ROLE authenticated; SET test.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT expect_rows('A sees only own chat', 'SELECT 1 FROM ai_chats', 1);
SELECT expect_rows('A sees only own message', 'SELECT 1 FROM ai_messages', 1);
SELECT expect_rows('A cannot see B chat', $q$SELECT 1 FROM ai_chats WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 0);
SELECT expect_rows('A cannot see B messages', $q$SELECT 1 FROM ai_messages WHERE chat_id = 'b2b2b2b2-0000-0000-0000-00000000000b'$q$, 0);
SELECT expect_rows('A creates a chat', $q$INSERT INTO ai_chats (id,user_id,title) VALUES ('a5a5a5a5-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000001','Otro') RETURNING 1$q$, 1);
SELECT expect_rows('A renames own chat', $q$UPDATE ai_chats SET title = 'Renombrado' WHERE id = 'a5a5a5a5-0000-0000-0000-00000000000a' RETURNING 1$q$, 1);
SELECT expect_fail('A inserts a chat for B', $q$INSERT INTO ai_chats (user_id,title) VALUES ('bbbbbbbb-0000-0000-0000-000000000002','x')$q$, 'row-level security');
SELECT expect_fail('A moves own chat to B', $q$UPDATE ai_chats SET user_id = 'bbbbbbbb-0000-0000-0000-000000000002' WHERE id = 'a5a5a5a5-0000-0000-0000-00000000000a'$q$, 'row-level security');
SELECT expect_rows('A update of B chat hits 0 rows', $q$UPDATE ai_chats SET title = 'hack' WHERE id = 'b2b2b2b2-0000-0000-0000-00000000000b' RETURNING 1$q$, 0);
SELECT expect_rows('A delete of B chat hits 0 rows', $q$DELETE FROM ai_chats WHERE id = 'b2b2b2b2-0000-0000-0000-00000000000b' RETURNING 1$q$, 0);
SELECT expect_rows('A adds a message to own chat', $q$INSERT INTO ai_messages (chat_id,user_id,role,content) VALUES ('a1a1a1a1-0000-0000-0000-00000000000a','aaaaaaaa-0000-0000-0000-000000000001','assistant','{"text":"hola"}') RETURNING 1$q$, 1);
SELECT expect_fail('A inserts a message for B', $q$INSERT INTO ai_messages (chat_id,user_id,role,content) VALUES ('b2b2b2b2-0000-0000-0000-00000000000b','bbbbbbbb-0000-0000-0000-000000000002','user','"x"')$q$, 'row-level security');
SELECT expect_fail('A inserts a message into B chat as A', $q$INSERT INTO ai_messages (chat_id,user_id,role,content) VALUES ('b2b2b2b2-0000-0000-0000-00000000000b','aaaaaaaa-0000-0000-0000-000000000001','user','"x"')$q$, 'row-level security');
SELECT expect_fail('A inserts a message into a chat that does not exist', $q$INSERT INTO ai_messages (chat_id,user_id,role,content) VALUES ('99999999-0000-0000-0000-000000000009','aaaaaaaa-0000-0000-0000-000000000001','user','"x"')$q$, 'row-level security');
SELECT expect_fail('A cannot update a message', $q$UPDATE ai_messages SET content = '"editado"'$q$, 'permission denied');
SELECT expect_rows('A delete of B message hits 0 rows', $q$DELETE FROM ai_messages WHERE id = 'b4b4b4b4-0000-0000-0000-00000000000b' RETURNING 1$q$, 0);

SET test.uid = 'bbbbbbbb-0000-0000-0000-000000000002';
SELECT expect_rows('B still has one chat', 'SELECT 1 FROM ai_chats', 1);
SELECT expect_rows('B still has its message untouched', $q$SELECT 1 FROM ai_messages WHERE content = '"hola B"'$q$, 1);
SELECT expect_rows('B sees no message in its chat from A', $q$SELECT 1 FROM ai_messages WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 0);

SET test.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT expect_rows('A deletes own message', $q$DELETE FROM ai_messages WHERE id = 'a3a3a3a3-0000-0000-0000-00000000000a' RETURNING 1$q$, 1);
SELECT expect_rows('A deletes own chat', $q$DELETE FROM ai_chats WHERE id = 'a1a1a1a1-0000-0000-0000-00000000000a' RETURNING 1$q$, 1);
SELECT expect_rows('deleting a chat deleted its remaining messages', $q$SELECT 1 FROM ai_messages WHERE chat_id = 'a1a1a1a1-0000-0000-0000-00000000000a'$q$, 0);

RESET ROLE; SET ROLE anon; SET test.uid = '';
SELECT expect_fail('anon selects chats', 'SELECT 1 FROM ai_chats', 'permission denied');
SELECT expect_fail('anon selects messages', 'SELECT 1 FROM ai_messages', 'permission denied');

RESET ROLE;
DELETE FROM auth.users WHERE id = 'bbbbbbbb-0000-0000-0000-000000000002';
SELECT expect_rows('deleting a user deletes its chats', $q$SELECT 1 FROM ai_chats WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 0);
SELECT expect_rows('deleting a user deletes its messages', $q$SELECT 1 FROM ai_messages WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 0);
SELECT expect_rows('deleting a user deletes its settings', $q$SELECT 1 FROM ai_settings WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 0);
SQL
echo "ALL ASSERTIONS PASSED"
