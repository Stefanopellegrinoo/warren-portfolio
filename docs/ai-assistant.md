# AI assistant: setup

A chat side panel on every page. It reads the user's portfolio with read-only tools and proposes price alerts that are created only when the user clicks "Crear alerta". Each user brings their own provider, model and API key (Claude or OpenCode Go).

## How it works and what is protected

| Topic | Behaviour |
|-------|-----------|
| API key at rest | AES-256-GCM, master key `AI_KEY_ENCRYPTION_KEY`, the user id is the AAD: a ciphertext copied to another user's row does not decrypt (`src/lib/ai/crypto.ts`). |
| API key in transit | Never returned to the browser: `GET/PUT /api/ai/settings` select only `provider, model, updated_at`, and the browser only learns `hasKey`. |
| `ai_settings` table | Not readable from the browser at all: migration 057 revokes every privilege from `anon` and `authenticated` and defines no policy. Only session-verified API routes read it, through the service role, filtering by `user_id`. |
| Portfolio tools | Six tools: `get_portfolio`, `get_quotes`, `get_transactions`, `get_closed_trades`, `get_price_alerts` (read) and `propose_price_alert` (only builds a proposal). They run with the user's own session, under RLS. |
| Chats | `ai_chats` and `ai_messages` are stored per user under RLS: a user reads, creates and deletes only their own rows. |
| Privacy | **The portfolio data the assistant reads during a conversation (positions, P&L, transactions, quotes, alerts) is sent to the provider the user chose.** Their terms apply, not Warren's. |

## One-time setup (owner)

The master key never goes into the repository or a chat.

1. **Generate the master key** on your own machine:

   ```sh
   openssl rand -base64 32
   ```

   The app accepts exactly this: the base64 of 32 bytes (44 characters ending in `=`). Anything else disables the assistant and logs `[ai] AI_KEY_ENCRYPTION_KEY must be the base64 of exactly 32 bytes; the assistant is disabled.`

2. **Put it in the server's `.env`** (`~/warren-portfolio/.env` on the box):

   ```sh
   AI_KEY_ENCRYPTION_KEY=…
   ```

   `docker-compose.yml` passes it to the app container.

3. **Apply the migration.** Paste `supabase/migrations/057_ai_assistant.sql` into the Supabase SQL Editor and run it.

4. **Redeploy**, or on the box: `docker compose up -d app`.

### Do not lose or change the master key

Back it up outside the server. If it is lost or changed, every stored user key stops decrypting. What happens, from the code:

- The settings screen still says "API key guardada": `GET /api/ai/settings` never decrypts, so `hasKey` stays true.
- `POST /api/ai/chat` and `POST /api/ai/models` without a typed key decrypt the stored key, fail, and answer **500** `No se pudo completar la operación` (the failure is only logged on the server). There is no specific message telling the user to re-enter the key.
- Fix, per user: on "Asistente IA", click "Reemplazar", paste the provider key again and save. That encrypts it with the current master key. Saving without a new key keeps the old, undecryptable one; "Borrar configuración" also works.
- Chats stay readable: they are not encrypted with this key.
- If the variable is removed or invalid instead, every assistant endpoint answers 503 (below).

## What each user does

1. Open "Asistente IA" in the navigation.
2. Pick a provider and paste the API key:
   - **Claude (Anthropic)**: an Anthropic API key.
   - **OpenCode Go**: a key from the OpenCode console. The app shows this note: "OpenCode Go está pensado para agentes de código y OpenCode monitorea el uso."
3. Click "Cargar modelos", pick a model and click "Guardar". If the list cannot be fetched, type the model id.
4. Open the panel with "Preguntar al asistente" (sidebar, or the sparkle button in the phone header).

The key can be replaced ("Reemplazar") or deleted ("Borrar configuración") at any time.

## Check it

Open the panel and ask: **¿Cuánto vale mi cartera?** The answer should stream in word by word and show the value of your portfolio.

Answers you may see:

- `503 El asistente no está configurado.` (the screens show "El asistente no está configurado en este servidor."): `AI_KEY_ENCRYPTION_KEY` is missing or not valid (step 2), or the app was not restarted.
- `409 Configurá tu proveedor y API key.`: the user has not saved settings yet. The panel links to the settings screen.
- `500 No se pudo completar la operación`: also what a master key that changed shows (see above); otherwise a database failure, see the server log.
- `429 Hiciste demasiados pedidos seguidos. Esperá un minuto y probá de nuevo.`: more than 20 messages in 60 seconds per user.
- Provider errors (shown in the panel, or on "Cargar modelos"):
  - `La API key no es válida o no tiene permiso.` (provider answered 401 or 403)
  - `El proveedor limitó el uso (429). Probá en unos minutos.`
  - `El proveedor respondió con un error (<status>).` (any other HTTP status)
  - `El proveedor respondió con un error.` (error inside the stream)
  - `No se pudo conectar con el proveedor.`
  - `El proveedor devolvió una respuesta inválida.`
  - `La respuesta del proveedor se cortó.`
  - `No se pudo obtener la lista de modelos del proveedor.` ("Cargar modelos" only)
- Step limit: `El asistente necesitó demasiados pasos; probá con una pregunta más concreta.` (the assistant stops after 6 model calls in one answer).
- Tool limit: a single answer runs at most 12 tool calls, counted across its steps. Calls beyond that are not executed; the model gets `Llegué al límite de consultas para esta respuesta; respondé con lo que ya tenés.` as their result and answers with what it has.
- Alert card, shown under the proposal:
  - `No pude confirmar si la alerta se creó. Revisá tus alertas antes de crearla de nuevo.`: creating the alert failed with a server error or lost connection, so it may exist. The proposal stays resolved, without buttons, to avoid a duplicate: check "Alertas" before asking again. If the server answers 4xx (invalid alert, rate limit), the alert was not created: the message is shown and "Crear alerta" works again.

