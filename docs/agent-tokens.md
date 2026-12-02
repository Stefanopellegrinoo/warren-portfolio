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

2. **Import it as a standby key.** Supabase Dashboard → Project Settings → JWT Keys → create a new standby key → import, and paste the JSON from step 1. **Do not click "Rotate key"** and do not revoke any key: the key in use keeps signing your normal sessions; the standby key is only trusted, which is all the app needs. If the dashboard refuses a second standby key, stop and ask before moving any existing key.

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
- `401 Token inválido o revocado.`: the token was mistyped, revoked, or the migration is missing (step 4).
- Any other error on a token request with a correct key: the key may not be imported (step 2); Supabase rejects JWTs signed by a key it does not trust.

## Security notes

- Whoever holds `SUPABASE_AGENT_JWK` can sign a JWT for any user or role, the same power the server's `SUPABASE_SERVICE_ROLE_KEY` already has. Keep it only in the server `.env`.
- To cut every agent off at once, revoke the imported key in the dashboard (Project Settings → JWT Keys); browser sessions keep working because they are signed by the key in use.
- A token never writes: write routes do not accept it, whatever the HTTP method.
