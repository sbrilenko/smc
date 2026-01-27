# Smart Money Concepts Monitor

TypeScript toolchain that reproduces LuxAlgo “Smart Money Concepts” logic, streams live data from Binance, evaluates BOS/CHoCH/OB/EQL levels, and routes trading decisions through Kafka workers, Postgres state, Telegram notifications, and (optionally) Binance spot/futures accounts per user profile.

---

## Architecture at a Glance

- **Pool servers** – each process (`poolServer.ts`) watches 10–20 USDT pairs concurrently through the Binance WebSocket stream, maintains 5 000 candles per symbol, and emits alerts into Kafka topics.
- **Multi-server manager** – `multiServer.ts` reads `multi-server.config.json`, launches the requested pool servers plus the recheck/protection workers, and keeps them alive.
- **Kafka topics** – `smc.candles`, `smc.confirmed`, `smc.recheck`, `smc.orders`, `smc.protection` link servers, recheck workers, and the protection engine.
- **Protection worker** – consumes `smc.orders`, looks up user profiles from `multi-user.config.json`, decides whether to run real Binance orders or virtual fills, stores every position in Postgres via Prisma, and reports life‑cycle events to Telegram.
- **Telegram alerts** – every `[CONFIRMED]`, recheck, order decision, and protection update is broadcast to every `telegramId` listed in `multi-user.config.json`.

Everything (Kafka, ZooKeeper, Postgres, redis cache, multi server, recheck and protection workers) starts from Docker. Prisma migrations are executed automatically inside the app container before the workers boot.

---

## Prerequisites

| Requirement | Notes |
| --- | --- |
| Node.js 20+ & npm | Needed for local development, linting, and helper scripts (`generate:pools`, Prisma CLI, etc.). |
| Docker & Docker Compose | Used for Kafka, ZooKeeper, Postgres, and the long‑running workers. |
| Binance API keys (optional) | Required per user if real trading should run; otherwise the system keeps virtual fills only. |
| Telegram bot token | Configure in `.env` (`BOT_TOKEN`) plus `telegramId` entries in `multi-user.config.json`. |
| `.env` | Contains `DATABASE_URL`, Kafka settings, Binance keys (global defaults), etc. Example file is provided in the repo root. |

Install node dependencies once:

```bash
npm install
```

---

## Two-Step Deployment Workflow

1. **Generate pool configuration** – pick the pairs you want to monitor and group them into pools.
2. **Start the Docker stack** – brings up Kafka/ZooKeeper/Postgres and launches the multi-server manager that reads the generated config.

### 1) Generate pools

```bash
# Example: top 60 USDT pairs, 20 symbols per pool, ignore prices < 0.01,
# start ports at 3200, store config in multi-server.config.json
npm run generate:pools -- --top 60 --pool 20 --min-price 0.01 --start-port 3200 --output multi-server.config.json
```

Tokens that Binance marks as **Monitoring** (high-risk listings that require a quiz in the app)
are fetched automatically from `https://www.binance.com/bapi/composite/.../symbol/list` and
excluded everywhere. You can still extend the blacklist by adding symbols (e.g. `["BIFIUSDT"]`)
to `monitoring-symbols.json` or passing `--monitoring BIFIUSDT,XYZUSDT` when calling
`generate:pools`. All sources are merged before building the pools.

The script (`src/cli/generatePools.ts`) fetches `exchangeInfo` and `ticker/24hr`, filters symbols by:

- status = `TRADING`
- quoted in USDT
- tick size ≥ `--min-price` (avoids ultra-small coins)
- highest quote volume (top X selected with `--top`)

It then chunks the list into pools of `--pool` symbols each, assigns consecutive ports, and writes a config file:

```json
{
  "servers": [
    {
      "name": "Pool 1 15m",
      "symbols": ["BTCUSDT", "..."],
      "interval": "15m",
      "limit": 5000,
      "port": 3200,
      "check": 60,
      "internalFilter": true
    }
  ]
}
```

You can keep several configs (e.g. `multi-server.generated.json` vs. a hand-curated `multi-server.config.json`) and point the multi-server manager to any of them.

### 2) Launch everything

**With classic strategy (original logic):**

```bash
# Ensure strategy.config.json has "active": "classic"
docker compose up -d --build
```

