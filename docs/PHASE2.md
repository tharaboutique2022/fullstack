# Phase 2: Security, Infrastructure and Monitoring (task list for Claude Code)

Goal: the app is safe to expose to the internet, can be deployed repeatably, recovers from failure, and tells you when something breaks. Phase 1 (payments, stock, coupons, refunds) is done and reviewed.

All paths are relative to the repo root. Work on a new branch (`git checkout -b phase-2-security-infra`), commit after each task.

## What the code review found (confirmed)
- Auth routes already have `express-rate-limit` (20 per 15 min per IP) but there is no `trust proxy` setting. The mobile app already points at `https://fullstack-kzxl.onrender.com` (Render). Behind Render's proxy every user can share one IP, or express-rate-limit v8 can reject requests with a forwarded-header error. Needs checking and fixing first.
- No global rate limit; no limits on orders, payments, coupon validation.
- Password-reset OTP is hashed and expires in 15 min, but there is no per-account attempt counter.
- `env.ts` only requires DATABASE_URL and JWT_SECRET to be non-empty. It does not check the secret's strength, and falls back to `admin@example.com / Admin@123` for the admin account. Seed (`prisma/seed.ts`) has the same default. `CORS_ORIGIN` defaults to localhost; Razorpay keys and webhook secret default to empty.
- JWT lasts 7 days (`JWT_EXPIRES_IN` default), no refresh tokens, no way to invalidate tokens after a password change or logout. Admin tokens are the same as user tokens.
- CORS: development allows every origin; blocked origins throw a generic error (likely a 500, not a 403).
- `mobile/eas.json`: `preview` and `production` use the same API URL. No staging environment.
- `.gitignore` correctly ignores `.env` files. `.env.example` is tracked and its real password was replaced with a placeholder. Git history may still contain the old password.
- Server shutdown only disconnects Prisma (does not close the HTTP server or stop the expiry job). `/health` does not check the database.
- No Dockerfile, no CI, no error tracking, no uptime monitoring found. 17 backend test files exist (Phase 1).

## Locked decisions (industry-standard defaults; change only if the owner says so)
| Topic | Decision |
|---|---|
| Environments | Three: local, staging, production. Staging uses Razorpay TEST keys and its own database. Production uses LIVE keys. Never share databases. |
| Hosting | Keep the API on Render (already used) on a paid instance that does not sleep, in the region closest to customers. Managed Postgres on a paid plan with automated daily backups and point-in-time recovery if offered. Admin as a static site (Render Static, Netlify, Vercel or Cloudflare Pages). Mobile via EAS. |
| Access tokens | 30-minute access token + 30-day rotating refresh token stored hashed in the database; revoked on logout and password change. Admin refresh lifetime shorter (7 days). |
| Rate limits | Global 300 requests per 15 min per IP. Auth routes 20 per 15 min per IP plus 10 failed logins per 15 min per account. Orders and payment initiation 30 per 15 min per user. OTP: 5 wrong attempts then the code is invalidated. |
| Observability | Sentry on backend, admin and mobile. Uptime monitor on `/health`. Structured JSON logs with request IDs. |
| CI/CD | GitHub Actions: type-check, build, tests with a Postgres service, `npm audit` (fail on high/critical in production dependencies). Auto-deploy to staging from `main`; production deploy by manual approval. |
| Backups | Daily automated backups, 14+ days retention, restore tested once before launch and then quarterly. |
| Secrets | Only in the host's environment settings. Rotate any secret that has ever been committed. |

## How to run this in Claude Code
1. Put this file in the repo as `docs/PHASE2.md` and create `docs/PHASE2_PROGRESS.md`.
2. Start Claude Code, press Shift+Tab for plan mode, review the plan, approve.
3. Use the master prompt at the end of this file. It runs all tasks in order with build, tests and a commit after each.
4. Create the `tester` and `reviewer` subagents first (see the chat notes) if you want them.

---

