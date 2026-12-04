# AI assistant: an in-app copilot with each user's own API key

Objective: a chat side panel on every authenticated page that knows the user's real portfolio, answers with Warren data and creates alerts from natural language only after the user confirms; each user brings their own provider, model and API key. Branch `feat/ai-assistant` from `master` 0e5d56e; delivery `single-pr` (the owner's usual squash).
Runner: vitest (`npm test`), `npm run type-check`, `npm run lint`; RLS proof for migration 057 in throwaway Docker postgres; live proof with the owner's own key after deploy.

## Specs

- S1 Each user sets their provider, model and API key. L1: "que el usuario ponga su api key, pueda elegir el proveedor y el modelo, y que lo use desde la app"; L2: "quie cada persona pueda poner su api key"; L3: "Cifrada en el servidor (recomendado)" ("Se guarda cifrada y nunca vuelve al navegador; el servidor la usa para llamar al modelo."). Acceptance: a signed-in user picks a provider, picks a model from that provider's model list (or types its id when the list cannot be fetched) and saves an API key; the key is stored encrypted (AES-256-GCM, master key `AI_KEY_ENCRYPTION_KEY` in the server `.env`, ciphertext bound to the user id) and no endpoint ever returns it, the browser only learns whether a key is set; the user can replace or delete it; one user never reads or changes another user's settings; without `AI_KEY_ENCRYPTION_KEY` every assistant endpoint answers 503 `El asistente no está configurado.`
- S2 Providers are extensible; Claude and OpenCode Go first. L3: "esto hacelo extensible, por ahora claude y opencode go"; L4: "yo use opencode go para hermes". Acceptance: providers live in one registry (id, label, API family, base URL, models URL, extra headers); adding a provider of an existing family is one registry entry. `anthropic` (Claude, Messages API) and `opencode-go` (OpenAI-compatible chat completions at `https://opencode.ai/inference/go/openai/v1`) ship first. OpenCode Go requests send the user agent `warren/1.0` and a stable `x-opencode-session` (the chat id), as its docs ask of other clients; the settings screen notes that OpenCode Go is designed for coding agents.
- S3 A chat side panel on every page. L4: "Panel lateral en toda la app (recomendado)" ("Se abre desde la navegación en cualquier pantalla y sabe en qué página/símbolo estás, como el Copilot."). Acceptance: the panel is mounted once in `AppShell`, opens from the sidebar and the phone header, and sends the current context with each message (path, the ticker of `/activo/[ticker]`, the chart symbol on `/trading`); answers stream in as they are generated; without settings the panel links to the settings screen instead of a chat box.
- S4 A read-only portfolio chat. L3: "Chat de cartera, solo lectura (recomendado)" ("Panel lateral que conoce tus posiciones, P&L, operaciones, cotizaciones y alertas. No modifica nada."). Acceptance: the model can call only read tools (portfolio summary and positions, quotes, transactions, closed trades, price alerts), each executed on the server with the user's own session client under RLS, never with the service role; no tool writes anything; every amount a tool returns carries its currency.
- S5 Natural-language alerts, created only on confirmation. L3: "Alertas en lenguaje natural" ("'Avisame si GGAL cae 5%' arma la alerta y la crea solo cuando confirmás."). Acceptance: the model can only propose an alert; the panel shows the proposal (ticker, condition, value, timeframe when it applies) with "Crear alerta" and "Cancelar"; only the user's click creates it, through the existing `POST /api/price-alerts` validation and limits; an invalid proposal shows the existing validation message and creates nothing; cancelling creates nothing.
- S6 Chats are saved. L3: "Guardados en la base" ("Podés volver a chats viejos; suma una tabla con RLS y más datos sensibles guardados."). Acceptance: chats and their messages (including tool calls and alert proposals with their outcome) are stored per user under RLS; the panel lists the user's chats, reopens one and deletes one (with its messages); nobody reads another user's chats.
- S7 Setup guide. Acceptance: `docs/ai-assistant.md` gives the owner the steps (generate `AI_KEY_ENCRYPTION_KEY`, put it in the server `.env`, apply migration 057, redeploy) and states what each user does; `docker-compose.yml` passes the variable to the app service; the README points to the guide.