**With retest strategy (entry after pullback):**

```bash
# Edit strategy.config.json: set "active": "retest"
docker compose up -d --build
```

**Full command (generate pools + launch):**

```bash
npm run generate:pools -- --top 60 --pool 20 --min-price 0.01 --start-port 3200 --output multi-server.config.json && docker compose up -d --build
```

What this does:

1. Builds the `smc-app` image, installs dependencies, and runs Prisma migrations.
2. Starts Postgres, ZooKeeper, Kafka, and the app container.
3. Inside `smc-app`, `npm run multi-server -- --workers 2` is executed automatically. The script reads `multi-server.config.json` (or the file provided via `MULTI_SERVER_CONFIG`) and launches one process per pool plus two Kafka recheck workers.
4. Protection workers (including Binance integrations) start once Kafka topics are reachable.

View logs with:

```bash
docker compose logs -f smc-app
```

### 3) Switch strategies without rebuild

To change strategy without rebuilding the Docker image:

```bash
# Switch to retest strategy
# Edit strategy.config.json: "active": "retest"
docker compose restart smc-app

# Switch back to classic
# Edit strategy.config.json: "active": "classic"
docker compose restart smc-app
```

The `strategyWorker` reads `strategy.config.json` on startup and launches the appropriate strategy module.

Shut everything down:

```bash
docker compose down
```

Use `docker compose down -v` only if you want to wipe Kafka/Postgres volumes.

---

## Configuration Reference

### Pool configuration (`multi-server*.json`)

| Field | Description |
| --- | --- |
| `name` | Optional label used in logs. |
| `symbols` | Array of Binance symbols routed to the same pooled server. |
| `interval` | Candle interval processed by LuxAlgo logic (default `15m`). |
| `limit` | Number of candles pulled initially (5 000 recommended). |
| `port` | Optional HTTP/WS port for diagnostics UI (set to `0` to disable). |
| `check` | Seconds between live price polls for “price ahead of close” detection. |
| `internalFilter` | Enables CHoCH/BOS filtering identical to `pipealgo.txt`. |

The multi-server manager automatically chooses `poolServer.ts` when `symbols` is present; legacy single-symbol hosts still use `server.ts`.

### Multi-user configuration (`multi-user.config.json`)

Each entry represents an independent trading profile (Telegram destinations, Binance mode, and risk parameters):

```json
{
  "id": "demo-user",
  "telegramId": "222382817",
  "active": true,
  "trading": "spot",
  "binanceKey": "…",
  "binanceSecret": "…",
  "amountPerOrder": "10%",
  "SL": "1%",
  "TP": "3%",
  "breakEven": { "profit": "0.6%", "plus": "0.05" },
  "defensiveStrategy": true
}
```

If API keys are missing the protection worker runs in **virtual mode**: positions are still recorded in Postgres and Telegram, but no exchange order is submitted. When keys exist, the worker attempts real spot/futures orders (isolated margin for futures). Users can switch between `spot` and `futures` without schema changes.

### Strategy configuration (`strategy.config.json`)

The system supports multiple trading strategies via a global switcher. The active strategy is selected in `strategy.config.json`:

```json
{
  "active": "classic",
  "strategies": {
    "classic": {
      "description": "Original logic - no changes"
    },
    "retest": {
      "description": "Entry after pullback, reversal protection",
      "params": {
        "pullbackPercent": 0.3,
        "minTradeLifetimeSec": 30,
        "minStopDistancePercent": 0.8,
        "maxStopDistancePercent": 2.5,
        "signalExpirationSec": 300,
        "useLimitOrders": false
      }
    }
  }
}
```

| Strategy | Description |
| --- | --- |
| `classic` | Original protection worker logic. Entry on signal, fixed SL/TP from user config, break-even trailing. |
| `retest` | Waits for price pullback before entry, structural stop loss, minimum trade lifetime protection against instant reversals. |

**Retest strategy parameters:**

| Parameter | Description |
| --- | --- |
| `pullbackPercent` | Minimum pullback from impulse before entry (0.3 = 30%) |
| `minTradeLifetimeSec` | Seconds before allowing reversal close (protects from instant losses) |
| `minStopDistancePercent` | Skip entry if stop distance < this value (0.8 = 0.8%) |
| `maxStopDistancePercent` | Skip entry if stop distance > this value (2.5 = 2.5%) |
| `signalExpirationSec` | How long signal waits for retest before expiring (300 = 5 min) |
| `useLimitOrders` | Use limit orders instead of market for entry |

