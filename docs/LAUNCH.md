# Launch runbook (go-live)

Do these in order. Tick each box as you go. Everything marked **(you)** needs your accounts or your decision; nothing here needs a secret to be typed into a chat or committed to git.

## 0. Before launch day
- [ ] Phases 1 to 4 merged to `main`; CI green (backend build + tests, admin and mobile `tsc`, gitleaks, audit).
- [ ] **(you)** Policy pages reviewed (ideally by a lawyer) and saved in admin > Content & Settings. The built-in text is a draft. Until saved, `/legal/*` still shows "Draft, review before launch".
- [ ] **(you)** Decide GST: with a GSTIN, fill GSTIN, legal name, registered address and state in admin; without one the app issues plain receipts. Do this **before** the first real order so the first invoice is the right kind.
- [ ] **(you)** Real products, photos, service providers and their time slots entered through admin.
- [ ] **(you)** Domain for the API (and admin) pointed at the host; https works.
- [ ] **(you)** Apple Developer and Google Play Console accounts approved (can take days). Razorpay KYC finished.
- [ ] Restore drill done once (docs/RUNBOOK.md section 9).

## 1. Production services
- [ ] Production Render service and a **separate** production Postgres exist (never share with staging or tests).
- [ ] Environment on the host (see docs/ENV.md): `NODE_ENV=production`, `APP_ENV=production`, `PAYMENT_MODE=live`, `DATABASE_URL`, a fresh 32+ character `JWT_SECRET`, `CORS_ORIGIN` (admin origin), `APP_PUBLIC_URL`, SMTP settings, `SMS_PROVIDER=widget` with `MSG91_AUTH_KEY` (dashboard protections in docs/ENV.md; only once the app build with the widget (task 6.3) is the one users have, otherwise `SMS_PROVIDER=msg91` with its key and template), `STORAGE_PROVIDER=cloudinary` with its keys (or `STORAGE_PROVIDER=r2` with `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `R2_PUBLIC_BASE_URL`; setup steps in docs/ENV.md), `OWNER_EMAIL`, `SENTRY_DSN`, deep-link values (`IOS_APP_ID`, `ANDROID_SHA256_FINGERPRINTS`, `ANDROID_PACKAGE`). The server refuses to start in production if something required is weak or missing and lists every problem.

- [ ] **(you, only if `STORAGE_PROVIDER=r2`)** In admin, upload one product image and check the bucket holds its four objects (`-full`, `-thumb`, `-card`, `-detail`) and the saved URL opens on your public image domain. Old Cloudinary images keep working but are not moved.

## 2. Razorpay live
- [ ] **(you)** Switch to live mode in Razorpay, create live API keys. Put `RAZORPAY_KEY_ID` (`rzp_live_...`) and `RAZORPAY_KEY_SECRET` in the host environment only. `PAYMENT_MODE=live` must match the key prefix or the server refuses to start.
- [ ] Create the live webhook: URL `https://<api-domain>/api/payments/razorpay/webhook`, events `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed` (the events listed in docs/API.md), a new secret saved as `RAZORPAY_WEBHOOK_SECRET`.
- [ ] Redeploy so the new keys load.

## 3. Database and first deploy
- [ ] Deploy the release. The container applies migrations with `prisma migrate deploy` (check the deploy log shows the Phase 4 migrations: `app_settings_content_pages`, `user_deleted_at`, `invoices`).
- [ ] **Do not seed demo data.** Do not run `npm run db:seed` against production unless it is only used to create the admin (see next step).
- [ ] Create the real admin: set `ADMIN_EMAIL`, `ADMIN_PASSWORD` (12+ characters) once in the host shell for the seed command, run it, then remove `ADMIN_PASSWORD` from the environment. Sign in to admin and change nothing else yet.
- [ ] Check there are no test customers, products or coupons: admin > Customers, Products, Coupons.

## 4. Settings in admin
- [ ] Content & Settings: support email, phone, WhatsApp, hours; FAQ; flat shipping fee, platform fee, free-shipping threshold; policy pages saved; invoice details (or leave GSTIN empty for receipts).
- [ ] App versions: set iOS and Android minimum and latest to the version you are shipping (`1.0.0`), set the store URLs after the apps are live. Maintenance mode **off**.

## 5. Smoke test
```powershell
node scripts/smoke.mjs https://<api-domain>
```
- [ ] All checks pass (health, ready, products, app-config, public settings, privacy page, delete-account page, login route). To also prove a real login: set `SMOKE_EMAIL` and `SMOKE_PASSWORD` in your own shell session first (they are never printed).
- [ ] The smoke output must not say "still the draft text" for the privacy page.
- [ ] Open the admin site on the real domain and sign in. Open `https://<api-domain>/legal/refund` and `https://<api-domain>/delete-account` in a browser.

## 6. One real small order and refund
- [ ] **(you)** Add a cheap real product (or a Rs. 10 item) and place an order from the app with a real UPI payment. Confirm: order becomes paid and confirmed, the receipt or invoice PDF arrives by email and downloads in the app, the admin order shows it under Invoices.
- [ ] Cancel it from admin (or mark it delivered and use a return) and check the refund reaches your bank, the order shows refunded, and a credit note exists if it was a return.
- [ ] Admin > Payment issues is empty; Razorpay webhook log shows 200 responses.
- [ ] Create a test account in the app and delete it (Account > Delete account) to prove the flow, then confirm the user no longer appears in admin > Customers.

## 7. Build and submit the apps
- [ ] `mobile/eas.json`: production API URL correct; staging placeholder replaced; Apple `ascAppId` filled. Sentry DSN added to the production profile `env` if you use it.
- [ ] `cd mobile; npx eas-cli build --profile production --platform all` (build numbers auto-increment).
- [ ] Install the store-signed internal build on a real phone and repeat step 6 (order, return, booking, account deletion).
- [ ] Fill the store listings from docs/STORE_LISTING.md (descriptions, privacy answers, URLs, screenshots, review notes with a test account that points at a test-mode backend).
- [ ] `npx eas-cli submit --profile production --platform ios` and `--platform android`, then wait for review.
- [ ] After approval: put the store URLs and the live version in admin > Content & Settings > App versions.

## 8. Monitoring check
- [ ] Uptime monitor on `https://<api-domain>/ready` (docs/RUNBOOK.md section 6) and it alerts you.
- [ ] Sentry: send the test error (non-production only) in staging; in production confirm the project receives events with `environment=production`.
- [ ] `OWNER_EMAIL` receives the daily reconciliation email when something is flagged (docs/RUNBOOK.md section 5).
- [ ] Database backups on and one restore tested.

## 9. Rollback
- **Bad deploy:** Render > service > Events > Rollback to the last good deploy; check `/ready`. Migrations in this project are additive, so old code runs on the new schema (docs/RUNBOOK.md section 1).
- **Bad data or migration:** restore the latest backup into a new database, verify, then repoint `DATABASE_URL` (docs/RUNBOOK.md section 3).
- **Bad mobile build:** store builds cannot be rolled back. Raise nothing; ship a fix. For JavaScript-only fixes publish an EAS Update to `production`. To stop a broken release being used, raise the minimum version in admin only after the fixed build is live.
- **Need everyone out quickly:** admin > Content & Settings > Maintenance mode on.
- **Payments misbehaving:** switch the webhook off in Razorpay only as a last resort; run the reconciliation from admin > Payment issues afterwards.

## 10. After launch (first week)
- [ ] Check admin > Payment issues and the Razorpay dashboard every day.
- [ ] Read Sentry daily; read store reviews and support email.
- [ ] Nothing else is deployed on Fridays.