## Task 2.1 Secrets and repo hygiene
Files: git history, `.gitignore`, `backend/.env.example`, `admin/.env.example`, `mobile/.env.example`, CI later.
Do:
- Check the history for committed secrets: `git log --all -p -S"postgres:" -- backend/.env.example` and `git log --all --diff-filter=A -- "*.env"`. If any real password or key appears, treat it as leaked: rotate it (database password, JWT secret, SMTP, Razorpay keys).
- Add gitleaks (pre-commit hook or CI step) to block secrets.
- Make all three `.env.example` files complete and placeholder-only, with a comment per variable.
- Delete `mobile/.expo-bundle-test`, `.expo-bundle-test2`, `.expo-bundle-test3` and `New Text Document.txt`.
Done when: history is clean or secrets are rotated and noted in `docs/PHASE2_PROGRESS.md`; gitleaks passes on the repo.

## Task 2.2 Environment validation (fail fast)
Files: `backend/src/config/env.ts`, `backend/prisma/seed.ts`, `docs/ENV.md`.
Do:
- Validate all env vars with zod at startup. In production (`NODE_ENV=production`) refuse to start if: JWT_SECRET shorter than 32 characters or equal to a placeholder, CORS_ORIGIN is localhost or missing, APP_PUBLIC_URL is localhost or not https, Razorpay key id/secret/webhook secret missing, Razorpay key id starts with `rzp_test_` while a `PAYMENT_MODE=live` flag is set (and the reverse), SMTP settings missing.
- Remove the default admin email/password from `env.ts`. Seed must require `ADMIN_EMAIL` and `ADMIN_PASSWORD` (min 12 chars) in production, and must never print the password.
- Log a clear startup summary of non-secret config (mode, CORS origins, webhook configured yes/no).
Done when: starting production mode with a weak or missing value exits with a readable error; tests cover the validator.

## Task 2.3 Proxy-aware rate limiting
Files: `backend/src/app.ts`, `backend/src/middleware/rateLimit.ts` (new), auth, order and payment routes.
Do:
- Add `app.set('trust proxy', env.trustProxy)` (default 1 in production, configurable) so the real client IP is used behind Render.
- Add the global limiter and the per-route limits from the decisions table; account-based limiter for login keyed by normalized email.
- Add OTP attempt counter columns on User (`resetOtpAttempts`), invalidate the code after 5 wrong tries (migration).
- Return the standard error envelope with `TOO_MANY_REQUESTS` and a `Retry-After` header.
- Use a store that works across instances if you run more than one (Redis) or document that the in-memory store is single-instance only.
Done when: tests prove limits trigger, the OTP locks after 5 tries, and `X-Forwarded-For` is honored only when trust proxy is on.

## Task 2.4 Authentication hardening (access + refresh tokens)
Files: `backend/src/utils/jwt.ts`, `modules/auth/*`, `middleware/auth.ts`, `prisma/schema.prisma` (RefreshToken model, `tokenVersion` on User), `admin/src/lib/authStorage.ts`, `admin/src/lib/apiClient.ts`, `mobile/src/api` and `mobile/src/lib`, `shared/src/apiClient.ts`.
Do:
- Access token 30 minutes. Add `POST /api/auth/refresh` and `POST /api/auth/logout`. Refresh tokens are random, stored hashed, rotated on every use, and reuse of an old one revokes the whole chain.
- Bump `tokenVersion` (or revoke refresh tokens) on password change and password reset; access tokens carry the version and are rejected if it is stale.
- Clients refresh transparently on a 401 once, then log out. Mobile keeps tokens in `expo-secure-store`. Review where the admin stores its token; prefer memory plus refresh, not long-lived localStorage.
- Admin role: shorter refresh lifetime and re-check `role` from the database on every request (already done) and on refresh.
Done when: tests cover refresh rotation, reuse detection, logout, and token invalidation after password change; admin and mobile stay logged in across the 30-minute expiry.

