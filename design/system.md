# Warren design system

Synced read-only from the project sources on branch `feat/ai-experience`. Only values found in those sources are recorded. Warren ships a **light** theme (`:root`) and a **dark** theme (`:root[data-theme="dark"]`, also applied by `@media (prefers-color-scheme: dark)` on `:root:not([data-theme="light"])`; the user chooses Claro / Oscuro / Auto in `src/components/shell/ThemeSwitch.tsx`). Tailwind maps the tokens in `tailwind.config.js` (`bg-surface`, `text-ink-2`, `border-line`, `text-ok`...).

Sources read: `src/app/globals.css`, `tailwind.config.js`, `src/components/charts/tokens.ts`, `src/components/ui/*` (button, dialog, popover, select, input, tabs, KpiCard, InlineConfirm, InfoLine, PriceAge), `src/components/shell/AppShell.tsx`, `nav.ts`, `ThemeSwitch.tsx`. Also read for fonts and table rules: `src/app/layout.tsx` (font declarations) and `src/components/resumen/HoldingsTable.tsx` (table markup). `src/lib/agent-tokens.ts` holds authentication tokens, not visual tokens, and is excluded.

## Colors (light)

| Token | Value | Usage | Source |
|---|---|---|---|
| `--bg` | `#faf9f7` | Surfaces: Page canvas (body background, Tailwind `canvas`, sticky header, table sticky column) | `src/app/globals.css` |
| `--sidebar` | `#f2f0ec` | Surfaces: App-shell sidebar background | `src/app/globals.css` |
| `--surface` | `#ffffff` | Surfaces: Cards, dialogs, popovers, toasts, search box, active nav item, outline button | `src/app/globals.css` |
| `--surface-2` | `#f0eee9` | Surfaces: Secondary button, dialog footer, theme-switch track | `src/app/globals.css` |
| `--hover` | `#eae7e1` | Surfaces: Hover fill of ghost/outline buttons, nav links, table rows, chart cursor | `src/app/globals.css` |
| `--line` | `#e4e1db` | Lines: Default borders and dividers (cards, dialogs, table rows, sidebar edge) | `src/app/globals.css` |
| `--line-strong` | `#8f887e` | Lines: Outline-button border, table header rule, hover border of search box, scrollbar hover | `src/app/globals.css` |
| `--ink` | `#1c1a17` | Text: Primary text | `src/app/globals.css` |
| `--ink-2` | `#57514a` | Text: Secondary text, nav links, ghost button text | `src/app/globals.css` |
| `--ink-3` | `#6e675f` | Text: Labels, captions, axis ticks, table headers, placeholder-like text | `src/app/globals.css` |
| `--accent` | `#0b6b64` | Accent: Active nav indicator bar | `src/app/globals.css` |
| `--accent-ink` | `#0a5f59` | Accent: Link-variant button text | `src/app/globals.css` |
| `--accent-soft` | `#e2efed` | Accent: Soft accent fill (declared; no usage in the sources read) | `src/app/globals.css` |
| `--on-accent` | `#ffffff` | Accent: Text on `--accent` (declared; no usage in the sources read) | `src/app/globals.css` |
| `--ring` | `#0b6b64` | Accent: Focus ring (`:focus-visible` outline 2px, offset 2px) | `src/app/globals.css` |
| `--primary` | `#1c1a17` | Primary: Default button background | `src/app/globals.css` |
| `--primary-hover` | `#34312c` | Primary: Default button hover background | `src/app/globals.css` |
| `--on-primary` | `#faf9f7` | Primary: Text on the default button | `src/app/globals.css` |
| `--danger` | `#a8281c` | Status: Negative / loss text, errors, destructive confirm text | `src/app/globals.css` |
| `--danger-soft` | `#f9e8e5` | Status: Destructive button background | `src/app/globals.css` |
| `--danger-dot` | `#c8382a` | Status: Loss color in charts (`LOSS` in charts/tokens.ts) | `src/app/globals.css` |
| `--warn` | `#7f5200` | Status: Warning text (KpiCard tone `warn`) | `src/app/globals.css` |
| `--warn-soft` | `#f7eedb` | Status: Warning fill | `src/app/globals.css` |
| `--warn-dot` | `#c98a12` | Status: Warning dot (PriceAge) | `src/app/globals.css` |
| `--info` | `#1d4f8c` | Status: Info text | `src/app/globals.css` |
| `--info-soft` | `#e5edf7` | Status: Info fill | `src/app/globals.css` |
| `--info-dot` | `#3b72b8` | Status: Info dot | `src/app/globals.css` |
| `--ok` | `#2a6630` | Status: Positive / gain text (KpiCard tone `ok`, table P&L) | `src/app/globals.css` |
| `--ok-soft` | `#e4efe2` | Status: Positive fill | `src/app/globals.css` |
| `--ok-dot` | `#3f8c45` | Status: Gain color in charts (`GAIN` in charts/tokens.ts) | `src/app/globals.css` |
| `--neutral` | `#57514a` | Status: Neutral text | `src/app/globals.css` |
| `--neutral-soft` | `#ece9e3` | Status: Neutral fill | `src/app/globals.css` |
| `--neutral-dot` | `#8f887e` | Status: Neutral dot | `src/app/globals.css` |
| `--series-1` | `#2a78d6` | Chart series: Categorical chart series 1 (fixed order, validated for color-vision deficiency) | `src/app/globals.css` |
| `--series-2` | `#eb6834` | Chart series: Categorical chart series 2 | `src/app/globals.css` |
| `--series-3` | `#1baf7a` | Chart series: Categorical chart series 3 | `src/app/globals.css` |

