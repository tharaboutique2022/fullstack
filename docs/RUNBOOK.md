# Runbook

For the owner on a bad day. Every section is written so it can be followed top to bottom without knowing the code. Do the **drills** (section 9) on staging before launch.

Fill in section 8 (contacts) first. Nothing here contains a secret; secrets live only in the Render dashboard.

## 0. Quick triage (2 minutes)

1. Open `https://<api>/ready`. `200` = API and database are fine. `503` = database down or the service is restarting. No answer = service down.
2. Render dashboard, the service: **Events** (was there a deploy just now?) and **Logs** (search the `requestId` the user can quote, or `"level":"error"`).
3. Sentry: new issues in the last hour, filter by tag `area` (`http`, `webhook`, `refund`, `expiry`, `reconciliation`, `process`).
4. Razorpay dashboard: **Webhooks** (delivery log) and the payment itself.
5. Admin site, **Payment issues** (reconciliation, task 2.13): anything flagged.

| Symptom | Go to |
|---|---|
| Site/app errors right after a deploy | 1. Roll back |
| `/ready` is 503, database errors in logs | 2. Database |
| Customers paid but order still unpaid / refunds not arriving | 5. Payments |
| A secret leaked or someone left | 4. Rotate secrets |

## 1. Roll back a deploy

Code rollback is fast and safe. Database changes are **not** rolled back automatically.

1. Render, service, **Events** (or **Deploys**), find the last good deploy, **Rollback** (menu next to it). Render re-deploys that exact image; the old container takes traffic only after it is healthy (`/ready`).
2. If deploys run from GitHub Actions: also stop new ones by disabling the `Deploy` workflow (Actions, Deploy, "..." menu, Disable) until fixed, otherwise the next push to `main` redeploys the bad code. Re-enable after the fix.
3. Check `/ready` and send one test request through the admin site.
4. **Did the bad release include a migration?** Look at `backend/prisma/migrations` for new folders in that release.
   - Migrations are written to be backwards compatible (added columns/tables/indexes only), so the previous code runs fine on the new schema: nothing more to do.
   - If a migration itself was destructive or broke data: do **not** hand-edit production. Restore from backup into a new database (section 3), verify it, then repoint `DATABASE_URL`.
5. Write down what happened in the incident log (section 10).

Mobile app: store builds cannot be rolled back. Ship a fixed build; for JavaScript-only fixes publish an EAS Update to the `production` channel (or republish the previous update with `eas update:republish`).

## 2. Database is down or slow

1. Render, the Postgres instance: status, **Metrics** (connections, CPU, disk). Full disk or "too many connections" are the usual causes.
2. Too many connections: lower `connection_limit` in `DATABASE_URL` (see `docs/DEPLOYMENT.md` section 6) or restart the API service, which drops stale connections.
3. Instance gone or corrupted: restore (section 3).
4. While it is down `/ready` returns 503 and customers see errors; payments in flight are safe: Razorpay keeps retrying webhooks for up to 24 hours, and handlers are idempotent.

## 3. Restore the database

Always restore into a **new, empty** database, verify, then switch. Never restore over production.

1. Render, Postgres, **Backups**: pick the backup (or point-in-time) and restore into a **new instance**. Or from a manual dump:
   ```powershell
   createdb thara_restore
   pg_restore --no-owner --no-privileges -d "<new database url>" thara-prod-YYYYMMDD.dump
   ```
2. Check against a local API: sign in as admin, compare order, booking and payment counts with the Razorpay dashboard.
3. Put the new connection string into the service's `DATABASE_URL` and deploy/restart.
4. Run the reconciliation (admin, **Payment issues**, **Run now**): it compares the last 72 hours with Razorpay. For anything older than the backup's timestamp, export captured payments from Razorpay and compare by hand.
5. Keep the old instance for a few days, then delete it.

## 4. Rotate secrets

General rule: change it in the Render dashboard (never in git, chat or e-mail), deploy, verify, then revoke the old value at the provider. If a secret may have leaked, do this **immediately**, not at a convenient time.

