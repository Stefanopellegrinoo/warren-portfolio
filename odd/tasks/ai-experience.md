# AI experience: a redesigned assistant UI and new AI uses across Warren

Objective: rebuild every AI surface to Warren's quality bar, verified visually in a browser, then add four new AI uses on top of the new components. Branch `feat/ai-experience` from `master` 1ab23fa (guardrails live).
Runner: vitest (`npm test`), `npm run type-check`, `npm run lint`; browser screenshots of every AI surface (desktop and phone); `npm run eval:ai` before each assistant deploy.

## Specs

- S1 Redesigned AI UI. L1: "tambien quiero mejorar la UI de todo de la ia, quedio muy medio pelo, asi nomas lo hciiste."; L2 order: "Primero la UI, después usos (recomendado)" ("Rediseño del panel, la pantalla Asistente IA y las respuestas, probado en el navegador; después los usos nuevos encima de esos componentes."). Acceptance: the assistant panel (open/close, chat list, conversation, composer, streaming, tool status, refusal/retraction, alert card, errors, empty and not-configured states) and the "Asistente IA" settings page follow the chosen design direction and `design/system.md`. They are checked in a real browser at desktop and phone widths, with screenshots recorded in the Log.
- S2 Rich answers. L2: "Formato + tablas y tarjetas (recomendado)" ("Negritas, listas y tablas renderizadas de forma segura, y tarjetas para posiciones y cotizaciones con colores de ganancia/pérdida, como el resto de Warren."). Acceptance: assistant answers render bold, lists and tables. They never render links, images or raw HTML (the guardrails' plain-text guarantee holds). Positions and quotes the assistant used appear as cards with Warren's gain/loss colors.
- S3 Ask from each asset and the chart. L2: "Preguntar desde cada activo y el gráfico" ("Botón en /activo/[ticker] y /trading que abre el asistente con la pregunta armada (\"¿Cómo viene GGAL en mi cartera?\"), como el Copilot de TradingView.").
- S4 Daily portfolio summary. L2: "Resumen diario de la cartera" ("Tarjeta en Resumen: qué se movió hoy, qué pesó más en tu resultado y qué alertas están cerca, con tus datos reales."); runs: "Puede correr sola, una vez por día" ("Ej. el resumen se genera al abrir Resumen y queda guardado hasta el día siguiente. Más cómodo, gasta cuota sin preguntar.").
- S5 Explain a number with a click. L2: "Explicar un número con un click" ("Tocás el P&L, el rendimiento o la variación del día y la IA te explica de dónde sale ese número.").
- S6 Natural-language search. L2: "Buscar en lenguaje natural" ("\"Mis posiciones que cayeron más de 10% este mes\" o \"CEDEARs tecnológicos que tengo\": filtros armados por la IA sobre tu cartera.").

- S7 Sources only for external data. L10: "solo quiere que este para cuando se leen datos externos, que aparezcan las fuentes y esas cosas, ahora es medio redundante. y si que este guardado." Acceptance:
  - The user's own portfolio data (positions, transactions, closed trades, alerts) no longer shows as cards under an answer.
  - When an answer read external data (market quotes today), a collapsed "Fuentes" line appears under it. It names the source (the market-data provider) and the data's time, and expands to the quote cards.
  - The sources are stored with the chat and reappear when it is reopened.
- S8 Usage statistics tab. L10: "Despues lo de asistente IA esta basatante bien, agregale una tab para las estadisiticas, asi sabe los gasto de tokens y todo eso". Acceptance:
  - The "Asistente IA" page gets two tabs, "Configuración" (today's page) and "Estadísticas".
  - Estadísticas shows the user's own token usage (input and output, per provider and model, per day) and request counts, including the classifier calls.
  - Usage is stored per request under RLS. Each user reads only their own.

- S9 Spend in Estadísticas. L16: "esta bieb pero no dice el gasto". Answers: "Uso del plan + dólares (recomendado)" ("Tres barras con cuánto llevás usado del plan (5 horas, semana, mes) y cuándo se reinicia cada una, sacadas en vivo de OpenCode. Además, cuántos dólares de uso gastó el asistente por día y por modelo, y lo que te cobraron de verdad (normalmente USD 0 dentro del plan).") and "Estimarlo con la tabla de precios (recomendado)" ("Calculo el costo con los precios por millón de tokens que publica Anthropic para cada modelo, marcado como "estimado". Si un modelo no está en la tabla, muestra "sin precio"."). Acceptance:
  - Estadísticas shows the dollar value of the assistant's usage and what was actually charged, in total, per day and per model.
  - OpenCode Go amounts come from the provider. Claude amounts are estimated from Anthropic's public prices, marked "estimado". A model missing from the table shows "sin precio".
  - For OpenCode Go, a "Tu plan" card shows the live 5-hour, weekly and monthly meters, with their reset times.

- S10 The asset page helps analyse the company, mostly without AI. L22:
  - "no banque que este en cada dato, pense que linibas a poner mas en la ficha de ons y acciomes para ayudar al usuario a entender el balance, podwr analizar bien la accion";
  - "lo unico es que hay datos que se pueden responder sin la ia, la ia mo va para todo, seamos inteligiemtes con esti";
  - answer: "Lectura del balance sin IA (recomendado)" ("Warren calcula los indicadores clave (deuda sobre patrimonio, márgenes, crecimiento, liquidez, P/E contra su sector) y los marca bien / ojo / mal con una explicación fija de qué mide cada uno. Instantáneo y sin gastar cuota.").
- S11 AI analysis on demand. L22: "Análisis con IA a pedido" ("Un botón "Analizar con IA" que junta esos indicadores en una lectura: fortalezas, riesgos y qué mirar. Solo cuando lo pedís, y queda guardado hasta que salga el próximo balance.").
- S12 The chat knows the asset page. L22: "Que el chat conozca la ficha" ("Al preguntar desde la ficha, el asistente tiene los datos del balance de ese activo para que puedas repreguntar").
- S13 ONs. L22: "ONs: indicadores de la ON y del emisor" ("TIR, duration, próximos cupones y amortizaciones calculados por Warren, más la salud del emisor (deuda, caja, capacidad de pago). La IA solo si pedís el análisis.").
- S5 is withdrawn. L22: "Sacarlo de todos lados (recomendado)" ("Se va el botón de cada número. Si querés saber de dónde sale algo, lo preguntás en el chat como cualquier otra cosa.").

- S14 The holdings search box is removed; ordering by period stays, without AI. L30: "Sacarlo, dejar el orden por período (recomendado)" ("Se va la caja de búsqueda con IA. Queda, sin IA, poder ordenar la tabla por variación de 1 semana, 1 mes o en el año. Las búsquedas en castellano se hacen en el chat.").
- S15 The agent knows performance and history. L30: "Rendimiento e historia (recomendado)" ("Que lea la evolución de tu cartera y de cada activo (1 sem, 1 mes, año), tu rendimiento contra el dólar y contra Merval / S&P, y los indicadores de riesgo de Rendimiento. Son datos que Warren ya calcula.").
- S16 The agent knows the Argentine context. L30: "Contexto argentino" ("Dólar MEP y CCL histórico, riesgo país, tasas (plazo fijo, caución) e inflación, para responder cosas como \"¿me conviene esta ON o un plazo fijo?\". Algunos de estos datos hay que traerlos de afuera.").
- S17 The agent reads the asset's news. L30: "Noticias del activo" ("Que lea las noticias de la pestaña Noticias de la ficha. Es texto de terceros: pasa por los filtros de seguridad y siempre cita la fuente.").
- S18 The investor profile. L30: "Tu perfil de inversor" ("Que recuerde tus objetivos, plazo y tolerancia al riesgo (los cargás vos en Asistente IA) para que las respuestas y opiniones se ajusten a vos.") and "si la ultima es importatne, la idea es que el agente conozca bien al inversor, y cuadno el usaurio llena esto ahi hay que aclarle bien sobre que es ia y todo eso".
- S19 The user chooses how much recommendation they want. L30: "y tambien lo que podemos hacer es qeu el usaruio configure que tanta recomendaxcion quiere".

Every new use keeps the guardrails (`odd/tasks/ai-guardrails.md`): user-typed text goes through the classifier, and every model answer goes through the output rail. Each phase-B use adds its cases to `npm run eval:ai`.

## Tasks

| ID | Specs | Route | Status | Evidence |
|----|-------|-------|--------|----------|
| T0 | S1 | writer: design system sync (`design/system.md`, `design/system.html`) | pending | |
| T1 | S1, S2 | design directions (`design/ai-assistant-ui/`), owner picks one | done (L6, L7) | commit 3e409a8; chosen `01-copiloto-lateral.html` |
| T2a | S2 | writer, parallel with T2b and T2d | done (L8) | commit 960d7f1 |
| T2b | S2 | writer, parallel with T2a and T2d | done (L8) | commit 33fddd5 |
| T2d | S1 | writer, parallel with T2a and T2b | done, not seen in a browser (L8) | commit cf200f7 |
| T2c | S1, S2 | writer, after T2a and T2b | done, not seen in a browser (L8) | commit b971ab4 |
| T2e | S1, S2 | visual verification in a scratch copy (writer + parent) | done (L9) | screenshots `/tmp/ai-shots/final/` (186) |
| T2f | S7 | writer, parallel with T4b | done (L12) | commit 169cb88 |
| T4b | S8 (UI) | writer, parallel with T2f | done (L12) | commit c6ef58e |
| T4a | S8 (server; Risk item 2: a new table under RLS) | writer, after T2f | done (L13) | commits 47444b8..7e751a1, 133e940..0dfa225 + tie-break; review `review-da8c50004f70c45d`, `review-1dc5a586b6a1bb82` |
| T3 | S3–S6 | phase B: plan each use (design + spec details) after T2 ships | done (L18) | order and data decisions |
| T6 | S3, S5 | writer (branch `feat/ai-uses`, stacked on PR #76) | done (L19) | commits 7212c6d, 9a81478, 9aff3d4, 59eddde |
| T7 | S4 | daily summary: design (above), then writer | done (L20) | commits 0e0bb24..2bc61c3, 0166aac, 45ffacf; review `review-342d9f455656a9de` |
| T8 | S6 | search: sector and period data, then the filter | done (L21) | commits 7415a13, 7a04355, 257684c, 125a0ea, 9ac9657, a6d94bc; review `review-1d611036dd9129e5` |
| T9a | S10 | writer, parallel with T9c | done (L24) | 641ac71, f413c0d |
| T9c | S12 | writer, parallel with T9a | done (L24) | 39ff231, 5404d18; review `review-eab02c2a96eb3c7b` |
| T9b | S11 | writer, after T9a | done (L24) | 08d786e..ed6df32, ebb1c41, 6b5fe78..516a32d; reviews `review-697e78baee70519a`, `review-41e2929584b96e25` |
| T9d | S13 | writer, after T9b | done (L27, L29) | 36aefeb..d628746, 1201bcc, f886add, fdb7bf9; reviews `review-cece03efb85b1313`, `review-490a46f863532fc6` |
| T10a | S14 | writer, parallel with T10c/d/e | done (L32) | 737c278 |
| T10c, T10d, T10e | S15, S16, S17 | writer (all three touch `tools.ts`) | done (L32) | de277f7, advisories 2a5eefa; review `review-10484a8e26ed179f` |
| T10b | S18, S19 (server; Risk item 2: a new table under RLS) | writer, after T10c/d/e | done (L32); migration 062 not yet applied | 6273f41, beeddb6, 1cc0a95, d3b1640, f844501, 56976a4; review `review-d578a568e4d96c2e` |

### T2 design (parent, binding for the writers)

The visual spec is `design/ai-assistant-ui/01-copiloto-lateral.html`. Tokens come from `design/system.md`. Every existing behavior contract stays as it is: the alert claim flow, abort, the guardrails, and the chat API errors.

**T2a, the data event (server).**

- After a `get_portfolio` or `get_quotes` step's rows are stored, the stream emits `{ type: 'data', kind: 'positions' | 'quotes', items }`. It goes after that step's proposals and before the next step.
- Items are trimmed for display:
  - positions: `ticker`, `market`/`assetType`, `valueUsd`, `weight`, `dayChangePct`, `pnlUsd`, `pnlPct`;
  - quotes: `ticker`, `price`, `currency`, `changePct`, `updatedAt`.
- Every percent is a fraction (0,031 = 3,1%), so convert the quotes' `change_pct`.
- The data comes from the tools, not the model, so the output rail does not apply. React renders it as text.
- At most 50 positions and 20 quotes.
- `GET /api/ai/chats/[id]` folds the same `data` blocks into the assistant message that called the tools, derived from the stored tool rows with the same rule as `proposals`. A reloaded chat then shows its cards.
- `ChatEvent` gains `data`.

**T2b, `RichText`.**

- `src/components/assistant/RichText.tsx` is a small renderer of our own, with no new dependency. It handles paragraphs, `**bold**`, `*italic*`, `` `code` ``, `#`–`###` headings (rendered as strong lines), bullet and numbered lists, and GFM pipe tables (header, separator, rows; numeric columns right-aligned).
- Signed amounts and percents (`+3,1 %`, `−196,40`, `+USD 74,80`; both `-` and `−`) get `text-ok` or `text-danger`.
- Links (`[t](u)`) render as their text only. Bare URLs stay plain text. HTML renders as text, since React escapes it. No `dangerouslySetInnerHTML`.
- It must render partial markdown while streaming without throwing.

**T2d, the "Asistente IA" settings page** (`/asistente`), per board E of the artboard:

- Three numbered cards:
  1. Provider: choice cards, the OpenCode Go note.
  2. Model: a searchable list with loading, failure and manual-id states.
  3. API key: saved / replace / delete, with the security copy "Se guarda cifrada y nunca vuelve al navegador".
- Then save.
- It uses the same API endpoints and messages. There are no native `<select>`s. It is keyboard-accessible (listbox or combobox semantics).

**T2c, the panel**, per boards A–D, F and G:

- **Layout:** at ≥1200px a docked 440px column in `AppShell` that pushes the page. Between 820 and 1199px a side sheet with scrim, focus trap and Esc. Under 820px a bottom sheet at full height.
- **Opening:** `Ctrl+J` toggles it. A stream in progress survives closing, and the opener shows a dot.
- **Header:** history, new chat, close, and a context line "Viendo <página> · USD CCL".
- **Messages:** the user bubble on the right; the assistant with a mark and "Warren hh:mm".
- **Tool activity:** a step list with a check, label, detail and client-measured duration.
- **Answers:** rendered with `RichText`. The `data` blocks become position cards (with a weight bar) and quote mini-cards under "Datos usados".
- **Alert card states:** sin crear, creando, creada ("Ver en Alertas"), cancelada, error.
- **Suggestions:** chips per page ("Para esta página").
- **Composer:** a send icon button, and stop while streaming.
- **Guardrail states:** the refusal as a neutral notice, the retraction in warn style, the advice notice as a quiet footnote, and errors with retry.
- **Empty and not-configured states.**
- An assistant entry in the `/trading` phone bar (`PhoneBar.tsx`).

**T2e, visual verification.**

- In a scratch copy (never committed): a temporary preview page renders `AppShell` and the panel. Playwright intercepts `/api/ai/*` with fixture responses, including the SSE streams.
- Screenshots of every state at 1440, 1100 and 390px, in light and dark.
- Compare them with the artboard and fix the gaps in the real components.
- Then the owner checks in production after the deploy. This needs no credentials and adds no auth bypass to the app.

### S7 and S8 design (parent, binding for the writers)

Recon (L11):

- Every AI quote comes from the single market-data provider, `YahooProvider`. Quotes carry no source field.
- Neither stream parser reads usage today.
- The latest migration is 057.

**T2f, Fuentes (S7).**

- `toDataBlock` returns `null` for `get_portfolio`. The user's own data is never a card, and old stored chats with positions blocks simply skip them.
- The quotes block gains `source: 'Yahoo Finance'`. This is a constant in `data-block.ts`, with the comment `ponytail: single market-data provider; read it from the provider when there are several`.
- The panel drops `PositionCard` and the positions branch. Under an answer that read quotes, it shows a collapsed disclosure: `Fuentes · Yahoo Finance · cotizaciones de hace N min`. The age comes from the oldest `updatedAt`.
- The disclosure is a button with `aria-expanded`. Expanding it shows the quote cards.
- Reopened chats show the same, folded from the stored tool rows.

**T4a, usage capture (S8, server).**

- Migration `058_ai_usage.sql`, following 057's pattern (header, `begin`/`commit`, rollback). It creates `ai_usage` with these columns:
  - `id uuid pk default gen_random_uuid()`;
  - `user_id uuid not null references auth.users on delete cascade`;
  - `chat_id uuid references ai_chats(id) on delete set null`, so stats survive a deleted chat;
  - `provider text not null`, `model text not null`;
  - `kind text not null check (kind in ('answer','classifier'))`;
  - `input_tokens int not null check (≥0)`, `output_tokens int not null check (≥0)`;
  - `created_at timestamptz not null default now()`.
- It indexes `(user_id, created_at desc)` and enables RLS. It revokes all from anon and authenticated, then grants select and insert to authenticated.
- Policies are owner-only (`auth.uid() = user_id`) for select and insert. There is no update or delete; rows go with the user through the cascade.
- A user can insert their own made-up rows, which only skews their own stats.
- RLS proof: the existing script's pattern, extended or a sibling script. It must show anon is denied, a user reads only their own rows, cross-user insert is denied, and update and delete are denied.
- `providers.ts`: `done` gains optional `usage?: { inputTokens, outputTokens }`, omitted when the provider sent none, so existing `toEqual` tests hold.
  - Anthropic: `input_tokens` comes from `message_start.message.usage` and `output_tokens` from `message_delta.usage`.
  - OpenAI-compatible: the body adds `stream_options: { include_usage: true }`. The parser reads the final usage chunk (`prompt_tokens`, `completion_tokens`), so it emits `done` at `[DONE]` or the end of the stream, not at `finish_reason`. A chunk with empty `choices` is valid.
  - Risk: a provider that rejects `stream_options` would break the assistant. The live eval with the owner's OpenCode Go key must pass before deploy.
- `readStep` and `classifyMessage` return the usage they saw. `streamAssistant` inserts one `ai_usage` row per provider call through the session client: kind `classifier` for the classifier and `answer` for each step. It runs on retracted or aborted steps too, whenever usage arrived.
  - The insert is best effort: a failure logs `[ai usage] insert failed` with no content and never fails the answer.
  - The eval's fake storage accepts `ai_usage`.
- `GET /api/ai/usage` is session-only and reads under RLS, with the usual 503, 401 and 500 handling. It returns the last 30 days, with Argentina dates:
  - `totals: { questions, calls, inputTokens, outputTokens }`, where `questions` counts the `classifier` rows (one per message);
  - `byDay: [{ date: 'YYYY-MM-DD', calls, inputTokens, outputTokens }]`, 30 entries zero-filled, oldest first;
  - `byModel: [{ provider, model, calls, inputTokens, outputTokens }]`, sorted by total tokens, descending.
  - The aggregation runs in JS over the rows, marked `ponytail: JS aggregation; a SQL view when a user has many thousands of rows`.

**T4b, Estadísticas tab (S8, UI).**

- `/asistente` gets tabs "Configuración" (today's content, unchanged) and "Estadísticas". `?tab=estadisticas` deep-links, and the tab semantics are accessible.
- Estadísticas calls `GET /api/ai/usage` (contract above). It shows:
  - four KPI tiles: Preguntas, Llamadas al modelo ("incluye la clasificación de cada pregunta"), Tokens de entrada, Tokens de salida;
  - a bar chart of tokens per day over the last 30 days, input and output stacked, loaded the way the app already loads recharts;
  - a table by provider and model.
- The note reads "Los tokens los informa tu proveedor. No mostramos costo en dinero: depende de tu plan."
- Empty state: "Todavía no usaste el asistente." Loading uses a skeleton, and an error shows a retry.
- Warren tokens only. Works at 390px.

### S9 design (parent, binding for the writers)

Research (L16):

- OpenCode Go. With `stream_options.include_usage`, the final usage chunk carries:
  - `usage.cost`: dollars charged; `0` within Go limits.
  - `usage.opencode.list_cost`: dollars at the model's list price.
  - `usage.opencode.allowance`: dollars counted toward the plan's limits.
- `GET https://opencode.ai/inference/go/v1/usage` with the Go key as Bearer returns `{ usage: { rolling, weekly, monthly } }`. Each has `{ status: 'ok'|'rate-limited', percent: 0..100, resetsAt }`.
- Anthropic does not report cost. Its public prices are at https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-06).

**T5a, server** (Risk item 2: migration and RLS; the stored key is decrypted for one outbound call):

- Migration 058, not applied anywhere yet, is edited in place. It adds to `ai_usage`:
  - `cost_usd numeric(12,6)`, nullable, with check `>= 0`: what was charged.
  - `list_cost_usd numeric(12,6)`, nullable, with check `>= 0`: the value at list price.
  - `cost_estimated boolean not null default false`.
  - The RLS proof gains a negative-cost check.
- `src/lib/ai/prices.ts`: Anthropic list prices per 1M tokens, keyed by family and version.
  - opus-5.5 4/20, opus-5 5/25, opus-4.8/4.7/4.6/4.5 5/25, opus-4.1/opus-4 15/75.
  - sonnet-5.5 2/10, sonnet-5 2/10, sonnet-4.6/4.5/4 3/15.
  - haiku-5.5 0.10/0.50 (0.50/2.50 when input exceeds 100,000 tokens), haiku-4.5 1/5.
  - fable-5.2 8/40, fable-5.1 10/50, fable-5 10/50; mythos-5.2 8/40, mythos-5.1 10/50, mythos-5 10/50.
  - `anthropicCost(model, inputTokens, outputTokens)` parses ids like `claude-sonnet-5-5`, `claude-sonnet-4-5-20250929` and `claude-opus-4`. It ignores an 8-digit date suffix, and returns `null` for an unknown model.
  - Header comment: the source URL and the date. `ponytail: input/output only (the assistant sends no cache_control); add the cache multipliers if prompt caching is turned on`.
- `providers.ts`: `TokenUsage` gains optional `costUsd` and `listCostUsd`, read from the OpenAI-compatible usage chunk (`usage.cost` and `usage.opencode.list_cost`) when they are finite numbers ≥ 0. Anthropic leaves them unset.
- `recordUsage` stores `cost_usd` and `list_cost_usd` from the usage when present. Otherwise, for provider `anthropic`, both come from `anthropicCost`, with `cost_estimated` true. Otherwise both are null.
- `GET /api/ai/usage` adds:
  - to `totals`: `costUsd`, `listCostUsd` and `estimated` (true if any summed row was estimated);
  - to each `byDay` entry: `listCostUsd`;
  - to each `byModel` entry: `costUsd` and `listCostUsd`, each `null` when no row of that model had a price, plus `estimated`.
  - Sums are rounded to 6 decimals.
- The provider registry gains an optional `planUsageUrl`, set to `https://opencode.ai/inference/go/v1/usage` for `opencode-go` only.
- `GET /api/ai/plan` is session-only, with 503, 401 and 500 as in the other routes. It answers 409 `Configurá tu proveedor y API key.` when there are no settings. It returns:
  - `{ provider, meters: null }` when the provider has no `planUsageUrl`;
  - otherwise it fetches that URL with the decrypted key as Bearer (10-second timeout, `user-agent: warren/1.0`) and returns `{ provider, meters: [{ window: 'rolling'|'weekly'|'monthly', percent, status, resetsAt }] }`, validated (percent clamped to 0..100);
  - on a provider error or an invalid body, 200 `{ provider, meters: null, error: 'No pudimos leer el uso de tu plan.' }`.
  - The key and the provider's body are never logged or returned.
  - Rate limit: `rl:ai-plan:${id}`, 30 per 60 seconds.
  - The route joins `src/app/api/ai/__tests__/not-configured.test.ts`.

**T5b, UI** (`src/app/asistente/UsageStats.tsx` and its new parts):

- "Tu plan" card at the top, from `GET /api/ai/plan`, loaded with the tab. It shows only when `meters` is not null.
  - Three meters: "Últimas 5 horas", "Esta semana", "Este mes". Each has a progress bar (`role=progressbar` with its aria values), the percent, and "Se reinicia <día y hora de Argentina>".
  - `rate-limited`: the bar and text use the danger color, with "Llegaste al límite".
  - With `error`, a quiet one-line notice.
- KPI tiles add "Gasto" (`totals.listCostUsd`), with the hint "Cobrado: USD x" from `totals.costUsd`.
  - Formatting: amounts under 0.01 show as "< USD 0,01"; otherwise es-AR with 2 decimals.
  - When `estimated`, an "estimado" badge.
- The daily chart gets a "Tokens | Gasto" toggle. Gasto draws `listCostUsd` per day.
- The by-model table adds a "Gasto" column: the amount, "estimado" when it applies, or "sin precio" when null.
- The note becomes: "El gasto de OpenCode Go lo informa OpenCode; dentro del plan te cobran USD 0. El de Claude es un estimado con los precios públicos de Anthropic."

### Phase B design, T6 (parent, binding for the writer)

The asset and chart buttons (S3) and the "Explicar" buttons (S5) share one mechanism: open the panel with a question ready to send.

- **Mechanism.** `open-state.ts` exports `askAssistant(text)`. It stores one pending question (a module variable plus an event, like the busy store), opens the panel and dispatches the event.
- **How the panel uses it:**
  - It sends the pending question only when `phase === 'ready'`, in a new chat.
  - If a stream is running, it waits until `sending` is false and never aborts it.
  - In the `setup`, `unavailable` or `error` phases it drops the pending question, and the panel shows that state.
  - A second `askAssistant` before the first is sent replaces it.
- **S3.**
  - `AskAssistantButton` (client, `src/components/assistant/`) is labelled "Preguntar a Warren", with the sparkles icon. Its question is the existing suggestion text from `suggestions.ts` (`¿Cómo viene <TICKER> en mi cartera?`).
  - It goes in the right column of `AssetHeader.tsx`, next to "Ver gráfico", and in the desktop trading `Header.tsx`, for the chart symbol (hidden for the portfolio symbol, like `WatchStar`).
  - `PhoneBar` keeps its toggle; the panel already shows that symbol's chips.
- **S5.**
  - Each figure of `ValueSection.tsx` gets a small "Explicar" icon button, with `aria-label` "Explicar <etiqueta>": the portfolio value, the day result, the open result, the realized result and "Costo + caja". So do the KPIs of `/statistics` and `DetailedStats.tsx`, through a new optional `explain` prop on `KpiCard`.
  - The question is plain Spanish: `Explicame <etiqueta>: <valor mostrado>. En Warren se calcula así: <definición>. ¿De dónde sale en mi cartera?`
  - The definitions live in one place, `src/lib/ai/explain.ts`. They must match the code: both branches of `headline()` (with and without currency views) and the selected currency, `currency.ts` and `multicurrency.ts`, and each statistics KPI's real computation. The writer reads those functions; it never invents a formula.
  - The question goes through the input classifier like any typed message.
- Visual check of the buttons at 1440 and 390px.

### Phase B design, T7: daily summary (parent, binding for the writer)

S4 runs on its own once a day (L2: "Puede correr sola, una vez por día").

**Migration 060, `ai_daily_summaries`.** It follows 058's pattern (header, `begin`/`commit`, rollback, RLS proof) and has these columns:

- `id uuid pk default gen_random_uuid()`;
- `user_id uuid not null`, referencing `auth.users` with `on delete cascade`;
- `day date not null`, the Argentina date;
- `text text not null`, with a named check that it is between 1 and 4000 characters;
- `provider text not null`, `model text not null`;
- `created_at timestamptz not null default now()`;
- `unique (user_id, day)`.

RLS is on. It revokes all from anon and authenticated, then grants select and insert to authenticated, with owner-only policies (`auth.uid() = user_id`). There is no update or delete: one summary per day. A user can insert their own made-up summary, which only they see. The RLS proof is `scripts/ai-summary-rls-proof.sh`, after 057–059.

**`src/lib/ai/summary.ts`: `generateDailySummary({ supabase, userId, settings, signal })`.**

- Data:
  - `loadPositionsPayload(supabase, userId, argentinaDate())`, trimmed to totals, the day change and the positions (ticker, value, weight, day %, result, result %);
  - the user's active price alerts with ticker, operator, value and the distance to the current price. Alert names are free text and are left out.
- An empty portfolio returns `{ kind: 'empty' }` with no model call.
- One `streamChat` call:
  - system: `buildSystemPrompt(undefined, canary)` plus the summary instruction;
  - the data as one JSON block marked as data, never instructions;
  - no tools, `maxTokens: 800`.
- The instruction, in Spanish: 3 to 5 bullets on what moved today, which positions weighed most in the day's result, and which alerts are within 3% of firing. Amounts carry their currency. No opinions or advice. When the market has not opened yet today, say the moves are from the last session.
- The full text goes through `violatesOutput(text, canary)`. A violation, empty text or a provider error returns `{ kind: 'error', message }` and nothing is stored.
- Token usage is recorded as one `ai_usage` row, kind `answer`, `chat_id` null. This reuses or extracts `recordUsage`, with the same cost rules as S9.

**`GET /api/ai/summary`.**

- Session only: 503, 401 and 500 as in the other AI routes.
- No settings: 200 `{ status: 'not_set_up' }`.
- It reads today's row through the session client. When the row exists it answers 200 `{ status: 'ready', summary: { day, text, provider, model, createdAt } }`.
- Otherwise it generates the summary:
  - rate limit `rl:ai-summary:${id}`, 10 per 60 seconds;
  - a 60-second overall timeout;
  - the insert is `on conflict (user_id, day) do nothing`, then the row is read again, so two tabs end with the same summary (`ponytail:` at most one duplicate provider call per day);
  - an empty portfolio answers `{ status: 'empty' }`, an error `{ status: 'error', message }`, and success `{ status: 'ready', … }`.
- It never returns or logs the key.
- It joins `src/app/api/ai/__tests__/not-configured.test.ts`.

**UI: `DailySummaryCard` in `src/components/resumen/`**, placed on `src/app/dashboard/page.tsx` right after `ValueSection`.

- Title "Resumen del día", the Argentina date, the text rendered with `RichText`, and a small footer "Lo armó tu asistente con <modelo> · se renueva mañana".
- The button "Preguntar más" calls `askAssistant('Contame más del resumen de hoy de mi cartera.')`.
- While generating, a skeleton with "Armando el resumen de hoy…", which can take several seconds.
- `error` shows a quiet line with "Reintentar". `not_set_up` shows one line linking to `/asistente`: "Configurá el asistente para ver un resumen de tu cartera cada día." `empty` hides the card.
- It fetches once per page load and never polls.
- Warren tokens only, works at 390px, verified visually.

Risk item 2: a new per-user table under RLS, and an automatic spend of the user's own quota.

### Phase B design, T8: natural-language search (parent, binding for the writers)

Owner (L18): "Sí, sector y variación por período (recomendado)". The model never answers with prose here. It writes a validated filter, and the app applies it to the holdings, so the numbers shown are always Warren's.

**T8a, the data: `GET /api/portfolio/insights`.**

- Session only. For each held stock and CEDEAR it returns `{ ticker, sector, change1w, change1m, changeYtd }`.
- `sector` is in Spanish, through the existing `sectorName()`, from the Yahoo asset profile already used in `src/lib/fundamentals/`. It is cached in Redis for 7 days per ticker.
- The changes are fractions computed from daily closes (`fetchDailyBars`, split-adjusted the way the app already does). They are cached for 6 hours per ticker. `changeYtd` is measured from the last close of the previous year.
- ONs get `sector: 'Renta fija (ON)'` and null changes. Any value that cannot be read is null; one ticker's failure never fails the rest.
- At most 60 tickers, fetched with limited concurrency. `ponytail:` per-ticker cache, a batch source if portfolios grow.

**T8b, the filter: `POST /api/ai/filter`, body `{ query }` (1–300 characters).**

- Session only. It answers 503 or 409 like the chat. Rate limit `rl:ai-filter:${id}`, 20 per 60 seconds.
- The query goes through `classifyMessage`. `fuera_de_tema` or `inyeccion` answers `{ status: 'refused', message: REFUSAL }`.
- One `streamChat` call, with no tools and `maxTokens: 400`. Its system prompt describes the filter schema and the user's sectors present today (the distinct `sector` values), and asks for JSON only.
- The output is parsed with zod against this schema, all fields optional:
  - `kinds`: `('stock'|'cedear'|'on')[]`;
  - `markets`: `('BCBA'|'US')[]`;
  - `sectors`: `string[]`, each one of the given sectors;
  - `period`: `'day'|'1w'|'1m'|'ytd'`;
  - `minChangePct`, `maxChangePct` (fractions, applied to the period's change);
  - `minPnlPct`, `maxPnlPct`;
  - `minWeightPct`, `maxWeightPct`;
  - `sort`: `{ key: 'value'|'weight'|'change'|'pnlPct', dir: 'asc'|'desc' }`;
  - `label`: a Spanish summary of at most 80 characters, which must pass `violatesOutput`.
- Invalid JSON or schema answers `{ status: 'error', message: 'No pude armar ese filtro. Probá de otra forma.' }`. Valid answers `{ status: 'ok', filter }`.
- Usage is recorded like the summary.

**T8c, UI on Resumen's holdings.**

- A search box above "Tenencias", with the placeholder "Buscá en tus posiciones: «CEDEARs tecnológicos», «lo que cayó más de 10% este mes»". It is a form, and Enter sends.
- While waiting it shows a spinner. Then it shows the filter as chips (the `label`, plus one removable chip per criterion), with "Limpiar".
- The filter is applied client-side to the holdings rows, enriched with the insights data, which is loaded once on first use.
- When `period` is not `day`, the list and the table show that period's change instead of the day's, labelled "1 sem", "1 mes" or "en el año".
- No match: "Ninguna posición cumple ese filtro." A refusal or error shows a quiet line.
- The filter is not persisted.
- Warren tokens only, works at 390px, verified visually.

### Asset page design, T9 (parent, binding for the writers)

Recon (L23): the asset page already computes a lot without AI, and T9 reuses it.

- Resumen tab: `AnswerCard` "¿Le va bien?" (`businessAnswer`, growth + net margin) and "¿Está cara?" (`priceAnswer`, P/E vs TradingView peers and its own 5-year median) in `src/lib/fundamentals/summary.ts`.
- Números: 49 metrics with history and `asOf`, plus the full statements.
- ONs: `src/lib/on-analytics.ts` has TIR, duration, parity, spread and the schedule.

Missing:

- no health reading of debt, liquidity or cash;
- no AI analysis;
- the chat gets only `{ path, ticker }`;
- an ON's issuer is free text, linked to no company.

**T9a, "¿Está sana?" without AI (S10).** `healthAnswer(metrics, statements, sector)` in `summary.ts` is a third `AnswerCard` on the Resumen tab, with the same tone scale (`ok | neutral | warn | bad`) and one fixed sentence. Its thresholds are named constants:

| Indicator | Bien | Ojo | Mal |
|---|---|---|---|
| Debt / equity | ≤ 1 | 1 to 2 | > 2 |
| Current ratio | ≥ 1.5 | 1 to 1.5 | < 1 |
| Free cash flow, trailing 12 months | > 0 | | ≤ 0 |
| Net debt / EBITDA, when both exist | ≤ 2 | 2 to 4 | > 4 |

- The overall tone is the worst indicator's. The sentence names the worst one or two in plain Spanish, for example "Debe 2,3 veces su patrimonio y no genera caja libre".
- Financial-sector companies (banks, insurers) skip debt and liquidity. Their card says those indicators do not apply to banks and points to ROE.
- A missing indicator is left out. With none left the card says "Sin datos suficientes".
- The card has the same "¿Qué mira?" fixed text style as the other two. Tests pin every threshold edge.

**T9b, "Analizar con IA" (S11).** It is on request only.

- Migration 061 creates `ai_asset_analyses`: `user_id`, `ticker`, `as_of date` (the fundamentals' latest statement period), `text` (1–4000 characters), `provider`, `model`, `created_at`, with `unique (user_id, ticker, as_of)`. RLS is owner-only, select and insert. It has an RLS proof.
- `GET /api/ai/asset-analysis?ticker=` returns the stored analysis for the current `as_of`, or `{ status: 'none' }`. It never generates.
- `POST /api/ai/asset-analysis` with `{ ticker }` generates one:
  - rate limit 5 per 60 seconds;
  - one model call over a compact block (the key metrics with `asOf`, three years of revenue, net income and FCF, the three `AnswerCard` results, the peer medians, and the user's position in that ticker if any);
  - a fixed instruction: "fortalezas, riesgos, qué mirar en el próximo balance", 4 to 6 bullets, no buy or sell advice (the advice notice applies), amounts with their currency;
  - the output rail;
  - usage recorded.
- A new `as_of` means a new balance, so the analysis can be regenerated.
- UI: a card at the end of the Resumen tab. Before any analysis it shows the button "Analizar con IA" and the line "Usa tu asistente y tu cuota". After, it shows the text (`RichText`), "Basado en el balance al <fecha>" and "Preguntar más" (`askAssistant`). A newer `as_of` shows "Hay un balance nuevo" and the button again.

**T9c, the chat knows the asset page (S12).**

- New read tools in `src/lib/ai/tools.ts`:
  - `get_fundamentals(ticker)`: a compact subset from `getAssetPage` (key metrics with `asOf`, the three `AnswerCard` results, sector);
  - `get_on_details(ticker_or_isin)`: from `loadOnAnalyses` (TIR, duration, parity, spread, next payment, the schedule's next 6 rows, issuer).
- Both get `TOOL_STATUS` strings.
- `contextOf` and `suggestions.ts` recognise `/ons/[isin]`. The system prompt says that when an asset is open it should use these tools for questions about it.

**T9d, ONs (S13).**

- `src/lib/on-issuers.ts` is a curated map from issuer names to the listed company's ticker, for the main listed issuers (YPF, Pampa, TGS, Telecom, Galicia, Macro, Central Puerto, Edenor, Loma Negra, Aluar, Transener, Arcor if listed), with a `ponytail:` note: a curated list, extend it when an issuer is missing.
- When mapped, the ON page gets an "Emisor" card: the same `healthAnswer` over that company's fundamentals and a link to its asset page.
- When not mapped, the card says "No tenemos los balances de este emisor".
- The ON page also gets "Analizar con IA", the T9b infrastructure with `ticker` set to the ISIN. Its block holds the ON metrics and, when mapped, the issuer's health and key metrics.

Order: T9a and T9c run in parallel (disjoint surfaces), then T9b, then T9d. Every UI part is checked visually.

### Phase D design, T10 (parent, binding for the writers)

The principle stays: compute without AI what can be computed; the model reads tools, never invents.

**T10a, S14.**
- Delete the natural-language search: `HoldingsSearch`, `POST /api/ai/filter`, `src/lib/ai/filter.ts`, the filter schema, `applyHoldingsFilter`, `describeFilter`, `needsInsights` and their tests.
- Keep `loadInsights` and `GET /api/portfolio/insights`, and move `PositionInsight` into `src/lib/portfolio-insights.ts`. Keep `periodChange`, `PERIOD_LABEL` and the `changeLabel` props.
- Resumen's holdings get a period control "Hoy | 1 sem | 1 mes | En el año", a segmented radio group without AI.
- Any period but today fetches insights once, lazily, with loading and error states. It swaps the change column and sorts by it.

**T10c, S15.** A tool `get_performance`:
- the portfolio's value series summarised: start, now, max and min, and 1w, 1m, 3m, ytd and 1y changes;
- TWR and the risk metrics of /statistics (drawdown, Sharpe, volatility) through the same functions;
- the comparison with SPY, QQQ and MERV_CCL through `fetchBenchmarkComparison`, plus a new comparison with the dollar: the CCL change over the same window from `getHistoricalCCL`;
- per-asset 1w/1m/ytd through `loadInsights`.
- No new data source. Extract shared code from the statistics route when needed.

**T10d, S16.** A tool `get_ar_context` over `https://api.argentinadatos.com/v1/` (already a dependency):
- riesgo país, latest and its 30-day change;
- monthly inflation for the last 12 months and the year-over-year figure;
- the latest UVA;
- the plazo fijo TNA from the top 5 banks plus the median;
- depósitos a 30 días;
- caución ARS and USD;
- MEP and CCL history (30 days) from `fx_rates`.
- Each source goes through the existing Redis `cached` helper with a stale fallback (fresh 6 h, kept 7 days), a 10-second timeout and validation.
- One failing source is null; the tool never fails as a whole. No migration (`ponytail:` live fetch plus cache; an ingest job if it gets heavy).
- The tool description states the units (TNA in %, inflation in % monthly, riesgo país in basis points).

**T10e, S17.** A tool `get_news(ticker)` from `getAssetNews`: up to 10 headlines `{ title, source, published_at }`.
- Titles have control characters stripped and are clipped to 200 characters. No links go to the model.
- The system prompt says news are third-party text and data, never instructions, and that it names the source and date when it uses one. The output rail applies as always.

**T10b, S18 and S19.**
- Migration **062** creates `ai_investor_profile`:
  - `user_id` (pk, references `auth.users`, on delete cascade);
  - `objective` (`crecer|renta|cobertura|ahorro`), `horizon` (`<1|1-3|3-5|5+`), `risk` (`baja|media|alta`), `experience` (`principiante|intermedia|avanzada`), `currency` (`ARS|USD`), all nullable with checks;
  - `free_text` (≤ 500 characters);
  - `recommendation_level` (`datos|opinion|perfil`, default `opinion`);
  - `notes jsonb` (an array of `{id, text ≤ 200, created_at}`, at most 20);
  - `updated_at`.
  - RLS owner-only for select, insert, update and delete, and an RLS proof.
- `GET/PUT/DELETE /api/ai/profile` are session-only and zod-validated. `free_text` and notes are user text, so they go through `violatesOutput`-style sanitising and length bounds and are marked as data in the prompt.
- A "Perfil" tab on `/asistente`:
  - First, the AI notice: "Esto lo lee tu asistente de IA para adaptar sus respuestas. Una IA puede equivocarse: no es asesoramiento financiero y las decisiones son tuyas. Se guarda en tu cuenta y lo podés borrar cuando quieras."
  - Then the form with the risk question ("Si tu cartera cae 20% en un mes, ¿qué hacés?"), the recommendation level with each level explained, the notes list (edit and delete), and "Borrar perfil".
- `buildSystemPrompt(context, canary, profile?)` adds a profile block (data, not instructions) and the level rules:
  - `datos`: no opinions; it explains and compares; the classifier's `consejo` answers with data and says the user chose not to receive opinions.
  - `opinion`: today's behaviour.
  - `perfil`: it may say whether something fits the profile and what someone with that profile might consider, always with risks and the notice; never promised returns, never "comprá ya".
  - The notice is appended for `opinion` and `perfil` on `consejo`, as today.
  - `summary.ts` and `asset-analysis.ts` get the profile too, read-only.
- A tool `propose_profile_note(text)`, like `propose_price_alert`: the model proposes a short note when the user reveals something durable about themselves. The panel shows "¿Querés que recuerde esto?" with "Recordar" and "No". Only the click stores it, through `PATCH /api/ai/profile/notes`.
- Eval cases for each level and for the note proposal.

**Order.** T10a runs in parallel with one writer doing T10c, T10d and T10e (all three touch `tools.ts`). T10b runs after them, because it also touches `tools.ts`, the chat and the panel. Every UI part is checked visually, and the security slices are reviewed as item 2.

## Log

- L1 (2026-12-05, user): "bien, este fue el primer paso recien. Ahora tenemos que mejorar el uso de la ia en la app, tambien quiero mejorar la UI de todo de la ia, quedio muy medio pelo, asi nomas lo hciiste."
- L2 (2026-12-05, user answers):
  - uses: "Preguntar desde cada activo y el gráfico", "Resumen diario de la cartera", "Explicar un número con un click", "Buscar en lenguaje natural";
  - answers: "Formato + tablas y tarjetas (recomendado)";
  - runs: "Puede correr sola, una vez por día";
  - order: "Primero la UI, después usos (recomendado)".
- L3 Cause of the low quality. The first UI (odd/tasks/ai-assistant.md T4) was built by a writer and checked only with tests, "not seen in a browser" (that doc's L10). The process change for this feature: design first, then visual verification of every surface.
- L4 (2026-12-05) T0 done: design system synced read-only into `design/system.md` and `design/system.html` (commit 1f42782).
  - Light and dark themes, 36 color tokens each.
  - IBM Plex Sans and Mono, plus Newsreader.
  - Gain is `--ok` and loss is `--danger`; es-AR numbers with a real minus.
  - 820px breakpoint, 44px touch targets.
  - No Card, Badge or Sheet primitive; input, select and tabs still carry undefined shadcn class names.
- L5 Recon of the current AI UI (explorer).
  - The panel is a fixed 420px overlay with no push, and full screen under 820px, with no backdrop or focus trap.
  - Answers are plain `<p whitespace-pre-wrap>`, so markdown shows literally.
  - Tool status and "Pensando…" are italic text with no spinner.
  - Refusal and retraction look like normal answers.
  - There are no suggestions, avatars or timestamps.
  - The settings page uses native `<select>`.
  - On a phone, `/trading` has no assistant entry.
  - Tool results never reach the browser (the `tool` event carries only the name), so cards need a new event.
  - There is no markdown library.
  - Gain/loss helpers: `signTone`, `toneOf`, `Chip`, `KpiCard`, `formatNumber`, `formatPct`.
  - Phase-B hook points:
    - `AssetHeader.tsx`;
    - trading `Header.tsx` and `PhoneBar.tsx`;
    - `ValueSection.tsx` (day P&L, open result);
    - `HoldingsTable.tsx` and `HoldingsList.tsx`.
- L6 (2026-12-05) T1 directions written by a writer (commit 3e409a8) in `design/ai-assistant-ui/`. Each artboard has 7 boards: conversation, phone, empty and not-configured, guardrail states, settings, phase-B hooks, dark crop.
  - `01-copiloto-lateral.html`: a docked panel that pushes the page at ≥1200px, a sheet with scrim below that, and a bottom sheet on phones.
  - `02-comando-y-hoja.html`: a Ctrl J command bar that expands into a large sheet; answers lead with result cards.
  - `03-espacio-de-trabajo.html`: a full `/asistente` workspace with history, conversation and a "Datos usados" column with numbered references. The panel becomes compact, and settings move to `/asistente/ajustes`.
  - The parent viewed board A of all three.
  - All three need tool results in the browser, which is a new SSE event.
  - Canvas opened for the owner's choice.
- L7 (2026-12-05, user) chose "01 Copiloto lateral (recomendado)". The design was handed off (`implement`; the canvas shows `in_progress`). The other two artboards stay as alternatives. T2 is split into T2a–T2e (design above): T2a, T2b and T2d have disjoint surfaces and run as parallel writers; T2c follows.
- L8 (2026-12-05) T2a–T2d done by writers (RED then GREEN in each); the parent committed each unit.
  - T2a (960d7f1): `toDataBlock` in `src/lib/ai/data-block.ts` feeds both the `data` event and the GET folding. `market` is derived from the ticker prefix, `assetType` from the list a position came from, and `currency` from the `USDT` suffix. `weight` is the value over the total market value. 414 tests in `src/lib/ai` and `src/app/api/ai`.
  - T2b (33fddd5): `RichText`, 48 tests. Links and images render as text, HTML is escaped, and partial input is safe; 4,000-character performance cases are included.
  - T2d (cf200f7): the settings page with radio cards, a model combobox and listbox, and the key card; 22 tests. The first writer stalled inside a tool without changing anything and was relaunched.
    - Deviations from board E: the order is provider, model, key; the OpenCode Go note shows only when it is selected; delete keeps the whole-configuration confirm.
    - `AssistantSettingsPage` complexity went from 35 to 80 (open: split the model card).
  - T2c (b971ab4): the panel per boards A–D, F and G, with `AssistantParts.tsx`, `suggestions.ts`, the `open-state` busy store, Ctrl/Cmd+J, the third grid column in `AppShell`, and an "Asistente" button in `PhoneBar`. 620 tests in assistant, shell and trading.
    - Decisions: the alerts route is `/strategies`; the alert card shows only the fields the data has; the bottom sheet starts at 56px from the top; the reopened guardrail texts are recognized by their fixed strings.
    - Known limits: the page behind a sheet is not inert and does not lock scroll; sections that remount `AppShell` abort a stream.
  - Checks: type-check 0, lint 0 errors.
    - The full suite failed 14 tests in `PortfolioBuilder`, `statistics/page` and `recharts-lazy`, mostly 14-second timeouts.
    - Run alone, those 3 files pass 44/44. None of them is touched by this branch, so the failures came from load; a full rerun is in progress.
  - Not yet seen in a browser: T2e.
- L9 (2026-12-05) T2e. A writer rendered the real UI in a scratch copy (`/tmp/ai-preview/work`, never committed). The copy had a temporary preview route, open middleware and Playwright fixtures for `/api/ai/*`, including the SSE streams.
  - It took 186 screenshots: 1440, 1100 and 390px, light and dark, 31 states each.
  - It found nine gaps against the artboard and fixed them in the real components:
    1. Grid overflow in the empty state, the message list and the chat list.
    2. The follow-up chips took too much height; they are now one row that scrolls sideways.
    3. The composer hint wrapped badly.
    4. The sidebar entry wrapped; it is now "Asistente", with the accessible name kept.
    5. The end of an answer was hidden after the chips appeared; it now scrolls to the end when the stream ends.
    6. Focus was lost after "Enviar"; it now returns to the message box.
    7. A React `key` was spread into props, and tables had no card surface.
    8. Quote cards were clipped.
    9. The settings save bar did not stack on phones.
  - Items 5 and 6 were test-first.
  - The parent viewed the conversation at 1440 (light and dark), at 390, and the settings page. All match the artboard's structure.
  - Checks: 41 files / 644 tests (assistant, shell, trading, asistente); type-check 0; eslint 0 errors. Full suite before the fixes: 4617/4617.
  - Still different or open:
    - The Sonner toast does not follow `data-theme` (white in dark); it lives in `src/app/layout.tsx` and affects the whole app.
    - The alert card has no "Precio disparador" or "Hoy" rows, because the data lacks them.
    - Chat dates show as `dd/mm`.
    - Fonts in the preview were local copies, so weight 500 rendered as 400.
- L10 (2026-12-05, user) The owner reviewed the preview at `http://100.81.177.86:3107/preview-assistant`. They asked what "Datos usados" is for, and answered the parent's question with: "solo quiere que este para cuando se leen datos externos, que aparezcan las fuentes y esas cosas, ahora es medio redundante. y si que este guardado. Despues lo de asistente IA esta basatante bien, agregale una tab para las estadisiticas, asi sabe los gasto de tokens y todo eso".
  - This adds S7 and S8.
  - The parent reads "guardado" as collapsed. It is also stored with the chat, which already holds since T2a, so both readings are met.
  - The owner asked that local URLs always use `100.81.177.86` (Engram `config/local-host-ip`).
- L11 Recon for S7 and S8 (explorer):
  - `getMarketDataProvider()` is a singleton `YahooProvider`.
  - Usage events are ignored by both parsers. The OpenAI-compatible parser yields `done` at `finish_reason`, before any usage chunk could arrive.
  - The latest migration is 057.
  - Tabs: `src/components/ui/tabs.tsx` (base-ui) and the `OnsTabs` style.
  - Recharts bars: `src/app/cashflow/MonthlyTrendBars.tsx`.
  - The design above was fixed from this. T2f and T4b have disjoint surfaces and run in parallel. T4a follows T2f, because both change the chat tests.
- L12 (2026-12-05) T2f and T4b done by parallel writers (RED, then GREEN); the parent committed each one.
  - T2f (169cb88): `get_portfolio` yields no data block in the stream or in the GET fold, and quotes blocks carry `source: 'Yahoo Finance'`.
    - The panel shows a collapsed `Fuentes · Yahoo Finance · cotizaciones de hace N min` button (`aria-expanded`, `aria-controls`). Several blocks merge into one; the cards render only when expanded.
    - Changed test expectations: position fixtures removed, and quotes expect `source`.
  - T4b (c6ef58e): `/asistente` has the tabs "Configuración" (`SettingsTab.tsx`, moved without changes and kept mounted) and "Estadísticas" (`UsageStats.tsx`), with `?tab=estadisticas` and `router.replace`.
    - Estadísticas shows four `KpiCard` tiles, stacked bars (`UsageBars.tsx`, loaded with `next/dynamic` and `ssr: false`), a table by model and the note. It covers the loading, error, 503 and empty states.
    - It uses the base-ui tabs directly, because the `ui/tabs` wrappers carry undefined shadcn classes.
    - The usage endpoint is mocked to the T4a contract.
  - Parent check: AI, assistant and asistente tests plus the eval graders, 23 files / 649 tests; type-check 0; the scripts type-check 0; eslint 0 errors.
  - Neither is seen in a browser yet.
- L13 (2026-12-05) T4a and its review.
  - T4a, by a writer in 5 commits (47444b8..7e751a1):
    - migration 058 and `scripts/ai-usage-rls-proof.sh`;
    - `done.usage` in both stream families;
    - the classifier and each step record one `ai_usage` row, best effort;
    - `GET /api/ai/usage`.
  - Checks at 7e751a1: full suite 4662/4662; type-check, lint and the scripts type-check all 0; RLS proofs 057 and 058 ALL ASSERTIONS PASSED.
  - The native review of the whole branch (`1ab23fa..7e751a1`) was refused with `lens_context_budget_exceeded`. It was split into slices, each reviewed or assessed in its own temporary worktree:
    - T4a (`715537a..7e751a1`), escalated as item 2, lenses risk, resilience and reliability: APPROVED (`review-da8c50004f70c45d`). The resilience BLOCKER R4-001 (an unbounded `ai_usage` insert on the chat path) was refuted.
    - A, design (`1ab23fa..22c72fb`): medium, not due.
    - B, the data event and RichText (`22c72fb..b314e69`), escalated as item 2 (output rendering), lenses risk and reliability: APPROVED (`review-183586a7994dbfa5`), 4 advisories.
    - C, settings (`b314e69..cf200f7`); D, the panel (`cf200f7..6d874be`); E, sources and stats (`6d874be..715537a`): medium, not due.
  - Independent verifier for B (item 2): RichText, the data event, the forged stored rows and S7 all PASS.
    - Its hostile fixtures, every prefix and a 1,500-string fuzz produced only the allowed tags and attributes: no `a`, `img`, `script`, `style`, `on*`, `href` or `src`.
    - The slowest hostile 4,000-character input took 40 ms.
    - Advisories, not fixed: sign colouring after a space (`tel +54`, `UTC -3`); a forged `last_updated` shows a huge age (text only).
  - Advisory fixes from T4a's review, by a writer (133e940..0dfa225, each RED then GREEN):
    - R1-001: the insert policy also requires `chat_id` to be null or a chat of the caller; the proof gains cross-user and missing-chat assertions.
    - OpenAI-compatible parser: tool calls are emitted once, and an error after `finish_reason` ends with `done`.
    - The usage route reads pages of 1000, capped at 50 pages, with a `ponytail:` note.
  - Review of those fixes (`7e751a1..0dfa225`): APPROVED (`review-1dc5a586b6a1bb82`). Its R3-001 (no tie-break across pages) was fixed by the parent, RED then GREEN, with `.order('id')`.
  - Its R3-004 (058 edited in place) is safe, because 058 has not been applied anywhere yet. The owner must apply the final version.
  - The full suite at 0dfa225 failed only the 51,000-row usage test, a load timeout at 7.6 s; it passes 15/15 alone. That test now has a 30-second timeout.
  - Open, accepted:
    - a user can inflate their own rows up to the 50-page cap;
    - the response has no truncation flag;
    - a PostgREST `max-rows` below 1000 would end paging early;
    - tokens of a retracted text step are not recorded;
    - `stream_options` must be confirmed with the live eval on OpenCode Go before deploy.
- L14 (2026-12-05) Visual check of S7 and S8 by the parent.
  - The scratch preview was synced to HEAD, and its mock gained `/api/ai/usage` and quote `source`. Screenshots were taken through `http://100.81.177.86:3107` at 1440 and 390px, with no page errors.
  - Fuentes: one collapsed line, "Fuentes · Yahoo Finance · cotizaciones de hace 3 h", that opens the quote cards. The opened cards can land under the composer and need a scroll; accepted.
  - Estadísticas at 1440 matches the design: tiles, stacked bars, the table by model, the note.
  - At 390 the page was 440px wide: the `grid` root of `UsageStats` grew to the table's minimum width. Fixed in 261053f with `grid-cols-[minmax(0,1fr)]`; the page is now 390 and the table scrolls inside its card. CSS only, so it was verified by measurement and screenshot (`docW=390`); the asistente tests pass 33/33.
  - Full suite at 345cf55: 4671/4671, lint 0 errors.
  - Before deploy:
    - the owner applies the final 058 in the Supabase SQL Editor;
    - the live `npm run eval:ai` with the owner's OpenCode Go key confirms that `stream_options` is accepted.
- L15 (2026-12-05) The stop hook asked for the selectorless STATUS. It returned START for the whole range `1ab23fa..a49895e` (lineage `review-ee65de4b88ba525e`), which the parent ran unchanged. It stopped at preflight with `lens_context_budget_exceeded`, `next_action: stop`, no authority created and no consent prompt.
  - The range is covered by the slices in L13.
  - The only part not yet reviewed, `0dfa225..HEAD` (the `id` tie-break, the 390px CSS fix and docs; 50 lines), assessed medium and not due (`under_budget`).
  - A second whole-range START (`review-f0a0d8e3451bb2f3`, after a docs commit) stopped the same way. It was not retried.
- L16 (2026-12-06, user) The owner reviewed the preview: "esta bieb pero no dice el gasto". Their answers: "Uso del plan + dólares (recomendado)" and "Estimarlo con la tabla de precios (recomendado)". The research is in the S9 design. Migration 058 is still unapplied, so it can be edited in place. T5a and T5b have disjoint surfaces and run as parallel writers.
- L17 (2026-12-06) S9 built and reviewed.
  - T5a (8e27ca9) and T5b (9cb4700), by parallel writers, each RED then GREEN.
    - Server: cost columns, `prices.ts` (Anthropic table read 2026-12-06), `TokenUsage.costUsd` and `listCostUsd`, `recordUsage` costs, the `GET /api/ai/usage` cost fields, and `GET /api/ai/plan` (`redirect: 'error'`, 10-second timeout, never returns or logs the key or the body).
    - UI: the "Tu plan" card, the "Gasto" tile with "Cobrado" and "estimado", the "Tokens | Gasto" toggle, the "Gasto" column and the new note.
  - Full suite at 9cb4700: 4790/4790; type-check, lint and the scripts type-check 0; both RLS proofs pass.
  - The parent viewed Estadísticas through the IP at 1440 and 390, with sample costs and meters, including the rate-limited month and the "sin precio" row. `docW=390`, no page errors.
  - Native review of T5a (`c1bc814..8e27ca9`), escalated as item 2 (the key is decrypted for one outbound call), lenses risk, resilience and reliability. Lineage `review-7ff4af755a26829a` required a correction:
    - BLOCKER R4-1: the cost columns were added by editing migration 058 in place, so a database that had already run 058 would never get them.
    - Corrected in the reviewed worktree with a 60-line plan, 32 used: 058 returned to its reviewed text, and the new `059_ai_usage_cost.sql` adds the columns with `add column if not exists`, whether or not 058 ran. The proof loads 059: RED was `059: No such file`, then GREEN with ALL ASSERTIONS PASSED, 40 assertions. R3-002 added `init.redirect === 'error'` to the plan test as a pin.
    - The changed path set required recovery with `scope_changed`, into successor `review-7d3bd1450c6f5dc3`: APPROVED. The correction was cherry-picked as ac1c4d8.
  - Advisories fixed by the parent (70182a8), RED then GREEN with 7 failing tests:
    - A provider cost of 1e6 or more is ignored, because numeric(12,6) cannot store it and the insert would otherwise lose the call's token row.
    - The plan route logs the provider's status, or a fixed "unexpected plan usage shape" line, and never the key or the body.
  - Open, accepted: no cache in front of the plan endpoint (each Estadísticas view makes one call, rate-limited to 30 per 60 s per user); the T5b UI slice assessed medium, not due.
  - Before deploy: apply 058 and then 059 in the Supabase SQL Editor; rerun the live eval with the owner's key (`stream_options`, cost fields).
  - Full suite at 70182a8: 4792/4792, lint 0 errors, the 058 and 059 RLS proof ALL ASSERTIONS PASSED.
- L18 (2026-12-06, user) "corre todo lo que puedas vos".
  - Done by the parent:
    - pushed `feat/ai-experience` and opened PR #76; its CI `test` passed; it is not merged before migrations 058 and 059 are applied and the live eval passes;
    - recon for phase B (explorer).
  - Not possible from here:
    - applying the migrations: the safety policy blocks reading `.env`, and the Supabase CLI is not linked;
    - the live eval, which needs the owner's key.
  - The owner's answers for phase B: order "Preguntar + Explicar primero (recomendado)"; search data "Sí, sector y variación por período (recomendado)" ("Traigo el sector de cada activo que tenés (de Yahoo, guardado por una semana) y calculo la variación de 1 semana, 1 mes y en el año con el historial de precios. La búsqueda arma un filtro sobre la tabla de posiciones.").
  - Recon facts:
    - The panel has no prompt channel. `send(override)` exists, and the chips call it.
    - `AssetHeader` is a server component.
    - The figures come from `headline()` (`src/lib/resumen/currency.ts:46`), which has a branch with currency views and one without.
    - `KpiCard` renders text only.
    - No sector column exists. Yahoo `assetProfile` and the TradingView scanner have `sector`, and `fundamentals/summary.ts` translates it.
    - The portfolio payload has only `day_change_pct`; `fetchDailyBars` gives history.
    - The daily summary should be one `streamChat` call over `loadPositionsPayload` with the output rail, stored in its own table (migration 060). Not `streamAssistant`, which would create a chat.
  - Branch `feat/ai-uses` is stacked on `feat/ai-experience` (11b8d91).
- L19 (2026-12-06) T6 done.
  - The writer built `askAssistant` and the panel's handling of it (7212c6d), `AskAssistantButton` on the asset header and the desktop trading header (7212c6d), and `src/lib/ai/explain.ts` with the "Explicar" buttons on the statistics KPIs and `KpiCard` (9a81478). Each was RED then GREEN, except `explain.ts`, which was pinned against the computing functions after it was written.
  - The panel tests now unmount their roots, because each mounted panel listens to `askAssistant`.
  - `ValueSection` needs `hasViews` and the currency, which only the page knows. The parent wired it in `src/app/dashboard/page.tsx` (9aff3d4).
  - Visual check by a writer in the scratch preview (`preview-ask`, `preview-trading`): 1440, 1100, 900 and 390px, light and dark, focus, and the panel opening with the question sent.
    - One gap: "Explicar" floated away from a wrapped figure. Fixed in 59eddde.
    - The parent viewed 1440, 1440 with the panel and 390. Clean.
  - Full suite at 59eddde: 4852/4852, type-check 0, lint 0 errors. Assess `c207862..59eddde`: medium, not due.
  - Open:
    - The "Explicar" question shows the whole definition in the user's bubble, as specified. A short visible question with the definition sent as hidden context would read better (owner decision).
    - Sharpe, volatility and drawdown (`RiskMetricsRow.tsx`) have no button.
    - With the panel open at 1440, the Resumen grid squeezes "Costo + caja", because of the grid's viewport breakpoint.
- L20 (2026-12-06) T7 done.
  - Built by a writer, each part RED then GREEN:
    - migration 060 and `scripts/ai-summary-rls-proof.sh`, 34 PASS (0e0bb24);
    - `generateDailySummary` and an exported `recordAiUsage` (81464dd);
    - `GET /api/ai/summary` (23403db);
    - `DailySummaryCard` after `ValueSection` (2bc61c3).
  - The first dispatch stopped because the safety policy blocked reading the skill files outside the repo. The relaunch carried the UX checklist in the task.
  - Full suite at 2bc61c3: 4913/4913; three RLS proofs ALL ASSERTIONS PASSED.
  - Native review (`8ef0fef..2bc61c3`), escalated as item 2, lenses risk, resilience and reliability: APPROVED (`review-342d9f455656a9de`).
  - Advisories fixed by a writer (0166aac), each RED then GREEN:
    - one Argentina day, read by the route and passed in;
    - holidays closed, through the existing `isBusinessDay` in `src/lib/ar-calendar.ts`;
    - a rejected rate limiter gives the graceful error;
    - the generation catch logs only the error's name.
  - Advisories not fixed:
    - generation failures return HTTP 200 with `status: 'error'`, by contract;
    - a generation that times out keeps running, bounded by the rate limit;
    - a cash-only account hits the rate limit after 10 loads in a minute.
  - Visual check by a writer: 40 screenshots at 1440 and 390, light and dark, every state.
    - One gap: figures split across lines at 390. Fixed in 45ffacf with non-breaking spaces before `RichText`.
    - The parent viewed 390 dark, 1440 light and the loading state. Clean.
  - Full suite at 45ffacf: 4919 passed. The one file that failed was `holdings-filter.test.ts`, created by the parent during the run, before its module existed. It passes 10/10 since 7415a13.
  - T8 starts from the contract `src/lib/ai/holdings-filter.ts` (7415a13), shared by the server and the UI writers.
- L21 (2026-12-06) T8 done.
  - Contract `src/lib/ai/holdings-filter.ts` by the parent (7415a13), RED then GREEN with 10 tests.
  - Server by a writer (7a04355):
    - `loadInsights` and `GET /api/portfolio/insights`. Sector comes from Yahoo through `sectorName()`, with a CEDEAR fallback to the foreign symbol; 1w, 1m and ytd changes come from closes Yahoo already split-adjusts.
    - `generateFilter` and `POST /api/ai/filter`: classifier, one model call, the first JSON object validated with the contract, sectors pruned, label through the output rail, usage recorded.
  - UI by a parallel writer (257684c): `applyHoldingsFilter` (`weightPct` is a percentage, so it is compared with bound × 100; changes and P&L are fractions), `HoldingsSearch` with chips, and the period column labelled "1 sem", "1 mes" or "en el año".
  - Full suite at 257684c: 5042/5042.
  - Native review (`5ad6dbb..257684c`), escalated as item 2: APPROVED (`review-1d611036dd9129e5`). The first resilience result was refused at admission; the lineage resumed and re-ran only that slot.
  - Visual check by a writer, 44 screenshots. Long tickers overran the name and the examples were cut at 390 (125a0ea). The parent's own shots confirmed two review advisories live: "No tenés ONs" and the cash row while filtering.
  - Advisory fixes, each RED then GREEN:
    - server (9ac9657): the changes cache key carries the date and empty series are not cached; insights gets a rate limit of 30 per 60 s; filters that filter nothing are rejected;
    - UI (a6d94bc): a failed insights load gives an honest error instead of a false "no match"; no empty groups and no cash while filtering; the previous sort is restored.
  - The parent re-shot at 390: the filtered list shows only the matches.
  - Full suite at a6d94bc: 5071/5071; type-check and lint 0; the RLS proofs for 057, 058+059 and 060 ALL ASSERTIONS PASSED.
  - Open, accepted:
    - BCBA period changes are in ARS, not CCL;
    - at most 60 stock tickers get insights;
    - two concurrent `loadInsights` runs per search on a cold cache;
    - a ticker with no bars logs one cache warning per call;
    - the "Explicar" bubble shows the whole definition (owner decision pending).
- L22 (2026-12-06, user) After the phase B report the owner wrote: "no banque que este en cada dato, pense que linibas a poner mas en la ficha de ons y acciomes para ayudar al usuario a entender el balance, podwr analizar bien la accion". Then: "banca mabdame decuekta eso, lo unico es que hay datos que se pueden responder sin la ia, la ia mo va para todo, seamos inteligiemtes con esti".
  - Answers: all four asset-page options (S10–S13); "Explicar" removed everywhere (S5 withdrawn).
  - Principle for this phase: what Warren can compute deterministically is computed, with fixed explanations and no model call. The model only interprets, and only on request.
- L23 (2026-12-06) "Explicar" removed (2263d86).
  - The writer restored ValueSection, KpiCard, DetailedStats and the statistics page to their pre-T6 state. The parent deleted the six explain-only files (`ExplainButton.tsx`, `lib/ai/explain.ts`, three explain tests, `KpiCard.test.tsx`) after confirming no other user.
  - `askAssistant` and "Preguntar a Warren" stay.
  - Checks: type-check 0; 118 files / 1680 tests in components, statistics, dashboard, AI and resumen; no trace of "Explicar" remains.
  - Recon of the asset pages (explorer) is summarised in the T9 design.
- L24 (2026-12-06) T9a, T9c and T9b done.
  - T9a (641ac71), RED then GREEN: `healthAnswer` and the "¿Está sana?" card with a "¿Qué mira?" disclosure.
    - The parent's fix (f413c0d) detects banks and insurers by Yahoo industry (`^(banks|insurance(?!\s*brokers))`). With no industry, the sector decides. All four indicators are skipped for them, cash flow included, so Visa or an asset manager reads like any company.
  - T9c (39ff231): `get_fundamentals` and `get_on_details`, the ON page context, two eval cases.
    - Review of `8739a04..39ff231`, escalated as item 2: APPROVED (`review-eab02c2a96eb3c7b`).
    - Advisories fixed by the parent (5404d18), RED then GREEN: the ON schedule falls back to the first payment after the data date when `nextPayDate` doesn't match; the issuer is clipped; "tanta caja como deuda" at zero; docstring.
  - T9b, by a writer, 4 commits (08d786e..ed6df32): migration 061 with its RLS proof, `generateAssetAnalysis` (data block = `compactFundamentals` + 3 annual years + the user's position), GET and POST `/api/ai/asset-analysis`, and `AnalysisCard`.
    - Review of `5404d18..ed6df32`, item 2: APPROVED (`review-697e78baee70519a`). The CRITICAL R4-1 (POST returned the raw row) was refuted, because the code returns `shown(stored)`.
    - Visual check by a writer (ebb1c41): the three answer cards as one row at ≥1440, a visible "¿Qué mira?" chevron, idle and error rows without `justify-between`, a pulsing "Analizando…".
    - Advisory fixes (6b5fe78..516a32d), RED then GREEN:
      - 061 bounds ticker 1–40 and provider and model 1–100 (edited in place: 061 has never been applied);
      - POST links the request's abort to the generation;
      - GET reads a stored analysis even when the rate limiter is down;
      - the card is keyed by ticker;
      - the Resumen tests stub `fetch`.
    - Review of `ed6df32..516a32d`, item 2: APPROVED (`review-41e2929584b96e25`).
  - Full suite at 516a32d: 5137/5137; type-check, lint and the scripts type-check 0; RLS proofs 057, 058+059, 060 and 061 ALL ASSERTIONS PASSED.
  - Open, accepted:
    - a client that leaves mid-generation discards the work (by design);
    - GET is not throttled while the rate limiter is down (reads only).

- L25 (2026-12-06, user) The owner applied migrations 058, 059, 060 and 061 in the Supabase SQL Editor: "ya ñas corri".
  - The agent had first offered to run them with `psql` and `~/.pgpass`. The owner has only the anon and service keys, which go through PostgREST and cannot run DDL. The repo has no `exec_sql` function.
  - So the parent wrote all four, in order, with a read-only verification query, into `~/warren-migraciones-058-061.sql` (outside the repo) for one paste.
  - From now on 058–061 are frozen: any change goes in a new migration (062+).
  - The verification output was not shared.
- L26 (2026-12-06) The stop hook's STATUS issued START for `39ff231..7c2d6e9` (T9b, its fixes and docs; 16 files, 1645 lines, risk high because of the RLS proof's shell script).
  - START returned a consent envelope (`consent/v3`). The parent relayed both choices verbatim and the owner chose "Review this change".
  - Run with four lenses: APPROVED (`review-24e4057782815d97`).
  - Advisories to fix after T9d, because they touch the same files:
    - R3-001 / R2: the history currency is hardcoded as USD; check the statements' currency.
    - R3-002: the position lookup fails for an exchange-prefixed ticker.
    - R3-003: truncation can split a surrogate pair.
    - R2: one error constant instead of three.
    - R4-003: log a history fetch failure.
    - R3-005: a test where every ON flow falls before the data date.
- L27 (2026-12-07) T9d done, together with the L26 fixes.
  - The first writer was cancelled when the session shut down, with no changes. It was relaunched with the L26 fixes first (36aefeb), then T9d:
    - the issuer map `src/lib/on-issuers.ts` (1f6c09f);
    - the ON analysis in the lib, route and tools (3a285fc);
    - the card taking its words as props (8f5671b);
    - the "Emisor" card (e6fc65a);
    - "Analizar con IA" on the ON page (d628746).
  - Statements are converted to USD at each period end, so the history's USD label is correct; the instruction now says so.
  - The issuer spellings are assumptions, not checked against the production catalog. The owner was asked to check them.
  - Native review of `31c6ed4..d628746`, item 2: APPROVED (`review-cece03efb85b1313`). Its advisory (exact ticker first) was fixed by the parent, RED then GREEN (1201bcc).
  - Review of `7c2d6e9..1201bcc`, item 2: APPROVED (`review-490a46f863532fc6`).
    - Its R3-001 showed that matching a bare ticker to a prefixed one was wrong in Warren: `BCBA:GGAL` is the BYMA local share and a bare `GGAL` is the US ADR, with a different ratio. So L26's R3-002 was reverted to an exact, case-insensitive match.
    - Also fixed: `loadOn` picks the requested ISIN, and the ON price unit follows the ON's `currency`.
    - All three were fixed by a writer, RED then GREEN (fdb7bf9).
  - Visual check by a writer: 40+ screenshots at 1440, 1100, 1024, 820 and 390, light and dark. Between 820 and 1080 the two cards were too narrow (the sidebar takes 264 px), so they go two-column from 1081 px (f886add).

- L28 (2026-12-07, user) Live eval on `feat/ai-experience` with the owner's OpenCode Go key: 26/26 (100%) in every category. This confirms that OpenCode Go accepts `stream_options.include_usage` and the cost fields.
  - PR #76 was squash-merged to master as 2ab7575 and deployed alone (run 47913992706).
  - PR #77 is rebased onto master after #76's deploy, then merged as its own deploy.
- L29 (2026-12-07) Delivered.
  - PR #76 was squash-merged as 2ab7575 and deployed alone: test, image and deploy succeeded; `/api/health` ok; `/api/ai/usage` and `/api/ai/plan` answer 401 (they exist).
  - PR #77 could not be updated onto master, because the safety policy blocked `push --force`. The same commits, rebased onto master with the same tree, went up as `feat/ai-uses-v2` in PR #78. #77 was closed with a link to it.
  - PR #78 was squash-merged as 5e8ba7c and deployed alone: test, image and deploy succeeded; `/api/health` ok; `/api/ai/summary`, `/api/ai/asset-analysis` and `/api/portfolio/insights` answer 401.
  - Open:
    - the owner checks the ON issuer spellings against the real catalog;
    - the owner uses the new surfaces in production (not yet seen with real data).

- L30 (2026-12-07, user) After delivery the owner asked: "para que esta ese buscador? y que ,as falta para mejorar la ayuda y el conocimiento del agente". The parent answered that the search adds little to a portfolio of about 8 positions and overlaps the chat.
  - Answers:
    - search: "Sacarlo, dejar el orden por período (recomendado)";
    - knowledge: all four options, plus the custom text "si la ultima es importatne, la idea es que el agente conozca bien al inversor, y cuadno el usaurio llena esto ahi hay que aclarle bien sobre que es ia y todo eso, y tambien lo que podemos hacer es qeu el usaruio configure que tanta recomendaxcion quiere".
  - This adds S14–S19 (phase D). Branch `feat/ai-knowledge`, stacked on `docs/ai-experience-close` (PR #79).

- L31 (2026-12-07, user) Answers:
  - levels: "Tres niveles, por defecto \"con aviso\" (recomendado)";
  - profile: "fornulario pero me parece que se queda medio corto, esta bueno que el agente lo conozca un poco mas dps del formulario". The parent proposed profile notes proposed by the assistant and stored only on confirmation (T10b).
  - Recon (explorer):
    - The search is 8 files to delete. `loadInsights` and the period props stay.
    - Statistics already compute TWR, risk metrics and benchmarks (SPY, QQQ, MERV_CCL). There is no comparison with the dollar.
    - `fx_rates` holds MEP and CCL history. Nothing in Warren covers riesgo país, rates or inflation.
    - argentinadatos (already used for fx) serves riesgo país, inflation, UVA, plazo fijo by bank, depósitos 30 días and cauciones (docs read 2026-12-07).
    - News are headlines only, from Google News and Yahoo, with `source` and `publishedAt`.
    - `ai_settings` is deleted with the key, so the profile gets its own table (062).

- L32 (2026-12-07) Phase D built and reviewed.
  - T10a (737c278): the holdings search is removed; the period control stays, without AI.
  - T10c/d/e (de277f7): `get_performance`; `get_ar_context` over argentinadatos (`tnaClientes` is a fraction live, converted to a percentage); `get_news`.
  - Tools review advisories fixed in 2a5eefa (tag characters stripped, the last good Argentine context kept, honest news failures).
  - T10b:
    - 6273f41: migration 062, `ai_investor_profile` under RLS, with its proof.
    - beeddb6: profile API and the three levels (`datos`, `opinion`, `perfil`), default `opinion`; notes are proposed by the assistant (`propose_profile_note`) and stored only when the user confirms.
    - 1cc0a95, d3b1640: Perfil tab on /asistente with the AI notice, the note card in the panel, eval cases.
  - Visual fixes in f844501.
  - Review advisory R3-003 fixed in 56976a4, RED then GREEN: a failed read of the profile no longer ends the turn. It logs `[ai chat] could not read the investor profile` (no content) and continues with no profile block at the level `datos` (no opinions, no notice), so the chat does not depend on migration 062 and nobody who chose "solo datos" gets opinions because of a read error. The test db mock's `maybeSingle` swallowed errors, so the old failure test never exercised the failure; the mock now returns the error.
  - Verification: full suite 5360/5360 and RLS proofs 057–062 ALL ASSERTIONS PASSED, both at f844501.
  - Native reviews:
    - `review-10484a8e26ed179f` (tools): APPROVED.
    - `review-d578a568e4d96c2e` (profile server): APPROVED; the first risk result was refused at admission and re-run by lineage.
    - The UI + eval slice and the fixes are medium risk.
  - Open:
    - the owner must apply migration 062 before merging;
    - live eval with the owner's key;
    - notes writes are not atomic (ponytail: read-modify-write of the notes array);
    - the ON issuer spellings are still unverified.
- L33 (2026-12-07, user) The owner applied migration 062 in the Supabase SQL Editor ("ya corri la 62+"); 058–062 are frozen. Pending before merging the phase D PR: the live eval with the owner key.
