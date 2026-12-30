# Deployment

How the API is built, configured and released. Nothing in this file contains a secret: every secret is entered in the host's own settings screen (never in git).

## 1. Environments

| | Local | Staging | Production |
|---|---|---|---|
| `NODE_ENV` | `development` | `production` | `production` |
| `APP_ENV` | `development` | `staging` | `production` |
| Database | local Docker Postgres (`ecomm_beauty_dev`) | its own database | its own database |
| Razorpay | test keys | **test keys**, `PAYMENT_MODE=test` | **live keys**, `PAYMENT_MODE=live` |
| API URL | `http://<LAN-IP>:4000` | `https://<staging-api>` | `https://<prod-api>` |

Rules that are enforced by the startup validator (`backend/src/config/env.schema.ts`): staging and production refuse to start with a weak `JWT_SECRET`, a localhost/non-https `CORS_ORIGIN` or `APP_PUBLIC_URL`, missing Razorpay or SMTP settings, or a key that does not match `PAYMENT_MODE`. **Never point two environments at the same database.** Full variable list: `docs/ENV.md`.

## 2. Docker image (task 2.7)

`backend/Dockerfile` is multi-stage (build, production dependencies, runtime), runs as the unprivileged `node` user under `tini`, and contains no `.env` file. Build from the **repository root**:

```powershell
docker build -f backend/Dockerfile -t thara-api .
```

The image starts the server only (`node dist/server.js`). It does **not** run migrations when it starts.

> The Docker build could not be run on the machine where this was written (Docker is not installed there). The first `docker build` is therefore an owner action; if it fails, the error will point at the exact line.

### Release step (migrations)

Schema changes are applied by a separate, one-off command that runs **before** the new version receives traffic:

```powershell
npx prisma migrate deploy        # from backend/, with DATABASE_URL of the target environment
```

On Render this is the service's **Pre-Deploy Command** (`cd backend && npx prisma migrate deploy`). Never use `prisma migrate dev` or `db push` against staging/production. Write migrations so the previous version of the API still works against the new schema (add columns/tables first, remove them in a later release).

### Local stack

```powershell
docker compose up -d postgres                      # database only (run the API with npm run dev:backend)
docker compose --profile stack up --build          # database + API container
docker compose --profile stack run --rm migrate    # apply migrations to that database
```

**Changing the Postgres volume path (one-time, local only).** The old `docker-compose.yml` mounted the volume at `/data`, which Postgres never uses, so the data lived in an anonymous volume. The compose file now uses `/var/lib/postgresql/data`, which means the first `docker compose up` after pulling this change starts with an **empty** named volume. If you have local data you want to keep, dump it first from the old container:

```powershell
docker exec ecomm-beauty-postgres pg_dump -U postgres -Fc ecomm_beauty_dev > dev-backup.dump
docker compose down
docker compose up -d postgres
docker exec -i ecomm-beauty-postgres pg_restore -U postgres -d ecomm_beauty_dev --clean --if-exists < dev-backup.dump
```

(Or simply run `npm run db:seed` for fresh demo data.)

## 3. API on Render

Owner actions (needs your Render account), done once per environment:

1. New **Web Service** from this repository, runtime **Docker**, Dockerfile path `backend/Dockerfile`, root directory = repository root.
2. Health check path: `/ready`. Plan: any paid plan if you want the service to stay awake and keep the in-memory rate limiter meaningful; run **one instance only** (see section 5).
3. Pre-Deploy Command: `cd backend && npx prisma migrate deploy`.
4. Environment variables (Render dashboard, "Environment"): everything in `backend/.env.example` for that environment. Generate `JWT_SECRET` with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
5. Create the Razorpay webhook for that environment pointing to `https://<api>/api/payments/razorpay/webhook`, subscribe to `payment.captured`, `payment.failed`, `refund.processed` and `refund.failed`, and put its secret in `RAZORPAY_WEBHOOK_SECRET`.
6. Set `TRUST_PROXY=1` (default in production): Render puts one proxy in front of the service, and rate limiting needs the real client IP.

## 4. Process behaviour you can rely on

