# warren CLI

Read-only command line access to your Warren portfolio: summary, positions, quotes, transactions and price alerts, as JSON. Built for AI agents, usable by humans. Node ≥ 18.3, no dependencies.

## Install

From the repository root:

```sh
npm install -g ./cli     # puts `warren` on your PATH
# or run it without installing
node cli/bin/warren.mjs --help
```

## Setup

| Variable | Required | Default |
|----------|----------|---------|
| `WARREN_TOKEN` | yes | — |
| `WARREN_URL` | no | `https://warren.fratellipastas.com` |

Create a token in the app's **Agentes de IA** page. The value is shown once; copy it then. Tokens are **read-only**: they can read your portfolio but never change it. Revoke a token from the same page, and it stops working within a minute.

```sh
export WARREN_TOKEN=wpt_...
```

## Commands

| Command | Endpoint | Prints |
|---------|----------|--------|
| `warren summary` | `GET /api/positions` | `{ summary, currencies, unpricedCount, unpricedTickers, lastRefresh }` |
| `warren positions` | `GET /api/positions` | `{ positions, onPositions }` |
| `warren quote AAPL BCBA:GGAL` | `GET /api/quote?tickers=…` | one entry per ticker (1 to 50) |
| `warren transactions --page 2 --limit 50` | `GET /api/transactions` | `{ data, pagination }` |
| `warren transactions --closed` | `GET /api/transactions/closed` | `{ data, count }` |
| `warren alerts` | `GET /api/price-alerts` | `{ alerts }` |

`--page` starts at 1 (default 1); `--limit` is 1 to 1000 (default 100).

Units differ between commands. For example, `/api/positions` percentages are fractions (0.05 = 5%), while the quote `change_pct` is in percent units (0.8 = 0.8%). Run `warren <command> --help` to see the currency and units of every amount.

## Exit codes

| Code | Meaning |
|------|---------|
| 0 | Success; JSON on stdout |
| 1 | API error (non-2xx) or network failure |
| 2 | Usage error: unknown command, bad option or number, missing `WARREN_TOKEN` |

Errors go to stderr as one line: `{"error": "<message>", "status": <HTTP status, 0 if none>}`.

## For AI agents

- Parse stdout as JSON only when the exit code is 0. On a failure, stderr has the `{"error","status"}` object.
- `status: 401` means the token is invalid or revoked. Ask the owner for a new one.
- Run `warren --help` once, and `warren <command> --help` before you interpret amounts, because units are listed there.
- The CLI cannot write. Buying, selling and creating alerts happen in the app.