## Colors (dark)

| Token | Value | Usage | Source |
|---|---|---|---|
| `--bg` | `#161513` | Surfaces: Page canvas (body background, Tailwind `canvas`, sticky header, table sticky column) | `src/app/globals.css` |
| `--sidebar` | `#1c1b18` | Surfaces: App-shell sidebar background | `src/app/globals.css` |
| `--surface` | `#1f1d1a` | Surfaces: Cards, dialogs, popovers, toasts, search box, active nav item, outline button | `src/app/globals.css` |
| `--surface-2` | `#252320` | Surfaces: Secondary button, dialog footer, theme-switch track | `src/app/globals.css` |
| `--hover` | `#2b2925` | Surfaces: Hover fill of ghost/outline buttons, nav links, table rows, chart cursor | `src/app/globals.css` |
| `--line` | `#2f2d29` | Lines: Default borders and dividers (cards, dialogs, table rows, sidebar edge) | `src/app/globals.css` |
| `--line-strong` | `#7a746b` | Lines: Outline-button border, table header rule, hover border of search box, scrollbar hover | `src/app/globals.css` |
| `--ink` | `#ece9e4` | Text: Primary text | `src/app/globals.css` |
| `--ink-2` | `#b6b0a7` | Text: Secondary text, nav links, ghost button text | `src/app/globals.css` |
| `--ink-3` | `#9a948b` | Text: Labels, captions, axis ticks, table headers, placeholder-like text | `src/app/globals.css` |
| `--accent` | `#4fb8ac` | Accent: Active nav indicator bar | `src/app/globals.css` |
| `--accent-ink` | `#6ccabf` | Accent: Link-variant button text | `src/app/globals.css` |
| `--accent-soft` | `#16302d` | Accent: Soft accent fill (declared; no usage in the sources read) | `src/app/globals.css` |
| `--on-accent` | `#0e1514` | Accent: Text on `--accent` (declared; no usage in the sources read) | `src/app/globals.css` |
| `--ring` | `#6ccabf` | Accent: Focus ring (`:focus-visible` outline 2px, offset 2px) | `src/app/globals.css` |
| `--primary` | `#ece9e4` | Primary: Default button background | `src/app/globals.css` |
| `--primary-hover` | `#d6d2cb` | Primary: Default button hover background | `src/app/globals.css` |
| `--on-primary` | `#161513` | Primary: Text on the default button | `src/app/globals.css` |
| `--danger` | `#f2948a` | Status: Negative / loss text, errors, destructive confirm text | `src/app/globals.css` |
| `--danger-soft` | `#3a1d19` | Status: Destructive button background | `src/app/globals.css` |
| `--danger-dot` | `#e5675a` | Status: Loss color in charts (`LOSS` in charts/tokens.ts) | `src/app/globals.css` |
| `--warn` | `#e6b65c` | Status: Warning text (KpiCard tone `warn`) | `src/app/globals.css` |
| `--warn-soft` | `#33290f` | Status: Warning fill | `src/app/globals.css` |
| `--warn-dot` | `#d39a2b` | Status: Warning dot (PriceAge) | `src/app/globals.css` |
| `--info` | `#92b8ec` | Status: Info text | `src/app/globals.css` |
| `--info-soft` | `#182639` | Status: Info fill | `src/app/globals.css` |
| `--info-dot` | `#5b8fd4` | Status: Info dot | `src/app/globals.css` |
| `--ok` | `#8fcb8c` | Status: Positive / gain text (KpiCard tone `ok`, table P&L) | `src/app/globals.css` |
| `--ok-soft` | `#182a1a` | Status: Positive fill | `src/app/globals.css` |
| `--ok-dot` | `#5aa65f` | Status: Gain color in charts (`GAIN` in charts/tokens.ts) | `src/app/globals.css` |
| `--neutral` | `#b6b0a7` | Status: Neutral text | `src/app/globals.css` |
| `--neutral-soft` | `#2a2825` | Status: Neutral fill | `src/app/globals.css` |
| `--neutral-dot` | `#7a746b` | Status: Neutral dot | `src/app/globals.css` |
| `--series-1` | `#3987e5` | Chart series: Categorical chart series 1 (fixed order, validated for color-vision deficiency) | `src/app/globals.css` |
| `--series-2` | `#d95926` | Chart series: Categorical chart series 2 | `src/app/globals.css` |
| `--series-3` | `#199e70` | Chart series: Categorical chart series 3 | `src/app/globals.css` |

