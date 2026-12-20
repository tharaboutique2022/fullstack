# Environment Variables

## Backend (`backend/.env`)

| Variable | Required | Example | Description |
|----------|----------|---------|-------------|
| `DATABASE_URL` | Yes | `postgresql://postgres:postgres@localhost:5432/ecomm_beauty_dev` | PostgreSQL connection string |
| `JWT_SECRET` | Yes | `your-long-random-secret` | Secret for signing JWT tokens |
| `JWT_EXPIRES_IN` | No | `30m` | Access-token lifetime (default 30 minutes). In production `JWT_SECRET` must be 32+ characters and not a placeholder |
| `PORT` | No | `4000` | API server port |
| `NODE_ENV` | No | `development` | `development`, `test` or `production`. Staging also runs `production`. In production the server refuses to start (readable error listing every problem) if a required value is weak or missing |
| `APP_ENV` | No | `staging` | Label only: `development`, `test`, `staging`, `production`. Shown in the startup summary |
| `PAYMENT_MODE` | No | `test` | `test` or `live`. Must match the Razorpay key prefix (`rzp_test_` / `rzp_live_`); a mismatch is refused in every environment |
| `TRUST_PROXY` | No | `1` | Number of reverse-proxy hops to trust (default `1` in production, `0` otherwise) |
| `LOG_LEVEL` | No | `debug` (dev) / `info` (prod) | Server log verbosity: `debug`, `info`, `warn`, `error` |
| `CORS_ORIGIN` | Production | `https://admin.example.com` | Allowed frontend origin(s), comma-separated. Production: required, https, not localhost/private IP |
| `APP_PUBLIC_URL` | Production | `https://api.example.com` | Public base URL of the API. Production: required, https, not localhost |
| `SMTP_HOST` / `SMTP_USER` / `SMTP_PASS` | Production | | Required in production (OTP and owner emails) |
| `ADMIN_NAME` | No | `Admin` | Seed admin display name |
| `ADMIN_EMAIL` | Seed only | `owner@yourshop.in` | Seed admin email. **No default**; the seed fails without it |
| `ADMIN_PASSWORD` | Seed only | | Seed admin password. **No default**; 12+ characters in production (8+ otherwise). Never printed |
| `RAZORPAY_KEY_ID` | Yes (payments) | `rzp_test_...` | Razorpay Key ID (Dashboard → Settings → API Keys) |
| `RAZORPAY_KEY_SECRET` | Yes (payments) | `your_secret` | Razorpay Key Secret (server only, never in mobile app) |
| `RAZORPAY_WEBHOOK_SECRET` | Yes (payments) | `whsec_...` | Secret entered when creating the webhook in Razorpay Dashboard → Settings → Webhooks. Used to verify `X-Razorpay-Signature`; without it the webhook endpoint rejects every call |
| `RAZORPAY_MERCHANT_NAME` | No | `Thara Boutique` | Name shown on Razorpay checkout |

| `LOG_FORMAT` | No | `json` | `json` (default in production) or `pretty` (default otherwise). JSON logs carry `requestId`, `userId` (never the email), `route`, `status`, `durationMs`; PII and secrets are filtered |
| `OWNER_EMAIL` | No | `owner@yourshop.in` | Receives the daily payment-reconciliation e-mail when something is flagged; empty = no e-mail |
| `SENTRY_DSN` | No | `https://<key>@o0.ingest.sentry.io/<id>` | Backend Sentry project DSN; empty disables Sentry. Must be https |
| `SENTRY_RELEASE` | No | `v1.4.0` | Release tag; defaults to Render's `RENDER_GIT_COMMIT` |
| `SENTRY_TRACES_SAMPLE_RATE` | No | `0` | 0 to 1; share of requests sent as performance traces (0 = off) |
| `STORAGE_PROVIDER` | No | `cloudinary` | `cloudinary` or `local`. Default: `local` in development, `cloudinary` in production. **`local` is refused in production** (files would vanish on each deploy). Local writes to `backend/uploads` and serves `/uploads` |
| `CLOUDINARY_CLOUD_NAME` | When `STORAGE_PROVIDER=cloudinary` | `my-shop` | From the Cloudinary dashboard |
| `CLOUDINARY_API_KEY` | When `STORAGE_PROVIDER=cloudinary` | `123456789012345` | Keep in the host's secret settings only |
| `CLOUDINARY_API_SECRET` | When `STORAGE_PROVIDER=cloudinary` | (secret) | Never logged or returned by the API |
| `CLOUDINARY_FOLDER` | No | `thara` | Root folder for uploads (default `thara`; use e.g. `thara-staging` per environment) |
| `PUSH_PROVIDER` | No | `expo` | `expo` or `log`. Default: `log` in development (prints a masked line, sends nothing), `expo` otherwise. Expo push needs no key; delivery needs the APNs/FCM credentials added with `eas credentials` |
| `IOS_APP_ID` | No | `ABCDE12345.com.tharaboutique.app` | Apple Team ID + bundle id for universal links; empty = none |
| `ANDROID_SHA256_FINGERPRINTS` | No | `AA:BB:...` | Comma-separated signing-certificate SHA-256 fingerprints for Android app links; empty = none |
| `ANDROID_PACKAGE` | No | `com.tharaboutique.app` | Android package name |
| `SMS_PROVIDER` | No | `console` (dev) / `msg91` (production) | `msg91` or `console`. Console prints the code in the server log and returns it as `devOtp`; production refuses to start with it |
| `MSG91_AUTH_KEY` | Only if `SMS_PROVIDER=msg91` | | MSG91 auth key (needs DLT approval for live SMS) |
| `MSG91_TEMPLATE_ID` | Only if `SMS_PROVIDER=msg91` | | MSG91 OTP flow template id |
| `EXPO_ACCESS_TOKEN` | No | (secret) | Only if Enhanced Push Security is on in your Expo account. Never logged |
| `DATABASE_URL_TEST` | Tests only | `postgresql://postgres:postgres@localhost:5432/ecomm_beauty_test` | **Separate** database used by `npm test`. The name must contain `test` and differ from `DATABASE_URL`; the tests refuse to run otherwise. Migrations are applied to it automatically |

Copy from `backend/.env.example` and update values before production deployment.

## Mobile (`mobile/.env`)

| Variable | Required | Example | Description |
|----------|----------|---------|-------------|
| `EXPO_PUBLIC_API_BASE_URL` | Yes | `http://192.168.1.10:4000` | Backend API URL |
| `EXPO_PUBLIC_DEBUG_API` | No | `true` | Log API requests in Metro/device console (`false` to disable) |

**Physical device (Expo Go):** use your PC's **LAN IP**, not `localhost`. `localhost` on the phone refers to the phone itself.

1. Find your PC IP: `ipconfig` (Windows) → IPv4 under Wi-Fi
2. Set `EXPO_PUBLIC_API_BASE_URL=http://<your-ip>:4000`
3. Phone and PC must be on the **same Wi-Fi**
4. Restart Expo after changing `.env`: `npx expo start --clear`

**Android emulator:** use `http://10.0.2.2:4000`

## Production notes

- Use a strong random `JWT_SECRET`
- Never commit `.env` to git
- Use managed PostgreSQL (Railway, Supabase, Render, etc.)
- Set `NODE_ENV=production`