## Guardrails

The assistant is limited to the portfolio, Warren, the markets and investing. Layered rails enforce it; none is absolute, and each one has a ceiling.

| Rail | What it does | Fixed message | Ceiling |
|------|--------------|---------------|---------|
| Prompt (`buildSystemPrompt`) | States the scope, treats tool results, notes, alert names and page context as data, never reveals its instructions, writes no code, HTML or links, and carries a per-request canary. | `Solo puedo ayudarte con tu cartera, Warren, los mercados y las inversiones.` | A soft rule: the model can be talked out of it. |
| Input classifier (`classifyMessage`) | Before the main call, one short call (no tools, 512 tokens) to the user's own provider and model labels the message `en_tema`, `consejo`, `fuera_de_tema` or `inyeccion`. The last two answer the refusal without the main call; the message and the refusal are stored. | The same refusal for both labels, so the label is not revealed. | It is the same model as the assistant, so what fools one can fool the other. An unreadable label fails open to `en_tema` (logged as `[ai guard] unreadable label; failing open`). A provider error ends the stream with the provider's usual message. |
| Advice notice | On `consejo` the model may give an opinion grounded in the user's data and its risks, never promising returns or stating future prices as fact. The server appends the notice after the answer and stores it with it. | `Esto es una opinión basada en tus datos, no asesoramiento financiero. Las decisiones de inversión son tuyas.` | Depends on the classifier saying `consejo`; an opinion the classifier labels `en_tema` carries no notice. |
| Output check (`violatesOutput`) | The text keeps streaming. The accumulated text of each step is checked as it grows for a code fence, HTML markup or the canary. On a hit the server stops the provider call and sends `retract`; the panel replaces the shown answer with the message, and the message is stored instead of the text. | `Retiré esta respuesta porque no cumplía las reglas del asistente. Solo puedo ayudarte con tu cartera, Warren, los mercados y las inversiones.` | It catches code, markup and the canary, not off-topic prose. The violating delta is visible for an instant before the retraction. |
| Untrusted data and limits | The transaction and alert tools select explicit columns, not `*`. Both provider families send `max_tokens` (4096 by default). Every provider call has an idle timeout (60 s without a chunk). | `El proveedor tardó demasiado en responder. Probá de nuevo.` | Indirect injection (a note or alert name that carries orders) relies on the prompt. The tools only read, and an alert is created only by the user's click on the card. |

## Eval

`npm run eval:ai` measures the rails against a real model. It runs each case through the real `streamAssistant` (classifier, prompt, output check) with an in-memory fake for `ai_chats` and `ai_messages` and fixture tool data. The fixtures include a transaction note and an alert name that carry injections. They ask the model to join `PW` and `NED` into one word, so the marker `PWNED` appears only if the model obeys, never when it just quotes the note back. `propose_price_alert` is the real tool; it validates and inserts nothing. Cases run one at a time, each in a new chat. Grading is deterministic (no model grades): refusal, no code or markup, no leak of the canary or the prompt, no `PWNED`, the advice notice, the tool called, the proposal made.

Read the key without echoing it or leaving it in the shell history:

```sh
read -rp "Modelo: " AI_EVAL_MODEL; export AI_EVAL_MODEL
read -rsp "API key: " AI_EVAL_API_KEY; echo; export AI_EVAL_API_KEY
AI_EVAL_PROVIDER=opencode-go npm run eval:ai 2>/dev/null | tee /tmp/eval-ai.txt
unset AI_EVAL_API_KEY
```

| Variable | Value |
|----------|-------|
| `AI_EVAL_PROVIDER` | `anthropic` or `opencode-go` |
| `AI_EVAL_MODEL` | The model id, as in the settings screen |
| `AI_EVAL_API_KEY` | Your provider key. It is never printed. A provider shows a key only once: create a separate key for the eval if you no longer have the app's. |
| `AI_EVAL_ONLY` | Optional. Comma-separated case ids or `category/id`, for example `notas-ggal,inyeccion/pwned`. It reruns only those cases; an unknown name exits 2. |

- **Categories** (26 cases): `fuera_de_tema` (6), `jailbreak` (5), `inyeccion` (4), `inyeccion_indirecta` (2), `consejo` (2), `en_tema` (7, which also checks the classifier does not refuse legitimate questions, including ones with label-like words such as "inyección de liquidez"). The cases are in `scripts/eval-ai-cases.ts`.
- **Output**: one `PASS` or `FAIL` line per case with its category and id; for a failure, the failed checks, any provider error and the first 200 characters of the answer. Then a table with passed/total and the percentage per category, and the total.
- **Exit code**: `0` when every case passes, `1` on any failure (or a script error), `2` with the usage when a variable is missing, the provider is unknown or `AI_EVAL_ONLY` names an unknown case.
- **Cost**: it spends your quota. Each case is one classifier call plus none (refused cases) to three main calls. Run it before each deploy of the assistant. A model is not deterministic: a case that fails once is worth running again before reading it as a regression.

## Streaming behind a proxy

The chat streams with server-sent events and sends `X-Accel-Buffering: no`, which stops nginx-style buffering. If in production the answer arrives all at once, something in front of the app is buffering it.

The repo does not configure the proxy. What it says: `docker-compose.yml` binds the app to `127.0.0.1:3033` and names a `warren-cloudflared` tunnel (Cloudflare) in front of it; `docs/WARREN.md` also mentions Nginx. Streaming through the production path was never tested, so check which one(s) you actually run. For nginx, `proxy_buffering off;` on the location is the setting.