## Legacy palette

Hard-coded in `tailwind.config.js` (not themed, not tokens of the new system); they back the old `.glass`, `.btn-primary`, `.tag-*` classes in `src/app/globals.css` that unredesigned pages still use. Do not use in new work.

| Token | Value | Usage | Source |
|---|---|---|---|
| `--amber` | `#f59e0b` | Legacy palette: `.btn-primary`, glow; stays until every page is redesigned | `src/app/globals.css` |
| `--emerald` | `#10b981` | Legacy palette: `.tag-positive` | `src/app/globals.css` |
| `--rose` | `#f43f5e` | Legacy palette: `.tag-negative` | `src/app/globals.css` |
| `--sky` | `#38bdf8` | Legacy palette (no component class in globals.css) | `src/app/globals.css` |

## Shadows

| Token | Value | Usage | Source |
|---|---|---|---|
| `--shadow-pop (light)` | `0 1px 2px rgb(28 26 23 / 0.06), 0 8px 24px -6px rgb(28 26 23 / 0.16)` | Dialogs, popovers, tooltips, chart tooltip (`shadow-pop`) | `src/app/globals.css` |
| `--shadow-pop (dark)` | `0 1px 2px rgb(0 0 0 / 0.4), 0 8px 24px -6px rgb(0 0 0 / 0.6)` | Dialogs, popovers, tooltips, chart tooltip (`shadow-pop`) | `src/app/globals.css` |
| `--shadow-toast (light)` | `0 2px 4px rgb(28 26 23 / 0.08), 0 12px 32px -8px rgb(28 26 23 / 0.24)` | Toasts, phone drawer (`shadow-toast`) | `src/app/globals.css` |
| `--shadow-toast (dark)` | `0 2px 4px rgb(0 0 0 / 0.4), 0 12px 32px -8px rgb(0 0 0 / 0.7)` | Toasts, phone drawer (`shadow-toast`) | `src/app/globals.css` |

## Fonts

| Token | Value | Usage | Source |
|---|---|---|---|
| `--font-sans` | `IBM Plex Sans` (400, 500, 600) → `system-ui, sans-serif` | Body, UI, `font-sans` / `font-display` | `src/app/layout.tsx`, `tailwind.config.js` |
| `--font-mono` | `IBM Plex Mono` (400, 500) → `monospace` | `font-mono`: shortcuts (`kbd`), legacy inputs | `src/app/layout.tsx`, `tailwind.config.js` |
| `--font-serif` | `Newsreader` (400, 500) → `Georgia, serif` | Brand wordmark "Warren" only | `src/app/layout.tsx`, `tailwind.config.js` |

## Typography scale (observed)

Body: `font: 400 0.875rem / 1.5 var(--font-sans)`, `font-feature-settings: "tnum" 1, "zero" 0` (tabular numbers everywhere), antialiased (`globals.css`). Sizes are Tailwind defaults (`text-xs` 12px, `text-sm` 14px, `text-base` 16px, `text-xl` 20px) plus the arbitrary 13px.