- `GET /health` is liveness, `GET /ready` is readiness (database reachable and not shutting down).
- On deploy Render sends `SIGTERM`; the server stops taking new connections, finishes in-flight requests for up to 30 s, then disconnects the database and exits (`backend/src/lifecycle.ts`).
- `unhandledRejection` / `uncaughtException` are logged and the process exits with code 1 so the platform restarts it.

## 5. Single instance only

Rate-limit counters (`backend/src/middleware/rateLimit.ts`) are kept in the memory of one process. With more than one instance each would allow its own quota, and a restart resets them. That is acceptable for one instance; before scaling out, replace the store with Redis.

## 6. Database: indexes, connection pool, backups (task 2.9)

### Indexes
Migration `20261216110000_performance_indexes` adds: `orders.payment_txn_id`, `orders.payment_ref`, `bookings.payment_txn_id`, `bookings.payment_ref` (webhook, refund and reconciliation lookups), `orders(status, payment_status, created_at)` (admin list, unpaid-order expiry), and `products(is_active, created_at)` / `products(is_active, price)` (catalog sorting; category filtering was already indexed). Product text search uses `ILIKE '%term%'`, which a normal index cannot serve; that is fine for a boutique-sized catalog (thousands of rows). If the catalog grows past roughly 50 000 rows, add a `pg_trgm` GIN index on `products(name)` by hand (Prisma cannot model it, so it must be a hand-written migration that you also re-create after any `migrate reset`).

### Connection pool
Prisma opens up to `cpu_cores * 2 + 1` connections per API process by default. Managed Postgres plans cap total connections (Render: roughly 97 on small plans, fewer on the free/starter tiers), and the cap is shared with migrations, `psql` and any second environment on the same instance. Set the pool explicitly in `DATABASE_URL`:

```
postgresql://USER:PASSWORD@HOST:5432/DB?connection_limit=10&pool_timeout=20
```

Guidance: one API instance with `connection_limit` 5 to 10 is plenty for this app. Keep `instances x connection_limit` well below the plan limit minus 5 spare. If you ever run several instances or hit "too many connections", put PgBouncer (Render offers a pooled connection string) in front and use `?pgbouncer=true&connection_limit=...`. The startup log prints `dbPoolSize` (a number, or `default`) so you can confirm what is in effect.

### Backups and restore
**Automatic:** use a Render Postgres plan that includes backups (paid plans take daily backups and offer point-in-time recovery for a retention window). Free instances have **no** backups and expire; do not run production on one.

**Manual dump** (before risky migrations, and weekly into storage you control):

```powershell
pg_dump "$env:PROD_DATABASE_URL" -Fc -f "thara-prod-$(Get-Date -Format yyyyMMdd).dump"
```

**Restore** always goes into a **new, empty** database, never over production:

```powershell
createdb restore_check                      # or create a database in the Render dashboard
pg_restore --no-owner --no-privileges -d "<restore database url>" thara-prod-YYYYMMDD.dump
```

**Restore drill (owner action, do it once before launch and then every quarter):** restore the latest backup into a throwaway database, point a local API at it with `DATABASE_URL`, check that you can sign in as admin and that order, payment and booking counts look right, then delete the throwaway database. A backup that was never restored is not a backup. Never restore into, or run tests against, the production database; tests only use the `*_test` database.

## 7. Mobile app builds (task 2.8)

`mobile/eas.json` has three profiles; the API address is baked into each build through `EXPO_PUBLIC_API_BASE_URL`:

