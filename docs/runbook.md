# Speech — Production Runbook

## Env Vars

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `TELEGRAM_BOT_TOKEN` | Yes | — | Telegram bot token |
| `WEB_APP_URL` | Yes | — | Telegram Mini App URL |
| `API_URL` | Yes | — | Public API URL for webhook / bot |
| `OPENAI_API_KEY` | Yes* | — | OpenAI key (required if `SPEECH_PROVIDER=managed`) |
| `DATABASE_URL` | Yes | — | PostgreSQL connection string |
| `TELEGRAM_BOT_USERNAME` | No | `clean_speech_bot` | Bot username |
| `SPEECH_PROVIDER` | No | `faster-whisper` | `faster-whisper` or `managed` |
| `FASTER_WHISPER_URL` | No | `http://localhost:8001` | URL for local faster-whisper microservice |
| `FREE_DAILY_SESSION_LIMIT` | No | `2` | Free speech analysis sessions per day |
| `MIN_AUDIO_DURATION_SEC` | No | `15` | Minimum voice message duration in seconds |
| `MAX_AUDIO_DURATION_SEC` | No | `90` | Maximum voice message duration in seconds |
| `PREMIUM_STAR_PRICE` | No | `50` | Telegram Stars price for Premium |
| `AI_BASE_URL` | No | `https://api.opencode.ai/v1` | LLM inference endpoint for AI speech coach |
| `AI_API_KEY` | No | — | LLM inference API key |
| `AI_MODEL` | No | `gpt-4o-mini` | LLM model for AI speech coach |
| `CORS_ORIGIN` | No | — | Allowed CORS origin |
| `INTERNAL_SERVICE_KEY` | No* | — | Key that other services send to `/api/v1/b2b/transcribe` (required for that route) |
| `LOG_LEVEL` | No | `info` | Fastify log level |
| `SENTRY_DSN` | No | — | Sentry error tracking DSN |
| `NODE_ENV` | No | — (`production` in `docker-compose.yml`) | `production` always refuses the dev login below |
| `DEV_MODE` | No | `false` | `true` lets the header `X-Telegram-Init-Data: dev` sign in without Telegram. Local machine only; `NODE_ENV=development` alone does not enable it |
| `ALLOW_DEV_AUTH_BYPASS` | No | `false` | With `DEV_MODE=true`, accepts any header value, or none |

## Deployment (Raspberry Pi + Tailscale)

```bash
# Build all packages
pnpm install
pnpm build

# Run with PM2 or Docker
pnpm --filter @speech/api start
```

## Local development

Outside Telegram the Mini App sends `X-Telegram-Init-Data: dev`, which the API accepts only in dev mode:

```bash
pnpm build
DEV_MODE=true HOST=127.0.0.1 pnpm --filter @speech/api start
```

## Payments

The charge and the Pro upgrade are stored in one transaction. If the database is unavailable, the bot
logs `Payment not stored, will retry` and handles no other updates until the payment is stored.
After downtime the bot processes everything Telegram has queued (up to 24 hours).

Prices and periods are in `apps/api/src/premium-plans.ts`. An invoice whose amount or currency does not
match its plan is refused before payment. If money was taken anyway, the bot logs
`Payment not credited: it does not match a plan` with the charge id: refund it (`refundStarPayment`) or
extend `users.paid_until` by hand. The Mini App shows
the prices of the API.

A payment is also refused beforehand when the payer is not the person named in the invoice, when they
already have unlimited access (Pro without an end date, early access), and when the database cannot
store it. If such a payment completes anyway, look for these errors and decide about a refund:

- `Payment credited to the user named in the invoice, not to the payer`: the named person got the period.
- `Payment had no effect: the user already has unlimited access, refund it`

Pro ends at `users.paid_until`. The first payment adds the column if it is missing; to add it earlier, run
`infra/db/migrations/004_add_users_paid_until.sql` (safe to repeat).
Adding it needs the owner of the `users` table. If the bot connects as another role, run migrations 003 and
004 as the owner first and grant that role SELECT, INSERT and UPDATE on both tables; until then every
payment is refused.

### Pro users without an end date

Users who paid before `paid_until` existed keep unlimited Pro and cannot buy it again. List them:

```sql
SELECT u.telegram_user_id, u.first_seen_at, u.last_seen_at, count(p.charge_id) AS payments,
       sum(p.total_amount) AS stars, max(p.created_at) AS last_payment
FROM users u LEFT JOIN payment_events p USING (telegram_user_id)
WHERE u.plan = 'premium' AND u.paid_until IS NULL
GROUP BY u.id ORDER BY last_payment DESC NULLS LAST;
```

Options, in a transaction and after telling the users:

1. Leave them unlimited: do nothing.
2. Give everyone the same notice period:

```sql
UPDATE users SET paid_until = now() + interval '30 days'
WHERE plan = 'premium' AND paid_until IS NULL;
```

3. Count what they paid for, with at least 30 days from now. Users without a stored payment stay unlimited.
   Assumes 250 Stars was always the yearly plan:

```sql
UPDATE users u SET paid_until = GREATEST(p.first_paid + p.period, now() + interval '30 days')
FROM (SELECT telegram_user_id, min(created_at) AS first_paid,
             sum(CASE WHEN total_amount = 250 THEN interval '1 year' ELSE interval '30 days' END) AS period
      FROM payment_events GROUP BY telegram_user_id) p
WHERE p.telegram_user_id = u.telegram_user_id AND u.plan = 'premium' AND u.paid_until IS NULL;
```

### Payments credited to the bot

Invoices opened with the "Оформить Pro" button used to name the bot as the buyer. The bot's id is the
number before the colon in its token:

```sql
SELECT charge_id, total_amount, created_at FROM payment_events WHERE telegram_user_id = <bot id>;
```

Match the charge ids with the bot's Stars transactions (`getStarTransactions`) to find who paid.

## Docker

```bash
docker-compose up -d --build
```

## Health Check

```bash
curl http://localhost:3000/health
# {"ok":true,"ts":"2026-06-30T..."}
```

## Monitoring

- **Sentry**: Error tracking at SENTRY_DSN
- **Logs**: `docker compose logs -f`

## Whisper Cost Analysis

- OpenAI Whisper API: $0.006/min of audio
- faster-whisper (self-hosted on Raspberry Pi): ~$0.001/min (electricity only)
- Switch provider via `SPEECH_PROVIDER` env var
- Break-even: ~100 min/day of audio