| Role | Classes | Where | Source |
|---|---|---|---|
| Wordmark | `font-serif text-xl font-medium leading-none tracking-[-0.01em]` | Sidebar and phone header | `src/components/shell/AppShell.tsx` |
| Dialog title | `text-base font-semibold leading-tight` | Dialog | `src/components/ui/dialog.tsx` |
| Figure value | `text-base font-medium tabular-nums` | KpiCard value | `src/components/ui/KpiCard.tsx` |
| Body / control | `text-sm` (14px) | Buttons, nav, dialog body, table cells | `button.tsx`, `AppShell.tsx`, `HoldingsTable.tsx` |
| Label / caption | `text-[13px] text-ink-3` | KpiCard label, table headers, small buttons, theme switch | `KpiCard.tsx`, `HoldingsTable.tsx`, `ThemeSwitch.tsx` |
| Section title | `text-xs font-medium uppercase tracking-[0.06em] text-ink-3` | Sidebar section, table row group | `AppShell.tsx`, `HoldingsTable.tsx` |
| Small | `text-xs` (12px) | `kbd`, tooltip (`font-medium`), xs button | `AppShell.tsx`, `button.tsx` |
| Chart axis | `fontSize 11`, fill `var(--ink-3)` | Recharts ticks; tooltip 13 | `src/components/charts/tokens.ts` |

Touch: on `(pointer: coarse)` every input, select and textarea is 16px (`globals.css`).

## Spacing, layout and radius

Tailwind default 4px scale (`tailwind.config.js` does not override `spacing`, `borderRadius` or `fontSize`). Values in use:

| Token | Value | Usage | Source |
|---|---|---|---|
| spacing | `p-5` (20px) | Dialog padding; legacy kpi-card | `dialog.tsx` |
| spacing | `px-3 py-4`, `gap-5` | Sidebar padding and section gap | `AppShell.tsx` |
| spacing | `py-2.5 pr-3` | Table cell | `HoldingsTable.tsx` |
| spacing | `gap-2` / `gap-1.5` / `gap-px` | Dialog footer, button icon gap, nav list | `dialog.tsx`, `button.tsx`, `AppShell.tsx` |
| layout | `264px` / `64px` | Sidebar full / icon-only width | `AppShell.tsx` |
| layout | `820px` | Breakpoint: below it a phone drawer + header (`max-[819px]`), min touch target `min-h-11` (44px) | `AppShell.tsx`, `button.tsx` |
| layout | `1440px` | Wide breakpoint of the Resumen grid | `globals.css` |
| radius | `rounded` (4px) | Buttons | `button.tsx` |
| radius | `rounded-md` (6px) | Cards/dialogs/popovers, nav links, search, tooltip, chart tooltip (`borderRadius: 6`) | `dialog.tsx`, `popover.tsx`, `AppShell.tsx`, `charts/tokens.ts` |
| radius | `rounded-lg` (8px) | Toasts, input/select/tabs shells | `layout.tsx`, `input.tsx`, `select.tsx`, `tabs.tsx` |
| radius | `rounded-full` | Status dots, icon buttons | `PriceAge.tsx`, `InfoLine.tsx` |

## Motion

| Token | Value | Usage | Source |
|---|---|---|---|
| `prefers-reduced-motion` | animation/transition `0.01ms !important` | Respected globally | `src/app/globals.css` |
| drawer | `transition-transform duration-300` | Phone nav drawer and scrim | `AppShell.tsx` |
| `focus-visible` | `outline: 2px solid var(--ring); outline-offset: 2px` | Every focusable element | `src/app/globals.css` |

## Component rules