| Profile | API | Distribution | Update channel |
|---|---|---|---|
| `development` | `auto` (your PC's LAN IP, port 4000) | internal dev client | none |
| `staging` | **`https://REPLACE-WITH-STAGING-API-URL`** | internal APK | `staging` |
| `production` | `https://api.tharaboutique.store` (own server: systemd service `thara-api` behind nginx. The Render steps and `deploy.yml` below do not apply to it yet) | store | `production` |

Release builds refuse to start with a non-https or still-placeholder URL (`mobile/src/config/env.ts`), so a forgotten replacement fails loudly on the first launch instead of silently calling the wrong server.

Owner actions:

1. Replace `REPLACE-WITH-STAGING-API-URL` in `mobile/eas.json` with the staging API address once the staging Render service exists, and check the `production` URL is the **production** service (not staging).
2. Build: `cd mobile` then `npx eas-cli build --profile staging --platform android` (staging) or `--profile production` (store build).
3. Only `EXPO_PUBLIC_*` values may be put in `eas.json`; they are readable by anyone who unpacks the app. The Razorpay **key id** reaches the app from the API's initiate response, and the key secret never leaves the server. Sentry DSNs (task 2.11) are public by design and may be added as `EXPO_PUBLIC_SENTRY_DSN` per profile.
4. A staging build talks to staging (Razorpay test keys, staging database). Never ship a staging APK to customers and never test with real cards against production.

## 8. CI/CD (task 2.10)

Workflows live in `.github/workflows`.

**`ci.yml`** (every pull request and every push to `main`): backend build + tests against a Postgres 16 service container (a throwaway `ecomm_beauty_test` database, never real data); admin and mobile `tsc --noEmit` and the admin production build; `npm audit --omit=dev --audit-level=high` for the backend and admin (blocking) and mobile (report only, its findings live in Expo build tooling and are fixed by SDK upgrades); a gitleaks scan of the full history using `.gitleaks.toml`.

**`deploy.yml`** (push to `main`): runs CI, then deploys **staging** automatically, waits for `/ready`, then the **production** job waits for a human approval before it deploys. Deploy = a POST to the Render deploy hook of that service; Render runs the pre-deploy migration, starts the new container and drains the old one (graceful shutdown).

**`dependabot.yml`**: weekly grouped npm updates (Expo / React Native majors are excluded: they move with the Expo SDK), Docker base image and GitHub Actions updates.

### One-time setup (owner actions, needs your GitHub and Render accounts)

1. In Render, for **each** service turn **Auto-Deploy off** (the workflow deploys, so a push does not deploy twice) and copy its **Deploy Hook** URL.
2. GitHub, Settings, Environments: create `staging` and `production`.
   - `staging`: secret `RENDER_DEPLOY_HOOK` (staging hook), variable `API_URL` (for example `https://<staging-api>`, no trailing slash).
   - `production`: secret `RENDER_DEPLOY_HOOK` (production hook), variable `API_URL`, and **Required reviewers**: add yourself. That rule is the manual approval; without it production would deploy right after staging.
3. Branch protection on `main`: require the four CI jobs (`Backend build and tests`, `Admin and mobile type-check, admin build`, `Dependency audit (production, high+)`, `Secret scan (gitleaks)`) and a pull request before merging.
4. If the repository is owned by a GitHub organization, add the `GITLEAKS_LICENSE` repository secret (free key from gitleaks.io); personal accounts need nothing.
5. Enable Dependabot alerts and security updates (Settings, Code security).
6. Actions are pinned to major versions (`@v4`); for stricter supply-chain safety pin them to commit SHAs, which Dependabot will then keep updated.

Never put `DATABASE_URL`, Razorpay or SMTP secrets in GitHub: they live only in Render. CI needs no production secret.

### Dependency audit results at the time of writing
`npm audit fix` (non-breaking) was applied to the backend and admin, and `nodemailer` was moved to 10.x because 9.x had high-severity advisories. Among the fixes: `proxy-addr` (a critical IP-spoofing flaw in the code that resolves `X-Forwarded-For`, which our rate limiting relies on), `zod`, `body-parser`, `react-router`. Backend and admin now report 0 high/critical findings in production dependencies.

## 9. Error tracking and logs (task 2.11)

### Sentry
Three Sentry projects (one each for backend, admin, mobile) keep issues separate; the environment (`staging` / `production`) is a tag inside each project, set from `APP_ENV` (backend), `VITE_APP_ENV` (admin) and `EXPO_PUBLIC_APP_ENV` (mobile, already set per profile in `eas.json`). Releases: backend uses `RENDER_GIT_COMMIT`, admin `VITE_RELEASE`.

Everything that leaves an app goes through one scrubber (`shared/src/scrub.ts`): emails, phone numbers, JWTs, bearer tokens, Razorpay keys, card numbers and UPI ids are removed from messages and breadcrumbs, keys like `password`, `token`, `email`, `phone`, `address`, `razorpay_*` are blanked, request bodies/cookies/auth headers/query strings are dropped, and only the user **id** is kept. It is unit tested (`backend/tests/observability.test.ts`).

Owner actions (needs a Sentry account):
1. Create the three projects. Put each DSN in: Render env `SENTRY_DSN` (backend, per environment), the admin hosting build env `VITE_SENTRY_DSN`, and mobile `EXPO_PUBLIC_SENTRY_DSN` in the `staging` / `production` profile `env` of `mobile/eas.json`. A DSN only allows sending events, which is why the apps may contain it.
2. For readable mobile stack traces set `SENTRY_ORG`, `SENTRY_PROJECT` and (as an EAS secret, never in git) `SENTRY_AUTH_TOKEN` so EAS Build uploads source maps; after `eas update` run `npx sentry-expo-upload-sourcemaps dist`.
3. **Verify** on staging, one by one:
   - Backend: on the staging service shell run `npm run sentry:test --workspace=backend` (or locally with the staging DSN and `APP_ENV=staging`).
   - Admin: sign in to staging and open `/sentry-test`, press the button (the route does not exist when `VITE_APP_ENV=production`).
   - Mobile: staging build, Account tab, "Send Sentry test error".
   Each must appear in its project with the right environment and with no email or phone in it.
4. Alert rules (Sentry, Alerts, Create alert), notify the owner by email and the Sentry mobile app push:
   | Rule | Condition |
   |---|---|
   | 5xx spike | backend, environment production, issues with tag `area:http`, more than 5 events in 5 minutes |
   | Webhook failures | tag `area:webhook`, any new event |
   | Refund failures | tag `area:refund`, any new event |
   | Expiry job failures | tag `area:expiry`, any new event |
   | Reconciliation failures | tag `area:reconciliation`, any new event |
   | Process crashes | tag `area:process`, any event |
   | New issue in production (all three projects) | first seen, environment production |

### Logs
Production writes one JSON object per line to stdout (Render shows and searches them): `time`, `level`, `type`, `msg`, and for requests `requestId`, `method`, `route` (pattern such as `/api/orders/:id`), `status`, `durationMs`, `userId` (id only). Search by `requestId` (also returned to clients in `X-Request-Id`). Passwords, tokens, OTPs, emails, phones and addresses are filtered both by field name and by pattern; auth request bodies are never logged. Set `LOG_FORMAT=pretty` locally for coloured output.


## 10. Public pages, settings and store builds (Phase 4)

**Public pages served by the API** (same domain as the API, no login): `/legal/privacy`, `/legal/terms`, `/legal/refund`, `/legal/shipping`, `/legal/about`, `/delete-account`. Use these URLs in the App Store Connect and Play Console listings (see `docs/STORE_LISTING.md`). Their text is edited in admin > Content & Settings; the starting text is a **draft, review before launch**. Their CSP is slightly wider than the JSON API's (inline style; the deletion page posts a form to itself).

**Settings live in the database, not in environment variables**: support contact, fees, app versions, maintenance mode and invoice details are edited in admin and need no redeploy. A fresh database works with built-in defaults (flat shipping 44, platform fee 7, no free shipping, no GSTIN so receipts only).

**Migrations in this phase** (all additive): `app_settings` and `content_pages` (orders also get `platform_fee` and `shipping_fee`, back-filled with the old fixed 7 and 44), `user_deleted_at`, `invoices` (with partial unique indexes). Run `npx prisma migrate deploy` before starting the new version.

**Mobile versions** are now numbered by EAS (`appVersionSource: remote`, `autoIncrement` on staging and production). Staging and development builds install next to the store app (`.staging` / `.dev` app ids, `mobile/app.config.js`). Production uses `mobile/app.json` as is. To block old app versions or switch the whole app to a maintenance screen, use admin > Content & Settings (see RUNBOOK section 11).

**Invoices** need no extra service: PDFs are drawn in the API process (`pdfkit`) and emailed through the same SMTP settings as other mail.