### JWT secret (`JWT_SECRET`)
1. Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`.
2. Set `JWT_SECRET` in Render, deploy.
3. Effect: every access token (30 minutes) becomes invalid. Apps then use their refresh token (stored hashed in the database, not signed with this secret) and silently get a new access token, so most users notice nothing.
4. To also **sign everyone out** (suspected account takeover): run once against the database
   ```sql
   UPDATE users SET token_version = token_version + 1;
   UPDATE refresh_tokens SET revoked_at = now() WHERE revoked_at IS NULL;
   ```
5. Verify: sign in to admin, open an order.

### Razorpay API keys (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`)
1. Razorpay dashboard (correct mode: **Test** for staging, **Live** for production), Account & Settings, API Keys, generate a new key. Download/copy the secret now: it is shown once.
2. Put **both** values in Render, deploy. `PAYMENT_MODE` must still match the key prefix or the server refuses to start (`rzp_test_` / `rzp_live_`).
3. Do it at a quiet hour. A customer who opened checkout with the old key may fail the signature check on return; the webhook still marks that order paid, and the unpaid-order expiry job checks Razorpay before cancelling anything.
4. Razorpay: expire/delete the old key after verifying a small test payment.

### Razorpay webhook secret (`RAZORPAY_WEBHOOK_SECRET`)
1. Razorpay, Webhooks, edit the webhook, set a new secret (generate 32+ random characters).
2. Immediately set the same value in Render and deploy. Events delivered in between are rejected and **retried by Razorpay**, so nothing is lost.
3. Verify: Razorpay webhook page, "Test webhook" or a small payment; the delivery must show `200`.

### Database password, SMTP password
Change at the provider, update `DATABASE_URL` / `SMTP_PASS` in Render, deploy. For the database, update the Render service first only if the provider supports two valid passwords; otherwise expect a minute of errors.

### Leaked in git
Rotate everything that was in the file (all of the above), then follow the history-cleanup note in `docs/PHASE2_PROGRESS.md`.

## 5. Payments are failing

1. Is it Razorpay? Check their status page and the dashboard. If Razorpay is down, nothing to fix on our side; customers can retry later. Unpaid orders are cancelled automatically only after 30 minutes **and** after Razorpay confirms no captured payment.
2. Is it our API? `/ready`, Sentry `area:webhook`.
3. **Key/mode mismatch**: production must run live keys with `PAYMENT_MODE=live`, staging test keys with `PAYMENT_MODE=test`. The server refuses to start otherwise, so a running service is consistent.
4. Webhook not arriving: Razorpay, Webhooks, check URL (`https://<api>/api/payments/razorpay/webhook`), active events (`payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`) and recent deliveries. A `4xx` delivery usually means a wrong secret (section 4). Use **Resend** on missed deliveries.
5. Customer paid but order shows unpaid: wait for the webhook; the app's "sync" also re-checks with Razorpay. If still unpaid, open the order in admin and use **Payment issues** (reconciliation) to confirm the payment exists, then sync from the order. Do not mark paid by editing the database.
6. Refund failed (`refundError` on an order/booking, or Sentry `area:refund`): admin, the order/booking, **Retry refund**. If Razorpay keeps rejecting it (for example the payment is older than the refund window or already refunded), refund from the Razorpay dashboard and record the refund id in the order notes.
7. Duplicate payment for one order: the system refunds the extra payment automatically and records it; **Payment issues** lists any that failed.
8. Money check: after any incident, run reconciliation (**Run now**) and make sure the list is empty or explained.

### Push notifications are not arriving (task 3.2)

1. The in-app notification and email are independent of push; if those work, only push is broken. Orders and bookings are never affected by a push failure.
2. Sentry `area:push` / `area:notification`. `Expo rejected a push: ...` lists Expo's reason (for example `InvalidCredentials`: the APNs key or FCM credentials are missing or wrong; fix them with `eas credentials` for that build profile, no API change needed).
3. Customer side: push cannot work in Expo Go or on simulators, needs the notification permission and the matching preference (Account, Notification settings). Offers are off by default.
4. `PUSH_PROVIDER=log` sends nothing (development default). Production must use `expo`.
5. Dead devices clean themselves up: the 15-minute receipts job deletes tokens Expo reports as `DeviceNotRegistered`.

## 6. Uptime monitoring

Owner action (any monitor works; UptimeRobot and Better Stack have free tiers):

- Monitor type HTTP(s), URL `https://<api>/ready`, interval 1 to 5 minutes, expect status `200`, also keyword `"ready"`.
- Alert contacts: your email **and** the monitor's mobile app push (install the app, enable notifications). Add a second contact if you have one.
- Create one monitor per environment (staging alerts can be email only).
- Render's free web services sleep when idle, which makes a monitor fail and wakes the service; use a paid always-on plan for production.
- Also set Render's own **Health Check Path** to `/ready` and its failure notifications to email.