### Environment file (`.env`)

Important keys:

```
DATABASE_URL=postgresql://…
KAFKA_BROKERS=localhost:9092
BOT_TOKEN=123456:ABC
BINANCE_API_KEY=...
BINANCE_API_SECRET=...
MULTI_SERVER_CONFIG=multi-server.config.json  # optional override
```

When running inside Docker these values are injected automatically from `.env`.

---

## Operating the system manually (optional)

Sometimes you may want to run pieces outside Docker (for local debugging):

```bash
# Start Kafka/ZooKeeper/Postgres via docker-compose
docker compose up -d kafka zookeeper postgres redis

# Launch pool servers with the current config
npm run multi-server -- --config multi-server.config.json --workers 2

# Start strategy worker (reads strategy.config.json, picks classic/retest)
npm run strategy-worker

# Or start classic protection worker directly (bypasses strategy switcher)
npm run protection-worker

# Generate Prisma client / migrations
npx prisma generate
npx prisma migrate dev --name init-protection
```

Use `npm run recheck-worker` if you need to scale rechecks separately from the manager.

**Switching strategies locally:**

```bash
# Edit strategy.config.json: "active": "retest"
# Then restart the strategy worker (Ctrl+C and re-run)
npm run strategy-worker
```

---

## Telegram notifications

- Create a bot with BotFather and store the token in `.env` (`BOT_TOKEN=`).
- Every user in `multi-user.config.json` must contain `telegramId`. The protection worker fan-outs every alert (CONFIRMED signals, queued rechecks, recheck verdicts, order life-cycle, TP/SL moves, and holdings/“HOLD in loss” updates) to these chat IDs.
- If you want different audiences per profile, duplicate the profile entry and set `active` flags accordingly.

---

## Database & Prisma

- Schema lives in `prisma/schema.prisma` (positions, order events, audit tables).
- `docker-entrypoint.sh` executes `npx prisma migrate deploy` when the app starts, so containers always match the latest schema.
- During development run `npx prisma migrate dev --name <change>` to create migrations, and `npx prisma studio` to inspect live data.

---

## Useful commands

| Command | Purpose |
| --- | --- |
| `npm run generate:pools -- --top 60 --pool 20 --min-price 0.01` | Produce/refresh the pool config. |
| `docker compose up -d --build` | Build and launch the full stack (Kafka, DB, workers). |
| `docker compose restart smc-app` | Restart app (use after changing `strategy.config.json`). |
| `docker compose logs -f smc-app` | Follow application logs (servers, recheck workers, strategy worker). |
| `npm run multi-server -- --config custom.json --workers 4` | Launch multi-server outside Docker with a custom config. |
| `npm run strategy-worker` | Standalone strategy worker (reads `strategy.config.json`). |
| `npm run protection-worker` | Standalone classic protection worker (bypasses strategy switcher). |
| `npx prisma studio` | Inspect Postgres tables managed by Prisma. |

---

## Troubleshooting

- **“Precision is over the maximum defined…”** – The protection worker automatically retries with the correct lot step. If it keeps failing, verify that `amountPerOrder` fits Binance minimum notional requirements.
- **“Account has insufficient balance…”** – The worker falls back to a virtual fill. Check the Telegram message for details and deposit/transfer funds before the next signal.
- **Kafka errors after restart** – Run `docker compose down -v` to wipe old topics if the broker refuses connections, then start again.
- **No recheck message arrives** – Inspect `recheck-worker-*` logs; if the worker crashed it will be restarted automatically by the manager.
- **Database connection errors** – Confirm `DATABASE_URL` uses `sslmode=require` (Neon) and that Prisma migrations ran (`docker compose logs smc-app` shows the result).

---

## License

This project re-implements LuxAlgo concepts for research and automation purposes. Source code is distributed under the same Creative Commons Attribution‑NonCommercial‑ShareAlike 4.0 license that applies to the original script reference (`pipealgo.txt`). See `LICENSE` (or the original LuxAlgo terms) for details.