- **Card / panel**: no dedicated Card primitive. The surface convention (dialog, popover, toast) is `bg-surface`, `border border-line`, `rounded-md` (toast `rounded-lg`), shadow `--shadow-pop` only when floating; in-page blocks are flat. Dialog padding `p-5`, content `gap-4`, `text-sm text-ink`. Sources: `dialog.tsx`, `popover.tsx`.
- **Figures (KpiCard)**: `<dt>` label `13px ink-3`, `<dd>` value `16px medium tabular-nums`; tone `ok` (gain), `danger` (loss), `warn`, `neutral` (ink), `muted` (ink-3). Values carry their sign (`+`, `−`) so color is never the only cue. Source: `KpiCard.tsx`.
- **Gain / loss (P&L)**: positive `text-ok` (`--ok`), negative `text-danger` (`--danger`), zero neutral, unknown `text-ink-3`; charts use `--ok-dot` (GAIN) and `--danger-dot` (LOSS). Numbers: `es-AR` format, `+1.234,56` / `−1.234,56` (true minus), percentages `+12,34 %`. Sources: `HoldingsTable.tsx`, `charts/tokens.ts`, `src/lib/utils.ts` (`formatNumber`).
- **Buttons** (`button.tsx`, `rounded`, `text-sm font-medium`, disabled `opacity-50`, focus outline `--ring`): `default` `bg-primary text-primary-on` hover `primary-hover`; `outline` `border-line-strong bg-surface text-ink` hover `bg-hover`; `secondary` `bg-surface-2`; `ghost` `text-ink-2` hover `bg-hover text-ink`; `destructive` `bg-danger-soft text-danger`; `link` `text-accent-ink` underline on hover. Sizes: `xs` 24px, `sm` 32px (13px text), `default` 36px, `lg` 40px, icon 24/32/36/40px; every button is `min-h-11` (44px) below 820px.
- **Input / select / tabs**: shells in `input.tsx`, `select.tsx`, `tabs.tsx` are shadcn-style and use class names not defined in this system (`border-input`, `text-muted-foreground`, `bg-popover`, `bg-muted`, `ring-foreground/10`...) (see Ambiguities). Structure: height 32px (`h-8`), `rounded-lg`, 1px border, `px-2.5`, `text-sm` (16px on touch), focus `border-ring` + 3px ring; select trigger has a chevron, listbox `rounded-lg` with `shadow-md`, item `rounded-md`. The artboard renders them with the system tokens (`line-strong` border, `surface` fill, `ring` focus).
- **Badges / chips**: no Badge primitive. The app uses status dots (`h-1.5 w-1.5 rounded-full bg-*-dot`, e.g. PriceAge) and tone text; the `*-soft` tokens are the fills for tone chips. Legacy `.tag-*` uses the legacy palette and is not part of the system.
- **Tables**: `w-full border-collapse text-sm tabular-nums`, header row `text-[13px] text-ink-3` with `border-b border-line-strong`, row `py-2.5` with `border-b border-line` (last none) and `hover:bg-hover`, numbers right-aligned, first column a sticky `<th scope="row">` on `bg-canvas`, group titles uppercase `text-xs tracking-[0.06em] text-ink-3`, wide tables scroll inside their box. Source: `HoldingsTable.tsx`.
- **Dialogs**: centered, `max-w-sm` (`sm:`), `max-w-[calc(100%-2rem)]` on phone, `max-h-[calc(100dvh-2rem)]` scrolls, `bg-black/50` overlay, ghost icon close button top right (`Cerrar` sr-only), footer `bg-surface-2 border-t border-line` with right-aligned actions (stacked reverse on phone). Source: `dialog.tsx`.
- **Sheet / side panel**: no Sheet primitive. The phone nav drawer is the pattern: fixed left, `w-[min(86vw,320px)]`, `shadow-toast`, scrim `bg-black/30` (z 25, drawer z 30), slides with `translate-x`, closes on Escape and returns focus to its opener. The assistant panel docks beside the page (`AssistantPanel`, z 25 per comment in `AppShell.tsx`). Source: `AppShell.tsx`.
- **Nav (sidebar)**: `bg-sidebar`, `border-r border-line`, links `min-h-8 rounded-md px-2 text-ink-2`, hover `bg-hover text-ink`, active `bg-surface font-medium text-ink` with a 1px `--line` ring and a 2px `--accent` bar on the left; icons lucide 16px, stroke 1.5; section titles uppercase 12px; icon-only mode 64px wide with tooltip (`bg-ink text-canvas rounded-md text-xs`). Phone: header `h-14 border-b border-line bg-canvas`, 44px icon buttons. Source: `AppShell.tsx`.
- **Toast**: `bg-surface text-ink border border-line rounded-lg shadow-toast`, title `text-sm font-medium`. Source: `src/app/layout.tsx`.
- **Scrollbars**: 4px, thumb `--line`, hover `--line-strong`. Source: `globals.css`.

## Ambiguities

- `input.tsx`, `select.tsx`, `tabs.tsx` still use shadcn token names (`border-input`, `bg-input`, `text-muted-foreground`, `bg-popover`, `bg-muted`, `bg-background`, `text-foreground`, `border-destructive`, `ring-foreground`) that `tailwind.config.js` does not define; `button.tsx` says so explicitly. The artboard shows their intent with Warren tokens.
- No Card, Badge or Sheet primitive exists; those rules are derived from dialog/popover/toast, the status tokens and the nav drawer.
- `--accent-soft` and `--on-accent` are declared but not used in the sources read.
- The legacy navy/amber palette and `.glass` classes coexist with the tokens until every page is redesigned.
