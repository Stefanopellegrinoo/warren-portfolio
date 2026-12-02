# Agent CLI: personal tokens and a read-only `warren` CLI

Objective: let AI agents read the owner's portfolio from a terminal through a `warren` CLI authenticated with personal tokens generated in the app, while Supabase RLS stays the only barrier between users. Branch `feat/agent-cli` from `master` 6d0093f; delivery `single-pr` (the owner merges each feature as one squash PR). Writes come in a later stage.
Runner: vitest (`npm test`), `npm run type-check`, `npm run lint`; the migration's RLS proof in throwaway Docker postgres; the live proof after the owner imports the signing key.

## Specs

- S1 Personal tokens are generated in the app. L3 (the approved proposal: "tokens personales que generás desde la app"). Acceptance: a signed-in user creates a token with a name (1–60 chars) and sees its value exactly once (`wpt_` + 43 base64url chars from 32 random bytes); the list shows each own token's name, prefix and creation date, never the value; revoking deletes it, and a revoked token stops working within 60 s; only its SHA-256 hash is stored; a user never sees or revokes another user's tokens (RLS); tokens are created only through the app (no INSERT for `authenticated`); the management endpoints accept the browser session only, never a token.
- S2 A token reads through the owner's own RLS. L4 (approved design: the app mints a Supabase JWT with an imported standby key). Acceptance: a request with `Authorization: Bearer wpt_…` to a token-enabled route is served with a Supabase client whose `Authorization` is a JWT the app minted (ES256, header `kid` of the imported key, `sub` = token owner, `role` and `aud` `authenticated`, lifetime 10 min); user data is never read with the service-role client because of a token; an unknown, revoked or malformed token answers 401 `Token inválido o revocado.`; without the signing key configured it answers 503 `Los tokens de agente no están configurados.`; the per-user rate limit (300 / 60 s) applies as for a session, and token lookups that miss the cache are limited per IP.
- S3 Read-only. L3 ("Primero solo lectura (resumen, posiciones, cotizaciones, operaciones, alertas); escrituras en una segunda etapa"). Acceptance: only `GET /api/positions`, `GET /api/quote`, `GET /api/transactions`, `GET /api/transactions/closed` and `GET /api/price-alerts` accept a token; every other route and method, including every write, ignores the `Authorization` header and answers 401 without a session cookie, as today; browser sessions behave as today on every route.
- S4 The `warren` CLI. L2: "todo por cli no es mas facik?"; L3 ("Un comando `warren` en el mismo repo, con salida JSON para agentes"). Acceptance: a `cli/` package with bin `warren`, Node ≥ 18, no dependencies; reads `WARREN_TOKEN` (required) and `WARREN_URL` (default `https://warren.fratellipastas.com`); commands `summary`, `positions`, `quote <TICKER...>`, `transactions [--closed] [--page N] [--limit N]`, `alerts`; prints JSON on stdout and exits 0; an error prints `{"error": "...", "status": N}` on stderr and exits 1 for API or network errors, 2 for usage errors and a missing token; `warren --help` and `warren <command> --help` describe every command and option and state the currency and units of the amounts each command prints.
- S5 Setup guide. L4 ("tres pasos manuales tuyos"). Acceptance: `docs/agent-tokens.md` gives the owner the exact steps: generate the ES256 key on their own machine, import it in the Supabase dashboard as a standby key without rotating, set it in the server `.env` as `SUPABASE_AGENT_JWK`, apply migration 056 in the SQL Editor, redeploy; then create a token in the app and run the CLI. `docker-compose.yml` passes `SUPABASE_AGENT_JWK` to the app service, `.env.local.example` lists it, and the README points to the guide and the CLI.

## Tasks