## Tasks

| ID | Specs | Route | Status | Evidence |
|----|-------|-------|--------|----------|
| T1 | S1, S2, S6 | writer (server foundation) | done (checked by parent, L8) | commit a6886ad: migration 057 + RLS proof (ALL ASSERTIONS PASSED), crypto 13 tests, providers 49, settings route 27, models route 16 |
| T2 | S4, S5 (proposal) | writer (read tools) | done (checked by parent, L8) | commit d25dd27: `loadPositionsPayload` extraction pinned by a characterization test (before 19/19, after 22/22), tools 25 tests |
| T3 | S2, S3, S4, S5, S6 | writer, parallel with T4 (L9) | done (checked by parent, L10) | commit 28449d7: `chat.ts` 33 tests, chat route 28, chats 6, chat [id] 21, proposal PATCH 17 |
| T4 | S1, S3, S5, S6 | writer, parallel with T3 (L9) | done (checked by parent, L10; not seen in a browser) | commit 47d74e4: SSE parser 5, card 6, panel 25, settings page 15, AppShell 8, nav and middleware extended |
| T5 | S1–S7 | verify + native review | done (L11, L12, L13) | verifier S1–S7 PASS; slices 1–3 approved, 4–5 not due; PRs #66–#69, #71; live chat with the owner's key |

- T1 Server foundation (Risk item 2: stored secrets): migration 057 (`ai_settings`, `ai_chats`, `ai_messages`; RLS own rows; `authenticated` never reads the key ciphertext) + RLS proof script; `src/lib/ai/crypto.ts` (AES-256-GCM, AAD = user id, 503 without the master key); `src/lib/ai/providers.ts` (registry + the two API-family adapters: request building, streaming parse, tool-call normalization); `GET/PUT/DELETE /api/ai/settings`, `POST /api/ai/models` (body carries an optional unsaved key; session only, never return the key).
- T2 Read tools: extract the body of `GET /api/positions` into a lib function both the route and the tool call (shared code: differential check of the route before/after); tool definitions + executor for summary/positions, quotes, transactions, closed trades, price alerts with the session client; the alert-proposal tool validates with `parseAlertCreate` and inserts nothing.
- T3 Chat API: `POST /api/ai/chat` streams (SSE) the model's answer, runs the tool loop (bounded steps), persists messages; `GET /api/ai/chats`, `GET/DELETE /api/ai/chats/[id]`; per-user rate limit and message size limit.
- T4 UI: settings screen (provider, model list, key field, OpenCode Go note), the side panel in `AppShell` (toggle, chat list, streaming render, alert confirmation card calling `POST /api/price-alerts`, page context).
- T5 Docs + compose + README, full suite, independent verification of S1–S7, native review, live proof.

### T3/T4 contract (fixed before the parallel writers, L9)

All endpoints are session only (`requireUser()` without `agentRead`) and read and write chats and messages with the session client, so RLS is the barrier. Each answers 503 `El asistente no está configurado.` when `aiConfigured()` is false.

