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

Every new use keeps the guardrails (`odd/tasks/ai-guardrails.md`): user-typed text goes through the classifier, and every model answer goes through the output rail. Each phase-B use adds its cases to `npm run eval:ai`.

## Tasks

| ID | Specs | Route | Status | Evidence |
|----|-------|-------|--------|----------|
| T0 | S1 | writer: design system sync (`design/system.md`, `design/system.html`) | pending | |
| T1 | S1, S2 | design directions (`design/ai-assistant-ui/`), owner picks one | pending | |
| T2 | S1, S2 | implement the chosen direction + rich answers; browser screenshots | pending | |
| T3 | S3–S6 | phase B: plan each use (design + spec details) after T2 ships | pending | |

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