## Task 2.5 CORS, headers and error handling
Files: `backend/src/config/cors.ts`, `backend/src/middleware/errorHandler.ts`, `app.ts`.
Do:
- Development may allow all origins; staging and production must use the allowlist only. A blocked origin returns a 403 JSON error, not a 500.
- Keep Helmet; add a strict `Content-Security-Policy` for the admin host and `Permissions-Policy`; set HSTS at the host.
- Per-route body limits (1 MB default, smaller for auth).
- Add a request ID to every response and log line. Never leak stack traces or Prisma errors in production responses.
Done when: tests show allowed and blocked origins behave correctly and production error bodies contain no internals.

## Task 2.6 Graceful shutdown and health checks
Files: `backend/src/server.ts`, `backend/src/services/orderExpiry.service.ts`, `app.ts`.
Do:
- Keep the HTTP server reference; on SIGTERM/SIGINT stop accepting connections, stop the expiry timer, wait for in-flight requests (30 s timeout), then disconnect Prisma.
- `GET /health` = liveness (cheap). `GET /ready` = readiness (runs `SELECT 1`, returns 503 if the database is down).
- Handle `unhandledRejection` and `uncaughtException` by logging to Sentry and exiting so the host restarts the process.
Done when: killing the process during a request lets the request finish; `/ready` returns 503 with the database stopped.

## Task 2.7 Docker and build
Files: `backend/Dockerfile`, `backend/.dockerignore`, `docker-compose.yml`, `package.json`.
Do:
- Multi-stage Dockerfile for the backend: install, build shared + backend, final image runs as a non-root user, `NODE_ENV=production`, only production dependencies.
- Run `prisma migrate deploy` as a release/pre-deploy step, never `migrate dev`, and never from every instance at boot.
- Check the Postgres volume in `docker-compose.yml` is `/var/lib/postgresql/data` (it was `/data`); add a healthcheck and a full local stack option (db + backend).
- Add `engines` (Node 20+) to the root and backend package.json.
Done when: `docker build` and `docker compose up` give a working API with the database.

## Task 2.8 Staging and production environments
Files: `mobile/eas.json`, `mobile/app.json`, `admin` build config, `docs/DEPLOYMENT.md` (new).
Do:
- Separate API URLs and keys per environment. In `eas.json` add `staging` and `production` profiles with different `EXPO_PUBLIC_API_BASE_URL` (today `preview` and `production` use the same URL).
- Document how to create the staging service and database on the host, set each environment variable, and register the Razorpay webhook URL for each environment.
- Document the release flow: staging deploy, smoke test checklist, production approval, rollback steps.
Done when: `docs/DEPLOYMENT.md` lets someone else deploy both environments from scratch.

## Task 2.9 Database readiness
Files: `backend/prisma/schema.prisma`, new migration, `docs/DEPLOYMENT.md`.
Do:
- Add indexes for the fields the code queries by: `orders.payment_txn_id`, `orders.payment_ref`, `bookings.payment_txn_id`, `bookings.payment_ref`, `orders (status, payment_status, created_at)` (expiry job), product search and category filters. Check with `EXPLAIN` on the main listing queries.
- Set the Prisma connection pool size to fit the host's connection limit; use a pooler if you scale to more than one instance.
- Backups: enable automated daily backups, confirm retention, run one real restore into a scratch database and write the steps in `docs/DEPLOYMENT.md`.
Done when: migrations apply cleanly to an empty database and to a copy of current data; a restore drill is documented with its date.

## Task 2.10 CI/CD
Files: `.github/workflows/ci.yml`, `.github/workflows/deploy.yml`, `.github/dependabot.yml`.
Do:
- On every pull request: install, build `shared`, `tsc --noEmit` for backend, admin and mobile, run backend tests with a Postgres service container, `npm audit --omit=dev --audit-level=high`, gitleaks.
- On push to `main`: deploy to staging. Production deploy only with manual approval (GitHub environment protection).
- Enable Dependabot for npm and GitHub Actions.
Done when: a failing test or high-severity vulnerability blocks merging; a green main deploys to staging automatically.

