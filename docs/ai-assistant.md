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

## Streaming behind a proxy

The chat streams with server-sent events and sends `X-Accel-Buffering: no`, which stops nginx-style buffering. If in production the answer arrives all at once, something in front of the app is buffering it.

The repo does not configure the proxy. What it says: `docker-compose.yml` binds the app to `127.0.0.1:3033` and names a `warren-cloudflared` tunnel (Cloudflare) in front of it; `docs/WARREN.md` also mentions Nginx. Streaming through the production path was never tested, so check which one(s) you actually run. For nginx, `proxy_buffering off;` on the location is the setting.
