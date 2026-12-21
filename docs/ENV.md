# Environment Variables

One table for every variable in the project. "App" says where it is set: `backend` = `backend/.env` or the host's environment settings (Render); `admin` = admin build environment; `mobile` = `mobile/.env` locally and `env` of each profile in `mobile/eas.json` for builds. Only `VITE_*` and `EXPO_PUBLIC_*` values are readable by anyone who opens the admin site or unpacks the app, so never put a secret in them.

| Variable | App | Required | Example | Description |
|----------|-----|----------|---------|-------------|
| `DATABASE_URL` | backend | Yes | `postgresql://postgres:postgres@localhost:5432/ecomm_beauty_dev` | PostgreSQL connection string |
| `JWT_SECRET` | backend | Yes | `your-long-random-secret` | Secret for signing JWT tokens |
| `JWT_EXPIRES_IN` | backend | No | `30m` | Access-token lifetime (default 30 minutes). In production `JWT_SECRET` must be 32+ characters and not a placeholder |
| `PORT` | backend | No | `4000` | API server port |
| `NODE_ENV` | backend | No | `development` | `development`, `test` or `production`. Staging also runs `production`. In production the server refuses to start (readable error listing every problem) if a required value is weak or missing |
| `APP_ENV` | backend | No | `staging` | Label only: `development`, `test`, `staging`, `production`. Shown in the startup summary |
| `PAYMENT_MODE` | backend | No | `test` | `test` or `live`. Must match the Razorpay key prefix (`rzp_test_` / `rzp_live_`); a mismatch is refused in every environment |
| `TRUST_PROXY` | backend | No | `1` | Number of reverse-proxy hops to trust (default `1` in production, `0` otherwise) |
| `LOG_LEVEL` | backend | No | `debug` (dev) / `info` (prod) | Server log verbosity: `debug`, `info`, `warn`, `error` |
| `CORS_ORIGIN` | backend | Production | `https://admin.example.com` | Allowed frontend origin(s), comma-separated. Production: required, https, not localhost/private IP |
| `APP_PUBLIC_URL` | backend | Production | `https://api.example.com` | Public base URL of the API. Production: required, https, not localhost |
| `SMTP_HOST` / `SMTP_USER` / `SMTP_PASS` | backend | Production |  | Required in production (OTP and owner emails) |
| `SMTP_PORT` | backend | No | `587` | SMTP port (465 uses TLS) |
| `SMTP_FROM` | backend | No | `Thara Boutique <noreply@example.com>` | From address of every email, including invoices and receipts |
| `APP_NAME` | backend | No | `Thara Boutique` | Name used in emails, invoices and public pages |
| `ADMIN_NAME` | backend | No | `Admin` | Seed admin display name |
| `ADMIN_EMAIL` | backend | Seed only | `owner@yourshop.in` | Seed admin email. **No default**; the seed fails without it |
| `ADMIN_PASSWORD` | backend | Seed only |  | Seed admin password. **No default**; 12+ characters in production (8+ otherwise). Never printed |
| `RAZORPAY_KEY_ID` | backend | Yes (payments) | `rzp_test_...` | Razorpay Key ID (Dashboard → Settings → API Keys) |
| `RAZORPAY_KEY_SECRET` | backend | Yes (payments) | `your_secret` | Razorpay Key Secret (server only, never in mobile app) |
| `RAZORPAY_WEBHOOK_SECRET` | backend | Yes (payments) | `whsec_...` | Secret entered when creating the webhook in Razorpay Dashboard → Settings → Webhooks. Used to verify `X-Razorpay-Signature`; without it the webhook endpoint rejects every call |
| `RAZORPAY_MERCHANT_NAME` | backend | No | `Thara Boutique` | Name shown on Razorpay checkout |
| `LOG_FORMAT` | backend | No | `json` | `json` (default in production) or `pretty` (default otherwise). JSON logs carry `requestId`, `userId` (never the email), `route`, `status`, `durationMs`; PII and secrets are filtered |
| `OWNER_EMAIL` | backend | No | `owner@yourshop.in` | Receives the daily payment-reconciliation e-mail when something is flagged, and the daily low-stock list (08:00 IST); empty = no e-mail |
| `SENTRY_DSN` | backend | No | `https://<key>@o0.ingest.sentry.io/<id>` | Backend Sentry project DSN; empty disables Sentry. Must be https |
| `SENTRY_RELEASE` | backend | No | `v1.4.0` | Release tag; defaults to Render's `RENDER_GIT_COMMIT` |
| `SENTRY_TRACES_SAMPLE_RATE` | backend | No | `0` | 0 to 1; share of requests sent as performance traces (0 = off) |
| `STORAGE_PROVIDER` | backend | No | `cloudinary` | `cloudinary` or `local`. Default: `local` in development, `cloudinary` in production. **`local` is refused in production** (files would vanish on each deploy). Local writes to `backend/uploads` and serves `/uploads` |
| `CLOUDINARY_CLOUD_NAME` | backend | When `STORAGE_PROVIDER=cloudinary` | `my-shop` | From the Cloudinary dashboard |
| `CLOUDINARY_API_KEY` | backend | When `STORAGE_PROVIDER=cloudinary` | `123456789012345` | Keep in the host's secret settings only |
| `CLOUDINARY_API_SECRET` | backend | When `STORAGE_PROVIDER=cloudinary` | (secret) | Never logged or returned by the API |
| `CLOUDINARY_FOLDER` | backend | No | `thara` | Root folder for uploads (default `thara`; use e.g. `thara-staging` per environment) |
| `PUSH_PROVIDER` | backend | No | `expo` | `expo` or `log`. Default: `log` in development (prints a masked line, sends nothing), `expo` otherwise. Expo push needs no key; delivery needs the APNs/FCM credentials added with `eas credentials` |
| `IOS_APP_ID` | backend | No | `ABCDE12345.com.tharaboutique.app` | Apple Team ID + bundle id for universal links; empty = none |
| `ANDROID_SHA256_FINGERPRINTS` | backend | No | `AA:BB:...` | Comma-separated signing-certificate SHA-256 fingerprints for Android app links; empty = none |
| `ANDROID_PACKAGE` | backend | No | `com.tharaboutique.app` | Android package name |
| `SMS_PROVIDER` | backend | No | `console` (dev) / `msg91` (production) | `msg91` or `console`. Console prints the code in the server log and returns it as `devOtp`; production refuses to start with it |
| `MSG91_AUTH_KEY` | backend | Only if `SMS_PROVIDER=msg91` |  | MSG91 auth key (needs DLT approval for live SMS) |
| `MSG91_TEMPLATE_ID` | backend | Only if `SMS_PROVIDER=msg91` |  | MSG91 OTP flow template id |
| `EXPO_ACCESS_TOKEN` | backend | No | (secret) | Only if Enhanced Push Security is on in your Expo account. Never logged |
| `DATABASE_URL_TEST` | backend | Tests only | `postgresql://postgres:postgres@localhost:5432/ecomm_beauty_test` | **Separate** database used by `npm test`. The name must contain `test` and differ from `DATABASE_URL`; the tests refuse to run otherwise. Migrations are applied to it automatically |
| `VITE_API_BASE_URL` | admin | Production | `https://api.example.com` | Backend API URL the admin site calls (default `http://localhost:4000`) |
| `VITE_APP_ENV` | admin | No | `production` | Label sent to Sentry (`development`, `staging`, `production`) |
| `VITE_RELEASE` | admin | No | `admin-1.0.0` | Release tag sent to Sentry |
| `VITE_SENTRY_DSN` | admin | No | `https://<key>@o0.ingest.sentry.io/<id>` | Admin Sentry DSN; empty disables it (a DSN only allows sending events) |
| `EXPO_PUBLIC_API_BASE_URL` | mobile | Yes | `http://192.168.1.10:4000` | Backend API URL. `auto` = this PC's LAN IP on port 4000 (development). Release builds refuse non-https or placeholder values |
| `EXPO_PUBLIC_API_PORT` | mobile | No | `4000` | API port used by `auto` |
| `EXPO_PUBLIC_DEBUG_API` | mobile | No | `true` | Log API requests in the console (`false` in release builds) |
| `EXPO_PUBLIC_APP_ENV` | mobile | No | `staging` | `development`, `staging`, `production`. Set per EAS profile; also picks the app name and app id of non-production builds (`mobile/app.config.js`) and the Sentry environment |
| `EXPO_PUBLIC_SENTRY_DSN` | mobile | No | `https://<key>@o0.ingest.sentry.io/<id>` | Mobile Sentry DSN; empty disables it |
| `EXPO_PUBLIC_LINK_HOST` | mobile | No | `links.tharaboutique.com` | Host used for universal links and share links |
| `EXPO_PUBLIC_SUPPORT_PHONE` / `EXPO_PUBLIC_SUPPORT_EMAIL` / `EXPO_PUBLIC_SUPPORT_WHATSAPP` | mobile | No | | Offline fallback for the Help screen only. The real values are edited in admin under Content & Settings and come from `/api/settings/public` |

Copy `backend/.env.example` to `backend/.env` and update values before production deployment.

## Not environment variables (edited in admin, stored in the database)

Phase 4 added no new environment variable. These are saved in admin > **Content & Settings** (table `app_settings`), take effect at once and never need a redeploy:

- support email, phone, WhatsApp number, support hours and the FAQ;
- flat shipping fee, platform fee and the optional "free shipping above" amount;
- minimum and latest app version for iOS and Android, store links, maintenance mode and its message;
- invoice details: GSTIN, legal name, registered address, state and GST rate. With no GSTIN the app issues plain receipts;
- the text of the privacy, terms, refund, shipping and about pages (public at `/legal/<name>`). They start as **drafts, review before launch**.

## Mobile on a real phone

**Physical device (Expo Go):** use your PC's **LAN IP**, not `localhost`. Find it with `ipconfig` (IPv4 under Wi-Fi), set `EXPO_PUBLIC_API_BASE_URL=http://<your-ip>:4000`, keep phone and PC on the same Wi-Fi and restart Expo with `npx expo start --clear`. **Android emulator:** `http://10.0.2.2:4000`.

## Production notes

- Use a strong random `JWT_SECRET`; never commit `.env`; use managed PostgreSQL; set `NODE_ENV=production`.