- `POST /api/ai/chat`, body `{ chatId?: uuid, message: string, context?: { path: string, ticker?: string, chartSymbol?: string } }`. Errors before the stream are JSON `{ error }`:
  - 400 `El mensaje debe tener entre 1 y 4000 caracteres.` (trimmed; a body over 16 KB answers the same);
  - 404 `No encontramos ese chat.` (unknown, malformed or another user's chat);
  - 409 `Configurá tu proveedor y API key.` (no settings);
  - 429 from `rl:ai-chat:${id}`, 20 per 60 s.
  On success it answers `text/event-stream`: one `data: <json>\n\n` per event, in this order:
  - `{ "type": "chat", "chatId", "title" }`. A new chat's title is the first 60 characters of the first message.
  - Any number of `{ "type": "text", "text" }` deltas.
  - `{ "type": "tool", "name" }` when a tool starts.
  - `{ "type": "alert_proposal", "proposalId", "alert" }` for each valid `propose_price_alert`. `proposalId` is the `ai_messages.id` (uuid) of the tool row that holds the proposal, and `alert` is the parsed create body ready for `POST /api/price-alerts`. It is emitted only after that step's rows are stored, so a click always finds its row; if storing the step fails, no proposal is emitted and the stream ends with `error`.
  - Last, exactly one `{ "type": "done" }` or `{ "type": "error", "message" }`.
- `GET /api/ai/chats` → `{ chats: [{ id, title, updatedAt }] }`, newest first, at most 50.
- `GET /api/ai/chats/[id]` → `{ chat: { id, title, updatedAt }, messages: [{ id, role: 'user' | 'assistant', text, proposals?: [{ proposalId, alert, status: 'pending' | 'created' | 'cancelled' }] }] }` (`proposalId` = the tool row's id). Tool rows are folded into the assistant message that called them. Answers 404 `No encontramos ese chat.`
- `DELETE /api/ai/chats/[id]` → 204, or 404 `No encontramos ese chat.`
- `PATCH /api/ai/chats/[id]/proposals/[proposalId]`, body `{ status: 'created' | 'cancelled' | 'pending' }` → 204. Answers 400 `El estado debe ser "created", "cancelled" o "pending".` for any other body, and 404 `No encontramos esa propuesta.`.
  - Accepted transitions: `pending` → `created` (the claim), `pending` → `cancelled`, `created` → `pending` (a revert, used only when the alert creation failed). Every other transition answers 409 `Esa propuesta ya se resolvió.`
  - `proposalId` is the tool row's `ai_messages.id`; a non-uuid `proposalId` answers 404 without querying. The ownership read goes through the session client under RLS, by `id`, chat, user and `role = 'tool'`; the write goes through the service role, filtered by `id`, `chat_id`, `user_id` and `content->proposal->>status` equal to the `from` status of that transition, so two concurrent claims cannot both win: the one whose update matches no row gets 409.
- The alert confirmation in the UI:
  - **"Crear alerta"** claims first, then creates, and reverts on failure:
    1. PATCH `{ status: 'created' }`. On 409 it shows `Esa propuesta ya se resolvió.` and renders the resolved state without buttons. On any other error it shows the response's `error` (or `No se pudo crear la alerta.` on a network failure), stays pending and does not call `POST /api/price-alerts`.
    2. `POST /api/price-alerts` with `alert`. On 201 it shows "Alerta creada" and the toast. On an error it shows the response's `error` (or the generic message) and reverts with PATCH `{ status: 'pending' }`, best effort, so the buttons work again; if the revert fails the buttons stay visible in that session and the stored proposal may say created with no alert (ponytail ceiling).
  - **"Cancelar"** PATCHes `cancelled`.
- `ai_messages.content`:
  - user: `{ text, context? }`
  - assistant: `{ text, toolCalls? }`
  - tool: `{ toolCallId, name, result, proposal?: { status } }`. The row's own `id` (generated with `randomUUID()` before the insert) is the proposal id; `toolCallId` is the provider's id, used only to pair calls and results in the model history, and providers may repeat it across turns.
- Settings screen: page `/asistente` ("Asistente IA") using `GET/PUT/DELETE /api/ai/settings` and `POST /api/ai/models`. It has a nav entry next to "Agentes de IA" and is protected by the middleware.

## Log

- L1 (2026-12-02, user): "antes de seguir con esto tengo una duda. Tambien podemos hacer que no haga falta que sea un agente externo tipo hermes, sino que el usuario ponga su api key, pueda elegir el proveedor y el modelo, y que lo use desde la app?"
- L2 (2026-12-02, user): "todavia no lo migre, prefiero hacer esto primero me gusta mas, nose si viste las nuevas features que trae tradingview pro, quiero hacer eso pero mejor y quie cada persona pueda poner su api key"
- L3 (2026-12-02, user answers): first stage "Chat de cartera, solo lectura (recomendado)" + "Alertas en lenguaje natural"; key "Cifrada en el servidor (recomendado)"; providers "esto hacelo extensible, por ahora claude y opencode go"; history "Guardados en la base".
- L4 (2026-12-02, user answers): OpenCode Go (after being told its docs say "designed for OpenCode and other coding agents that produce similar types of requests. Traffic is monitored for abuse"): "yo use opencode go para hermes"; chat location "Panel lateral en toda la app (recomendado)".
- L5 Research. TradingView AI (blog, 2026): AI Copilot side panel that sees the chart and acts on it (Sep 28), model switcher Claude/ChatGPT/DeepSeek with a paid allowance (Nov 16), AI range (Nov 30), AI Screener and AI alerts, MCP server. Warren's edge: it knows the user's real positions, cost, P&L and ARS/MEP/CCL, and costs no add-on. OpenCode Go: OpenAI-compatible base `https://opencode.ai/inference/go/openai/v1`, models `https://opencode.ai/inference/go/v1/models`, `Authorization: Bearer`; clients should send their own user agent and `x-opencode-session` per conversation; 5-hour, weekly and monthly allowance windows.
- L6 Recon (explorer). Panel mount point: `AppShell` (`src/components/shell/AppShell.tsx:157-305`); chart symbol in the global `useChartStore` (`src/lib/store/chart-store.ts:97`), asset ticker from `src/app/activo/[ticker]/page.tsx:35-45`. `GET /api/positions` computes inline (`src/app/api/positions/route.ts:33-128`), so the tool needs an extraction. Alert validation is reusable: `parseAlertCreate` (`src/lib/chart/alert-condition.ts:133`), write limit `rl:price-alerts` 30/60 s, no per-user alert cap. No encryption helper, no streaming route, no AI SDK, no markdown renderer; `@base-ui/react` primitives, no Sheet (the chart builds one from `Dialog`). Latest migration 056. Provider calls are server-side `fetch`, unaffected by the browser CSP.
- L7 (2026-12-02, user) Plan approved: "Dale, arrancá con T1 y T2". T1 and T2 run as parallel writers with disjoint surfaces (Writer rule: independent units, each several files and 100+ lines); the parent commits each unit after checking it.
- L9 (2026-12-02, user) T3 and T4: "En paralelo, con el contrato fijo (recomendado)". The parent fixed the T3/T4 contract above before launching both writers; the parent shows the verified result before T5.
- L10 (2026-12-02) T3 and T4 done. Parent check: `tsc --noEmit` 0; eslint 0 errors (3 `exhaustive-deps` warnings: `useEffect(() => { load() }, [])` in the settings page and the panel, the same pattern as `agentes/page.tsx`); vitest on every touched area 27 files / 391 tests pass. Read by the parent: the chat route runs auth, 503, rate limit `rl:ai-chat` and a UUID check before any query, and streams with `X-Accel-Buffering: no`; the proposal PATCH reads the tool row with the session client (RLS proves ownership), then writes through the service role filtered by id, chat, user and `content->proposal->>status = 'pending'`, so a second click gets 409. Worker decisions: PATCH 400 `El estado debe ser "created" o "cancelled".`; the chat view hides assistant turns that only called read tools; history = last 40 rows trimmed to start at a user row; the panel stays mounted while closed so a stream survives closing it; native `<select>`. Known minors, not fixed: if `POST /api/price-alerts` succeeds and the PATCH fails, the card says "Alerta creada" but the proposal stays `pending` and shows its buttons again when the chat is reopened (a second click would create a duplicate alert); on `/trading` phones reach the panel only from the drawer footer (the chart draws its own phone bar). Not verified: real PostgREST jsonb filters (`content->>toolCallId`, the update filter), live provider streams, the UI rendered in a browser, streaming through the production proxy.
- L8 (2026-12-02) T1 and T2 done. Parent check: `tsc --noEmit` 0; eslint 0 on the touched paths; vitest on `src/lib/ai`, `src/app/api/ai`, `src/app/api/positions` and `positions-payload` 10 files / 152 tests pass; `scripts/ai-assistant-rls-proof.sh` ALL ASSERTIONS PASSED (RED before 057 existed: missing file). Read by the parent: `crypto.ts` (AES-256-GCM, AAD user id, strict base64 32-byte master key, memoized, logs once when invalid); the settings and models routes select only `provider, model, updated_at` for responses and read `api_key_ciphertext` only to decrypt for the provider call; the positions route keeps auth, Redis read/write and its log lines, the two currency-view `console.error` moved with the computation. Worker decisions: `POST /api/ai/models` (the key travels in the body, never in a URL); extra messages `El proveedor devolvió una respuesta inválida.`, `La respuesta del proveedor se cortó.`, `El proveedor respondió con un error.`, `No se pudo obtener la lista de modelos del proveedor.`; Anthropic `max_tokens` 4096 by default; OpenCode models filtered to `type: 'chat'`; `get_quotes` `change_pct` is in percent while the portfolio's `day_change_pct` and `pnl_pct` are fractions (stated in the tool descriptions). Not verified: live calls to Anthropic or OpenCode with a real key, the real supabase-js chain of the settings routes.
- L11 (2026-12-02) T5. The user chose "Dale, T5 + arreglar la alerta duplicada".
  - Commit f9f148e: "Crear alerta" claims the proposal first (PATCH `created`), then posts the alert, and reverts on failure. The PATCH allows only pending→created, pending→cancelled and created→pending, filtered by the current status.
  - Commit 6e9ceb6: `docs/ai-assistant.md`, compose `AI_KEY_ENCRYPTION_KEY`, the README bullet.
  - Full suite at 6e9ceb6: type-check 0, lint 0 errors (32 warnings), vitest 372 files / 4274 tests.
  - Independent verifier (`gentle-ai-verify`, scratch copy): S1–S7 PASS.
    - Hostile providers echoing the key in a 401 body, a fetch error and a stream error leaked nothing to SSE or logs.
    - `ai_settings` is denied to anon and authenticated, both in the RLS proof (48 PASS) and on a real local PostgREST.
    - The crypto tamper, AAD and wrong-master-key cases all fail closed.
    - All 9 handlers answer 503 without the master key.
    - Real PostgREST confirmed the jsonb filters: claim 204, a second claim 409, revert 204, and a cross-user PATCH or DELETE gives 404.
    - The positions characterization test passes against the baseline route.
  - Verifier advisories, both caused by this feature, fixed by a writer with RED→GREEN:
    - Medium: there was no cap on tool calls per step. Now `MAX_TOOL_CALLS` = 12 per request; skipped calls get an error result `Llegé al límite de consultas para esta respuesta; respondé con lo que ya tenés.`
    - Low: a lost or 5xx POST after the claim reverted and allowed a duplicate. The card now reverts only on a 4xx. On a 5xx or a network failure it stays resolved with `No pude confirmar si la alerta se creó. Revisá tus alertas antes de crearla de nuevo.`
    - Plus a regression test, `src/app/api/ai/__tests__/not-configured.test.ts`.
  - Verifier notes, not changed:
    - The tool path reads market reference tables (`stock_splits`, `cedears`, `fx_rates`, `on_price_history`, `ons`, `on_terms`) with the service role, exactly as `GET /api/positions` already did. No user rows are read that way.
    - `authenticated` can insert its own `ai_messages` rows with any content, including a forged proposal; the PATCH only rewrites that user's own row, so there is no escalation.
    - Each section layout mounts its own AppShell, so moving between sections drops a stream in progress.
    - A user can re-arm their own created proposal.
  - Not verified: live provider calls, streaming through the production proxy (Cloudflare tunnel and/or nginx), the UI in a browser.
- L12 (2026-12-02/03) Native review, chained.
  - The full range `0e5d56e..563bec3` (51 files, about 6,500 lines) was refused with `lens_context_budget_exceeded`; no authority was created. Each slice was reviewed in its own temporary worktree:
    - Slice 1, `0e5d56e..a6886ad` (plan + T1), lenses risk, resilience and reliability: APPROVED (`review-d54f751599659147`), 11 advisories.
    - Slice 2, `a6886ad..0a969af` (T2 + docs), lenses risk and reliability: APPROVED (`review-9d74005dc708a1d1`), 4 advisories; risk found nothing.
    - Slice 3, `0a969af..28449d7` (T3): APPROVED (`review-b9f7bd10561bb6ea`), 9 advisories. The resilience BLOCKER R4-1 (proposal emitted before its row is stored) was refuted. The first capture hit the Claude 5-hour quota, and the run was resumed by lineage.
    - Slices 4 and 5, `28449d7..563bec3`: medium risk, not due (`under_budget`).
  - The full-range assess stays high, due and unconsumed, so delivery follows the reviewed slices.
  - User decisions: delivery "4 PRs encadenados (recomendado)"; the findings that would break a real run, "Sí, antes de entregar (recomendado)". Those fixes become a fifth slice and PR.
  - Fixed, each with RED→GREEN:
    - OpenAI-compatible turns that accumulate tool calls end with `tool_use` even when `finish_reason` is `stop` (slice 1, R3-001).
    - Anthropic history drops assistant turns with no text and no tool calls (slice 1, R3-002). Anthropic combines consecutive user turns; OpenAI does not reject empty assistant content, so that adapter is unchanged.
    - `proposalId` is now the tool row's `ai_messages.id`, generated before the insert, because providers can repeat tool-call ids across turns (slice 3, R3-002).
    - `alert_proposal` is emitted only after the step's rows are stored (slice 3, R3-001 and the refuted R4-1).
  - Left as follow-ups:
    - provider and tool timeouts (slice 1, R4-002; slice 3, R4-2);
    - body streaming cap (slice 3, R1-001 and R4-3);
    - unbounded `ai_messages.content` and direct insert grants (slice 1, R1-001);
    - logging (slice 1, R4-001 and R4-003; slice 3, R1-002);
    - master-key memoization (slice 1, R4-004);
    - an actionable message when a stored key no longer decrypts (slice 1, R3-003);
    - tool fixes: `get_price_alerts` ticker case (slice 2, R3-001), the end-of-list offset (slice 2, R3-002) and the proposal defaults (slice 2, R3-003);
    - message paging when reopening a chat (slice 3, R3-003);
    - UTF-16 vs code points (slice 3, R3-004);
    - missing tests (slice 1, R3-004 to R3-006; slice 2, R3-004).
- L13 (2026-12-03/04) Delivery.
  - PRs #66–#69 (slices 1–4) merged to master on 2026-12-03. Merging them back to back raced the `:latest` image; the newest run was rerun to recover (Engram `ci/deploy-latest-race`).
  - The owner applied migrations 056 and 057 in the Supabase SQL Editor (user, 2026-12-04: "ya corri la 56 y la 57").
  - Slice 5 (the review fixes, 990772c and bf208c9) cherry-picked onto master 19ba398 as branch `feat/ai-assistant-5`: type-check 0, eslint 0 on `src/lib/ai` and `src/app/api/ai`, vitest 373 files / 4312 tests. Assess: medium, not due (`under_budget`).
  - PR #71 (slice 5) merged as 06144a0 and deployed alone: test, image and deploy succeeded; production `/asistente` 307 to login, `/api/health` ok.
  - The owner put `AI_KEY_ENCRYPTION_KEY` in the server `.env`, saved their own provider settings and chatted with the assistant in production (user, 2026-12-04: "ya lo pude hacer y hablar con el").
  - Not confirmed: whether answers stream word by word through the production proxy; the alert confirmation card in production.
