# Agent tokens: setup

AI agents read the portfolio through the `warren` CLI ([cli/README.md](../cli/README.md)) with a personal token created in the app ("Agentes de IA"). Tokens are read-only: they work only on `GET /api/positions`, `/api/quote`, `/api/transactions`, `/api/transactions/closed` and `/api/price-alerts`; every other route ignores them.

## How a token reads data

1. The CLI sends `Authorization: Bearer wpt_…`.
2. The app looks up the token's SHA-256 hash in `agent_tokens` (the value itself is never stored) and finds its owner.
3. The app mints a 10-minute Supabase JWT for that owner (`role: authenticated`), signed with a key you imported into Supabase, and reads with it.
4. Supabase verifies the JWT like any session and applies RLS: the agent sees exactly what the owner sees in the browser, nothing else.

Revoking a token in the app stops it within 60 seconds.

## One-time setup (owner)

The private key never goes into the repository or a chat. Generate it on your own machine and paste it only into the Supabase dashboard and the server's `.env`.

1. **Generate the key** (Supabase CLI, or `npx supabase` without installing it):

   ```sh
   npx supabase gen signing-key --algorithm ES256
   ```

   It prints a JSON private key (`kty`, `kid`, `crv`, `d`, `x`, `y`). Keep that output for steps 2 and 3.

2. **Import it into Supabase's JWT signing keys.** This project still signs with the legacy JWT secret (HS256), so the dashboard's JWT Keys page shows "Start using JWT signing keys … Migrate JWT secret". Follow this sequence ([Supabase signing keys](https://supabase.com/docs/guides/auth/signing-keys)):

   1. Click **Migrate JWT secret**. It imports the legacy secret as the key in use, keeps everything working, and creates a standby asymmetric key.
   2. Only one standby key exists at a time, so move Supabase's automatic standby key to **Previously used**, then **Revoked**.
   3. **Import the generated key** (JSON from step 1) as the standby key.
   4. Finish setup (steps 3–5) and test with `warren summary`. State changes are throttled to about one every 5 minutes.
   5. If token requests fail because Supabase rejects the JWT, **rotate to the imported key**. Supabase's table says a standby key is accepted for verification by "Current key only, new key has not created any JWTs yet", so a standby-only import may not be enough. **That is not proven yet**: it is the first thing the live test settles. Rotating makes the imported key the one that signs every user session, so `SUPABASE_AGENT_JWK` must then be guarded like `SUPABASE_SERVICE_ROLE_KEY`. It does not sign anybody out (the previous key stays trusted as "previously used") and the legacy `anon` / `service_role` API keys keep working.
   6. **Never revoke the legacy secret** while the app's `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are legacy JWTs: they stop working.

3. **Put it in the server's `.env`** (`~/warren-portfolio/.env` on the box), as one line in single quotes:

   ```sh
   SUPABASE_AGENT_JWK='{"kty":"EC","kid":"…","crv":"P-256","d":"…","x":"…","y":"…"}'
   ```

   `docker-compose.yml` passes it to the app container.

4. **Apply the migration.** Paste `supabase/migrations/056_agent_tokens.sql` into the Supabase SQL Editor and run it.

5. **Redeploy**, or on the box: `docker compose up -d app`.

## Check it

1. In the app, open "Agentes de IA", create a token and copy it (it is shown once).
2. On any machine:

   ```sh
   export WARREN_TOKEN=wpt_…
   node cli/bin/warren.mjs summary
   ```

Answers you may see:

- `503 Los tokens de agente no están configurados.`: `SUPABASE_AGENT_JWK` is missing or not valid JSON on the server (step 3).
- `401 Token inválido o revocado.`: the token was mistyped or revoked.
- `503 No pudimos verificar el token. Probá de nuevo en un rato.`: the database could not be read, or migration 056 is missing (step 4). The server log has the cause.
- Any other error on a token request with a correct key: Supabase may be rejecting the JWT (step 2); if the imported key is still only a standby key, rotate to it (step 2.5).

## Security notes

- Whoever holds `SUPABASE_AGENT_JWK` can sign a JWT for any user or role, the same power the server's `SUPABASE_SERVICE_ROLE_KEY` already has. Keep it only in the server `.env`.
- To cut every agent off at once, revoke the imported key in the dashboard (Project Settings → JWT Keys). While it is only a standby key, browser sessions keep working because they are signed by the key in use; after rotating to it, revoking it signs everybody out.
- A token never writes: write routes do not accept it, whatever the HTTP method.
