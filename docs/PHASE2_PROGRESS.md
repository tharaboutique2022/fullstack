# Phase 2 progress

Task list: `docs/PHASE2.md`. Order: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.9, 2.8, 2.10, 2.11, 2.12, 2.13, 2.14.

Rules: after each task run `npm run build` (backend), `npx tsc --noEmit` (admin, mobile), `npm test` (backend, test database only), then commit `Task 2.X: ...`. Never print or commit secrets.

## Done
- 2.1 Secrets and repo hygiene
- 2.2 Environment validation (zod loader `src/config/env.schema.ts`, seed admin without defaults, startup summary, tests in `tests/env.test.ts`)
- 2.3 Rate limiting and OTP lockout (migration `20261216090000_otp_attempts`; no new dependencies)
- 2.4 Auth hardening (migration `20261216100000_refresh_tokens`: `refresh_tokens` table, `users.token_version`; shared client refresh coalescing; admin and mobile updated; removed prefilled default credentials from the admin login page; no new dependencies, `expo-secure-store` was already installed)
- 2.5 CORS 403 envelope, strict CSP + Permissions-Policy, body limits per route group, request id on every response and log line, no internals in production errors
- 2.6 Graceful shutdown (`src/lifecycle.ts`), `/ready`, process error handlers, keep-alive tuning
- 2.7 Dockerfile (multi-stage, non-root, tini), `.dockerignore`, compose (fixed volume path, healthchecks, `stack` profile, `migrate` step), `engines` Node >=20, `docs/DEPLOYMENT.md`. **Not built locally: Docker is not installed here.**
- 2.9 Indexes (migration `20261216110000_performance_indexes`), pool-size guidance + `dbPoolSize` in startup log, backup/restore/drill docs
- 2.8 `mobile/eas.json` development/staging/production profiles (renamed `preview` to `staging`), release-build guard for non-https/placeholder API URL, mobile section of `docs/DEPLOYMENT.md`
- 2.10 `ci.yml`, `deploy.yml`, `dependabot.yml`; `npm audit fix` on backend and admin (critical `proxy-addr`, `zod`, `body-parser`, `react-router`), `nodemailer` 9 to 10 (high advisories); mobile audit is report-only (Expo tooling)
- 2.11 Sentry (backend `@sentry/node`, admin `@sentry/react`, mobile `@sentry/react-native` via the Expo plugin and `getSentryExpoConfig`), shared scrubber, structured JSON logs, `reportError` with `area` tags for alert rules, `npm run sentry:test`, test pages in non-production. New dependencies: `@sentry/node`, `@sentry/react`, `@sentry/react-native`
- 2.12 `docs/RUNBOOK.md`: triage, rollback, DB restore, rotation of JWT / Razorpay keys / webhook secret, payment failures, uptime monitor setup, contacts, drills
- 2.13 Daily reconciliation (`services/reconciliation.service.ts`, tables `payment_issues` / `reconciliation_runs`, migration `20261217090000_payment_reconciliation`), admin API, admin **Payment issues** page with Run now, owner e-mail only when flagged (`OWNER_EMAIL`)
- 2.14 `backend/tests/security/` (route list generated from the app, auth/role/IDOR/validation suites). Fixed a 500 on `/api/admin/users` with a negative page. `authorize()` now tags its roles so tests can read them

## In progress
Final verification and summary

## Next
Nothing: all Phase 2 tasks are implemented

## Blockers
None.

## Findings
- 2.1: `backend/.env.example` was committed with a real-looking database password (commit `ab51f52`, and the previous version of the file) and, until this task, a real-looking `ADMIN_PASSWORD` plus a LAN IP. Both are fixed in the working tree, but **git history still contains them**. I could not inspect the other historic values (JWT, SMTP, Razorpay) from here, so treat every value that was ever in a committed `.env.example` as leaked.
- `.env` itself was never committed (`git log --diff-filter=A -- "*.env"` only lists the three `.env.example` files).
- gitleaks is not installed on this machine, so it could not be run locally. A regex scan of tracked files for Razorpay keys, private keys and cloud tokens found nothing. The hook (`.githooks/pre-commit`) and the CI step (task 2.10) run the real scan.

## Owner actions (collected)
1. **Rotate** everything that was ever in a committed `.env.example`: the Postgres password (also the old seed admin password; they were the same value), JWT secret, SMTP password, Razorpay test keys and webhook secret. Do it even though the repo is private.
2. Optional but recommended before the repo is ever shared: purge history with `git filter-repo --replace-text` (or recreate the repo) and force-push; everyone re-clones afterwards.
3. Install gitleaks locally and enable the hook once per clone: `git config core.hooksPath .githooks`.
4. **Restart the dev servers** after pulling Phase 2 (Prisma client was regenerated; `prisma generate` may have hit EPERM while `npm run dev:backend` was running) and run `npm run prisma:generate --workspace=backend` once after stopping it. Set `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `backend/.env` before the next seed; set `JWT_EXPIRES_IN="30m"` in your own `.env`.
5. **Docker** (2.7): install Docker Desktop and run the first `docker build -f backend/Dockerfile -t thara-api .`; back up local Postgres data before the compose volume path change (see `docs/DEPLOYMENT.md`).
6. **Render** (2.7/2.8): create staging and production services, environment variables, pre-deploy migration command and Razorpay webhooks as listed in `docs/DEPLOYMENT.md` section 3.
7. **EAS** (2.8): replace `REPLACE-WITH-STAGING-API-URL` in `mobile/eas.json`; confirm the `production` profile URL is the production API (it still points at the existing `fullstack-kzxl.onrender.com`). The `preview` profile was renamed `staging`.
8. **GitHub** (2.10): create `staging` and `production` environments (secret `RENDER_DEPLOY_HOOK`, variable `API_URL`, required reviewers on production), branch protection, Render auto-deploy off, optional `GITLEAKS_LICENSE` for org repos, Dependabot alerts. Details in `docs/DEPLOYMENT.md` section 8.
9. **Sentry** (2.11): create 3 projects, set DSNs per environment, `SENTRY_AUTH_TOKEN` as an EAS secret, verify the test error from each app on staging, create the alert rules. Details: `docs/DEPLOYMENT.md` section 9.
10. **Uptime + runbook** (2.12): create an uptime monitor on `/ready` (email + phone push), fill in the contacts table in `docs/RUNBOOK.md` section 8, and run the rollback and secret-rotation drills on staging.
11. **Reconciliation** (2.13): set `OWNER_EMAIL` and the SMTP variables in each environment; after the first deploy open admin, Payment issues, press Run now once and confirm it completes against live Razorpay data.
