#!/usr/bin/env bash
# Re-runnable RLS proof for migration 056 (agent_tokens) in a THROWAWAY local postgres:15 container.
# Not run in CI. Needs docker. Never connects to Supabase: roles and auth.uid() are stubs.
# Usage: scripts/agent-tokens-rls-proof.sh   (exit 0 = every assertion passed)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NAME="pg056-proof-$$"
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=x -v "$ROOT/supabase/migrations:/m:ro" postgres:15 >/dev/null
# The image runs its init on a temporary server (unix socket only), stops it and starts the final one.
# A query over TCP can only succeed on the final server, so wait for that, bounded.
ready=0
for _ in $(seq 1 60); do
  if docker exec -e PGPASSWORD=x "$NAME" psql -h 127.0.0.1 -U postgres -tAc 'SELECT 1' >/dev/null 2>&1; then ready=1; break; fi
  sleep 1
done
if [ "$ready" != 1 ]; then
  echo "postgres in $NAME did not answer a query within 60 s; last log lines:" >&2
  docker logs --tail 20 "$NAME" >&2 || true
  exit 1
fi
docker exec -i "$NAME" psql -U postgres -v ON_ERROR_STOP=1 -q 2>&1 >/dev/null <<'SQL' | tee /tmp/pg056-proof.out
-- Supabase-like stubs: table defaults grant everything to the API roles, as the hosted project does.
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid primary key);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
INSERT INTO auth.users VALUES ('aaaaaaaa-0000-0000-0000-000000000001'),('bbbbbbbb-0000-0000-0000-000000000002');
\i /m/056_agent_tokens.sql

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
  IF stmt ~* '^\s*(update|delete)' THEN EXECUTE 'WITH q AS (' || stmt || ') SELECT count(*) FROM q' INTO got;
  ELSE EXECUTE 'SELECT count(*) FROM (' || stmt || ') q' INTO got; END IF;
  IF got <> want THEN RAISE EXCEPTION 'FAIL  % : got % rows, want %', label, got, want; END IF;
  RAISE NOTICE 'PASS  % (% rows)', label, got;
END $$;
GRANT EXECUTE ON FUNCTION expect_fail, expect_rows TO anon, authenticated, service_role;

-- The app creates tokens with the service role (S1: no INSERT for authenticated).
SET ROLE service_role;
INSERT INTO agent_tokens (id,user_id,name,prefix,token_hash) VALUES
  ('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000001','Claude','abcdEF_-',encode(sha256('a'),'hex')),
  ('22222222-2222-2222-2222-222222222222','bbbbbbbb-0000-0000-0000-000000000002','Codex','zyxw9876',encode(sha256('b'),'hex'));
SELECT expect_rows('service role resolves an owner by hash', $q$SELECT 1 FROM agent_tokens WHERE token_hash = encode(sha256('a'),'hex') AND user_id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, 1);
SELECT expect_fail('empty name', $q$INSERT INTO agent_tokens (user_id,name,prefix,token_hash) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','','abcdefgh',encode(sha256('c'),'hex'))$q$, 'name_check');
SELECT expect_fail('61-char name', $q$INSERT INTO agent_tokens (user_id,name,prefix,token_hash) VALUES ('aaaaaaaa-0000-0000-0000-000000000001',repeat('x',61),'abcdefgh',encode(sha256('c'),'hex'))$q$, 'name_check');
SELECT expect_fail('untrimmed name', $q$INSERT INTO agent_tokens (user_id,name,prefix,token_hash) VALUES ('aaaaaaaa-0000-0000-0000-000000000001',' x ','abcdefgh',encode(sha256('c'),'hex'))$q$, 'name_check');
SELECT expect_fail('bad prefix', $q$INSERT INTO agent_tokens (user_id,name,prefix,token_hash) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','x','abc',encode(sha256('c'),'hex'))$q$, 'prefix_check');
SELECT expect_fail('hash not 64 hex', $q$INSERT INTO agent_tokens (user_id,name,prefix,token_hash) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','x','abcdefgh','wpt_plaintext')$q$, 'token_hash_check');
SELECT expect_fail('duplicate hash', $q$INSERT INTO agent_tokens (user_id,name,prefix,token_hash) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','x','abcdefgh',encode(sha256('b'),'hex'))$q$, 'token_hash_key');
SELECT expect_fail('unknown owner', $q$INSERT INTO agent_tokens (user_id,name,prefix,token_hash) VALUES ('cccccccc-0000-0000-0000-000000000003','x','abcdefgh',encode(sha256('c'),'hex'))$q$, 'foreign key');

RESET ROLE; SET ROLE authenticated; SET test.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT expect_rows('A sees only own token', 'SELECT 1 FROM agent_tokens', 1);
SELECT expect_rows('A cannot see B token', $q$SELECT 1 FROM agent_tokens WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 0);
SELECT expect_fail('A inserts a token for self', $q$INSERT INTO agent_tokens (user_id,name,prefix,token_hash) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','x','abcdefgh',encode(sha256('c'),'hex'))$q$, 'permission denied');
SELECT expect_fail('A renames own token', $q$UPDATE agent_tokens SET name = 'y'$q$, 'permission denied');
SELECT expect_fail('A rewrites own hash', $q$UPDATE agent_tokens SET token_hash = encode(sha256('b'),'hex')$q$, 'permission denied');
SELECT expect_rows('A delete of B token hits 0 rows', $q$DELETE FROM agent_tokens WHERE id = '22222222-2222-2222-2222-222222222222' RETURNING 1$q$, 0);

SET test.uid = 'bbbbbbbb-0000-0000-0000-000000000002';
SELECT expect_rows('B still has its token', 'SELECT 1 FROM agent_tokens', 1);
SELECT expect_rows('B delete of A token hits 0 rows', $q$DELETE FROM agent_tokens WHERE id = '11111111-1111-1111-1111-111111111111' RETURNING 1$q$, 0);

SET test.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT expect_rows('A revokes own token', $q$DELETE FROM agent_tokens WHERE id = '11111111-1111-1111-1111-111111111111' RETURNING 1$q$, 1);
SELECT expect_rows('A has no tokens left', 'SELECT 1 FROM agent_tokens', 0);

RESET ROLE; SET ROLE anon; SET test.uid = '';
SELECT expect_fail('anon select', 'SELECT 1 FROM agent_tokens', 'permission denied');
SELECT expect_fail('anon delete', 'DELETE FROM agent_tokens', 'permission denied');
SELECT expect_fail('anon insert', $q$INSERT INTO agent_tokens (user_id,name,prefix,token_hash) VALUES ('aaaaaaaa-0000-0000-0000-000000000001','x','abcdefgh',encode(sha256('c'),'hex'))$q$, 'permission denied');

RESET ROLE;
SET ROLE service_role;
SELECT expect_rows('service role: revoked hash no longer resolves', $q$SELECT 1 FROM agent_tokens WHERE token_hash = encode(sha256('a'),'hex')$q$, 0);
RESET ROLE;
DELETE FROM auth.users WHERE id = 'bbbbbbbb-0000-0000-0000-000000000002';
SELECT expect_rows('deleting a user deletes its tokens', 'SELECT 1 FROM agent_tokens', 0);
SQL
echo "ALL ASSERTIONS PASSED"
