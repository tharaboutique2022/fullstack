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

(Sections for EAS mobile builds, database pool/backups and CI/CD are added by tasks 2.8-2.10.)