## 7. Releasing safely (checklist)

1. CI green on `main`; staging deployed automatically; test a payment with Razorpay **test** cards on staging.
2. Approve the production deploy in GitHub (Actions, Deploy, Review deployments).
3. Watch `/ready` and Sentry for 15 minutes.
4. If anything is off, roll back (section 1) first, investigate after.

## 8. Contacts (fill in)

| Who | Name / link | Phone / email |
|---|---|---|
| Owner (decides on refunds and shutdowns) | | |
| Developer / on call | | |
| Render support | https://render.com/support | |
| Razorpay support / account manager | https://razorpay.com/support | |
| Domain / DNS provider | | |
| Email (SMTP) provider | | |

## 9. Drills (do on staging before launch, then every quarter)

**Rollback drill (20 min)**
1. Deploy a deliberately broken change to staging (for example set a wrong `DATABASE_URL`), confirm `/ready` fails and the monitor alerts you.
2. Follow section 1 and roll back. Confirm `/ready` is 200 and the alert clears.

**Secret rotation drill (20 min)**
1. Rotate the staging `JWT_SECRET` (section 4). Confirm the admin site keeps working without a new login and that the old tokens stop working.
2. Rotate the staging webhook secret in Razorpay and Render. Make a test-mode payment; confirm the delivery shows `200`.

**Restore drill**: see `docs/DEPLOYMENT.md` section 6.

## 10. Incident log

Keep a dated list (date, what broke, how long, cause, what changed). A few lines each. Review it quarterly.

## 11. Phase 4 operations

**Maintenance mode / blocking an old app version.** Admin > Content & Settings > "App versions and maintenance": tick *Maintenance mode* and save to show every app user a "Back soon" screen with your message (apps re-check when they come to the foreground); untick to reopen. To force an update, raise the platform's *minimum version*; the app then shows a blocking Update screen with the store link. The apps fail open: if `GET /api/app-config` itself is down the app still opens.

**Fees look wrong.** New orders use the fee settings at the moment of ordering; old orders keep what they were charged. Check admin > Content & Settings > Order fees.

**Invoice or receipt missing.** Issuing never blocks a payment. If it failed, the error is in the logs ("invoice issue failed"); the invoice is created the next time the customer or an admin opens the order's invoices. Numbers are gap-free per financial year; never edit the `invoices` or `invoice_counters` tables by hand. To switch from receipts to GST invoices, fill GSTIN, legal name, address and state in admin; only invoices issued afterwards change, old ones keep their snapshot.

**Account deletion requests by email.** People who lost the app use the form at `/delete-account`; it emails `OWNER_EMAIL`. Confirm the requester owns that email (reply and wait for an answer), then ask them to sign in and delete in the app, or, if they cannot, anonymize the user in a database shell by the same rules as `accountDeletion.service.ts` (do not delete the row: orders and invoices point to it). An account with an undelivered order or upcoming booking cannot be deleted until it is finished or cancelled.

**Policy page changes.** Edit in admin; the public page and the app update at once. Keep a copy of what the text said when a customer accepted it if your lawyer asks.

## 12. Phase 5 operations

**Roles.** The first owner is the old admin account. Create the others in admin > Staff (owner only). Deactivating someone signs them out immediately; the last active owner cannot be demoted or deactivated. If every owner is locked out, set one back in a database shell: `UPDATE users SET role = 'owner', deactivated_at = NULL WHERE email = '...'`.

**Activity log.** Admin > Activity log shows every admin write (who, what, before and after, IP). Passwords, emails and phone numbers are removed before saving. Rows are deleted after 365 days by a daily job.

**Low-stock email.** Sent once per India day from 08:00 to `OWNER_EMAIL` (claimed in `digest_runs` with kind `low_stock`, so several instances do not double-send). To resend today, delete that row. No `OWNER_EMAIL` means no email.

**Broadcasts.** Three per India day, only to customers who allowed offers. Always send a test first. A broadcast stuck on "sending" after a restart is marked failed on the next start; the history page shows how many customers were processed.

**Exports.** Owner only, streamed. Each export is in the activity log. Treat the files as customer data: open them from your own device and delete them when done.

**Banners.** Images are checked by the media cleanup job like any other image, so deleting a banner frees its image after a day.