| ID | Specs | Route | Status | Evidence |
|----|-------|-------|--------|----------|
| T1 | S1, S2, S3 | delegated writer A (parallel with T2) | pending | |
| T2 | S4 | delegated writer B (parallel with T1) | pending | |
| T3 | S1 | delegated writer C (parallel; contract fixed in S1) | pending | |
| T4 | S5 | inline | done except `.env.local.example` (L6) | `docs/agent-tokens.md`, `docker-compose.yml` (`SUPABASE_AGENT_JWK:-`), README "AI agents" bullet |
| T5 | S1–S5 | independent verifier (Risk item 2) + native review | pending | |

- T1 Server: migration 056 `agent_tokens` + RLS proof script; `src/lib/agent-tokens.ts` (generate, hash, resolve with a 60 s cache, mint the JWT with `node:crypto`); `requireUser({ agentRead: true })`; the five routes of S3 opt in; `GET/POST /api/agent-tokens` and `DELETE /api/agent-tokens/[id]` (session only).
- T2 CLI in `cli/` with its tests and `cli/README.md`.
- T3 The "Agentes de IA" page: create (value shown once, copy button), list, revoke; an entry in the app navigation.
- T4 `docs/agent-tokens.md`, compose, env example, README.
- T5 Seam check (full suite), independent verification of S1–S5, native review, then the owner's live proof after the key import.

Route evidence: T1 (server, `src/**`, `supabase/**`, `scripts/**`) and T2 (`cli/**`) are independent units with disjoint files, each several files and 100+ lines; T2 only needs the HTTP contract fixed in S2–S4: Writer trigger, launched together.

## Log

- L1 (2026-12-01, user): "como podemos hacer la totalidad de la app maa agent frindly, quiero ofrecer esta app como un portfolio integrado a la ia, en donde los agentes pueden usarla facilmente"
- L2 (2026-12-01, user, after the MCP proposal): "todo por cli no es mas facik?"
- L3 (2026-12-02, user): "dale" to the proposal: "Un comando `warren` en el mismo repo, con salida JSON para agentes y tokens personales que generás desde la app. Primero solo lectura (resumen, posiciones, cotizaciones, operaciones, alertas); escrituras en una segunda etapa."
- L4 (2026-12-02, user): "dale" to the design: tokens hashed in the database; per request the app mints a 10-minute Supabase JWT for the owner so RLS stays the barrier; write routes never accept tokens; the owner does three manual steps (generate the key on their machine, import it as standby without rotating, put it in the server `.env`). Rejected: service-role client with explicit filters (`watchlist_items`, `alert_history` and `loadAllLedgers` rely on RLS alone) and magic-link session minting (an Auth session per hour per token, Auth rate limits).
- L5 Recon. Every API route authenticates through `requireUser()` (`src/lib/api-auth.ts:36`: cookie session, `getClaims()`, rate limit `rl:user:{id}` 300/60 s); the middleware matcher does not cover `/api/*` (`src/middleware.ts:41-54`); nothing reads an incoming `Authorization` header. The five routes of S3 read user data through the RLS client with explicit `user_id` filters; `/api/quote` reads no user data. The Resumen numbers come from `/api/positions` (`src/lib/warren/positions.ts:22`); only its `currencies` field labels ARS/MEP/CCL. Supabase docs (signing-keys guide): a JWT minted with an imported key is accepted by the Data API with `Authorization: Bearer`; the JWKS lists every non-revoked key, standby included. The project already signs with ES256 keys. Migrations are applied by the owner in the SQL Editor; RLS proofs run in throwaway Docker postgres (`scripts/test-portfolios-rls-proof.sh`). Latest migration: 055.
- L6 T4: the harness safety policy blocked editing `.env.local.example` (it treats `.env*` as sensitive, though it is a template). Not bypassed. Owner to add the three lines (comment + `# SUPABASE_AGENT_JWK='{"kty":"EC","kid":"...","crv":"P-256","d":"...","x":"...","y":"..."}'`) or accept the variable documented in `docs/agent-tokens.md` and `docker-compose.yml` only.