## Task 2.11 Error tracking and logging
Files: backend `app.ts`, `utils/logger.ts`, `middleware/requestLogger.ts`; admin `main.tsx`; mobile `App.tsx`.
Do:
- Add Sentry to backend, admin and mobile (use the Expo-supported setup). Tag releases and environments. Scrub emails, phone numbers, tokens and payment data before sending.
- Structured JSON logs with requestId, userId (not email), route, status, duration. Keep the existing password/token redaction.
- Alert rules: any 5xx spike, webhook handler failures, refund failures, expiry job failures.
Done when: a deliberately thrown test error shows up in Sentry from each app with the right environment.

## Task 2.12 Uptime and runbook
Files: `docs/RUNBOOK.md` (new).
Do:
- Set an uptime monitor on `/ready` with alerts to the owner (email + phone push).
- Write the runbook: how to roll back a deploy, how to restore the database, how to rotate the JWT secret, Razorpay keys and webhook secret, what to do when payments fail, who to contact.
Done when: the owner can follow the runbook for a rollback and a secret rotation on staging.

## Task 2.13 Money reconciliation job
Files: new `backend/src/services/reconciliation.service.ts`, `server.ts`, admin dashboard page (list view).
Do:
- Daily job (and an admin "Run now" button) that compares the last 72 hours of Razorpay captured payments and refunds against orders and bookings. Flag: captured payment with no paid order, paid order with no captured payment, paid-but-cancelled without a refund, orders or bookings with `refundError`, extra payments not refunded.
- Send the owner a daily email only when something is flagged; show flagged items in an admin "Payment issues" list.
Done when: tests create each mismatch and the job flags exactly those.

## Task 2.14 Authorization and security tests
Files: `backend/tests/security/*.test.ts`.
Do:
- For every route: unauthenticated access returns 401; a normal user hitting any `/api/admin/*` route returns 403; a user cannot read or change another user's orders, bookings, addresses, cart, wishlist, notifications or reviews (IDOR checks); validation rejects oversized and malformed input.
- Generate the route list automatically from the Express router so new routes cannot skip the check.
Done when: the suite fails if any route is added without an auth rule or if an IDOR is introduced.

---

## Order to do the tasks
2.1 -> 2.2 -> 2.3 -> 2.4 -> 2.5 -> 2.6 -> 2.7 -> 2.9 -> 2.8 -> 2.10 -> 2.11 -> 2.12 -> 2.13 -> 2.14
Tasks 2.7 to 2.12 need accounts on the host, GitHub and Sentry; Claude Code writes the config and docs, the owner creates the accounts and pastes secrets into the host dashboards (never into the repo).

## Before go-live (owner actions)
- Rotate any secret found in git history (task 2.1).
- Create staging and production services and databases; set all environment variables in the host dashboard.
- Switch the API to a paid, always-on plan; confirm the database plan keeps backups.
- Razorpay: finish KYC, switch to live keys, auto-capture on, webhook URL and secret set for production, events: payment.captured, payment.failed, refund.processed, refund.failed.
- Run a restore drill and a rollback drill on staging.
- Test one full real-money order of a small amount on production, then refund it.

## Master prompt for Claude Code
```
Read CLAUDE.md, docs/PHASE1.md (for context) and docs/PHASE2.md. Phase 1 is done.
Implement ALL Phase 2 tasks in the order given in "Order to do the tasks".
Rules:
- After each task: run `npm run build` in backend, `npx tsc --noEmit` in admin and mobile,
  then `npm test` in backend; fix until green, then `git commit -m "Task 2.X: <summary>"`.
- Add tests for each task as you implement it.
- Every schema change gets a Prisma migration; run migrations and tests only against the
  test database, never against my development data.
- Never skip or stub a task. For steps that need an outside account (hosting, Sentry,
  GitHub secrets, Razorpay dashboard) write the config and exact instructions in
  docs/DEPLOYMENT.md or docs/RUNBOOK.md and list them under "Owner actions" in
  docs/PHASE2_PROGRESS.md instead of guessing credentials.
- Never print, commit or log secrets. Keep docs/PHASE2_PROGRESS.md updated so work can
  resume after /clear.
- Do not change unrelated code. Add only the dependencies a task needs and list them.
- At the end run all builds and the full test suite and give me a summary, including the
  owner actions I must do manually.
```
