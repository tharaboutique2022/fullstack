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
| `STORAGE_PROVIDER` | backend | No | `cloudinary` | `cloudinary`, `r2` or `local`. Default: `local` in development, `cloudinary` in production; `r2` is used only when you set it. **`local` is refused in production** (files would vanish on each deploy). Local writes to `backend/uploads` and serves `/uploads` |
| `CLOUDINARY_CLOUD_NAME` | backend | When `STORAGE_PROVIDER=cloudinary` | `my-shop` | From the Cloudinary dashboard |
| `CLOUDINARY_API_KEY` | backend | When `STORAGE_PROVIDER=cloudinary` | `123456789012345` | Keep in the host's secret settings only |
| `CLOUDINARY_API_SECRET` | backend | When `STORAGE_PROVIDER=cloudinary` | (secret) | Never logged or returned by the API |
| `CLOUDINARY_FOLDER` | backend | No | `thara` | Root folder for uploads (default `thara`; use e.g. `thara-staging` per environment) |
| `R2_ACCOUNT_ID` | backend | When `STORAGE_PROVIDER=r2` | `0123456789abcdef0123456789abcdef` | The 32 character Cloudflare account id (see "Cloudflare R2 setup" below) |
| `R2_ACCESS_KEY_ID` | backend | When `STORAGE_PROVIDER=r2` | (secret) | From the R2 API token. Keep in the host's secret settings only |
| `R2_SECRET_ACCESS_KEY` | backend | When `STORAGE_PROVIDER=r2` | (secret) | From the R2 API token, shown once. Never logged or returned by the API |
| `R2_BUCKET` | backend | When `STORAGE_PROVIDER=r2` | `thara-images` | Bucket name (3-63 lowercase letters, digits or `-`) |
| `R2_PUBLIC_BASE_URL` | backend | When `STORAGE_PROVIDER=r2` | `https://images.example.com` | Public address of the bucket (a custom domain in production). `https://` required in production; no query string; a trailing `/` is ignored |
| `R2_FOLDER` | backend | No | `thara` | Root folder inside the bucket (default `thara`; use e.g. `thara-staging` per environment) |
| `PUSH_PROVIDER` | backend | No | `expo` | `expo` or `log`. Default: `log` in development (prints a masked line, sends nothing), `expo` otherwise. Expo push needs no key; delivery needs the APNs/FCM credentials added with `eas credentials` |
| `IOS_APP_ID` | backend | No | `ABCDE12345.com.tharaboutique.app` | Apple Team ID + bundle id for universal links; empty = none |
| `ANDROID_SHA256_FINGERPRINTS` | backend | No | `AA:BB:...` | Comma-separated signing-certificate SHA-256 fingerprints for Android app links; empty = none |
| `ANDROID_PACKAGE` | backend | No | `com.tharaboutique.app` | Android package name |
| `SMS_PROVIDER` | backend | No | `console` (dev) / `widget` (production) | `widget`: the app sends the OTP with the MSG91 widget and the server only verifies the result (no template; the server sends no codes). `msg91`: the server sends its own code by SMS (needs a DLT template). `console`: prints the code in the server log and returns it as `devOtp`; production refuses to start with it |
| `MSG91_AUTH_KEY` | backend | When `SMS_PROVIDER=widget` or `msg91` | (secret) | Server-side MSG91 auth key, used to verify widget access tokens (and to send SMS in `msg91` mode). Never put it in the app. Widget verification works whenever this is set |
| `MSG91_TEMPLATE_ID` | backend | Only if `SMS_PROVIDER=msg91` |  | MSG91 OTP flow template id (DLT approved). Not used by the widget |
| `EXPO_ACCESS_TOKEN` | backend | No | (secret) | Only if Enhanced Push Security is on in your Expo account. Never logged |
| `DATABASE_URL_TEST` | backend | Tests only | `postgresql://postgres:postgres@localhost:5432/ecomm_beauty_test` | **Separate** database used by `npm test`. The name must contain `test` and differ from `DATABASE_URL`; the tests refuse to run otherwise. Migrations are applied to it automatically |
| `VITE_API_BASE_URL` | admin | Production | `https://api.example.com` | Backend API URL the admin site calls (default `http://localhost:4000`) |
| `VITE_APP_ENV` | admin | No | `production` | Label sent to Sentry (`development`, `staging`, `production`) |
| `VITE_RELEASE` | admin | No | `admin-1.0.0` | Release tag sent to Sentry |
| `VITE_SENTRY_DSN` | admin | No | `https://<key>@o0.ingest.sentry.io/<id>` | Admin Sentry DSN; empty disables it (a DSN only allows sending events) |
| `EXPO_PUBLIC_MSG91_WIDGET_ID` / `EXPO_PUBLIC_MSG91_WIDGET_TOKEN` | mobile | For phone OTP | | MSG91 widget ID and widget token. Public: they ship inside the app. Empty or `REPLACE-WITH-...` hides phone sign-in, linking and code-based deletion. Set in `mobile/.env` (local bundling, including development builds) and in the `eas.json` profile (staging, production). Never the auth key |
| `EXPO_PUBLIC_API_BASE_URL` | mobile | Yes | `http://192.168.1.10:4000` | Backend API URL. `auto` = this PC's LAN IP on port 4000 (development). Release builds refuse non-https or placeholder values |
| `EXPO_PUBLIC_API_PORT` | mobile | No | `4000` | API port used by `auto` |
| `EXPO_PUBLIC_DEBUG_API` | mobile | No | `true` | Log API requests in the console (`false` in release builds) |
| `EXPO_PUBLIC_APP_ENV` | mobile | No | `staging` | `development`, `staging`, `production`. Set per EAS profile; also picks the app name and app id of non-production builds (`mobile/app.config.js`) and the Sentry environment |
| `EXPO_PUBLIC_SENTRY_DSN` | mobile | No | `https://<key>@o0.ingest.sentry.io/<id>` | Mobile Sentry DSN; empty disables it |
| `EXPO_PUBLIC_LINK_HOST` | mobile | No | `links.tharaboutique.com` | Host used for universal links and share links |
| `EXPO_PUBLIC_SUPPORT_PHONE` / `EXPO_PUBLIC_SUPPORT_EMAIL` / `EXPO_PUBLIC_SUPPORT_WHATSAPP` | mobile | No | | Offline fallback for the Help screen only. The real values are edited in admin under Content & Settings and come from `/api/settings/public` |

Copy `backend/.env.example` to `backend/.env` and update values before production deployment.

## MSG91 OTP widget setup (when `SMS_PROVIDER=widget`)

**Do not deploy `widget` mode (the production default) until users have the app build with the widget (task 6.3).** Older builds ask the server for codes, so phone login, phone linking and code-based account deletion would fail.

The server needs only `MSG91_AUTH_KEY`. The widget ID and widget token belong to the app (task 6.3) and are not server variables. They ship inside the app, so treat them as public.

The app uses `@msg91comm/sendotp-react-native` (pinned to 3.2.0). It contains native code and has no Expo config plugin: React Native autolinking adds it, so it needs a new native build (not an over-the-air update), and it relies on React Native's legacy-module interop layer, so check OTP on a device after every React Native upgrade.

In the widget settings:

- **Mobile Integration: on.**
- **Captcha: off**, and invisible OTP off.
- Channel SMS; OTP length 6 (the app accepts 4 to 8 digits).

A local backend that should accept widget sign-ins needs `MSG91_AUTH_KEY` in `backend/.env` (`SMS_PROVIDER=console` does not print widget codes; MSG91 sends the SMS).

**The app sends OTPs straight to MSG91, so this API's rate limits do not protect sending.** Set the protection in the MSG91 dashboard:

- Resend count and resend time in the widget settings.
- Country restriction: allow only India ("Allow specific").
- reCAPTCHA is on by default and should stay on for web. MSG91 says it does not work in apps, and its widget API docs require it off, so the mobile widget runs without it.
- A wallet balance and monthly cap you can afford to lose to abuse; watch the widget logs and analytics.
- Demo credentials (for store review) are a fixed number and code that signs in without SMS. Use a number that owns no real data.

MSG91's published docs give no per-number or per-IP send limits. Ask MSG91 support for them before launch.

## Cloudflare R2 setup (when `STORAGE_PROVIDER=r2`)

How it stores images: R2 cannot resize, so every upload writes four objects, all under `<R2_FOLDER>/<purpose>/`: `<uuid>-full.<jpg|png|webp>` (the original, at most 2000 px; this is the URL saved in the database) and `<uuid>-thumb.webp` (200x200 crop), `<uuid>-card.webp` (600 px wide), `<uuid>-detail.webp` (1200 px wide). `imageUrlFor` in `shared` points the app and admin at the right copy. Deleting an image removes all four. Only names ending in `-full` after a UUID are treated as R2 originals; seed, local and Cloudinary URLs are never rewritten.

1. **Bucket.** Cloudflare dashboard > Storage & databases > R2 object storage (turn R2 on if asked; it needs a payment method, the free tier covers 10 GB) > Create bucket. Name it, for example, `thara-images` (this is `R2_BUCKET`). Location: Automatic or a hint close to your users.
2. **Account ID.** On the R2 overview page the "Account ID" is shown on the right (it is also in the dashboard URL after `dash.cloudflare.com/`). It is a 32 character hex string (this is `R2_ACCOUNT_ID`).
3. **API token.** R2 overview > "API Tokens" > Manage > Create Account API token (or User API token). Permission: **Object Read & Write**. Under "Specify bucket(s)" choose only your bucket. TTL: forever (or a date you will remember to renew). Create, then copy the **Access Key ID** (`R2_ACCESS_KEY_ID`) and **Secret Access Key** (`R2_SECRET_ACCESS_KEY`) immediately: the secret is shown only once. Ignore the "Token value" and the endpoint URL; the app builds the endpoint from the account id.
4. **Public domain.** Open the bucket > Settings > Public access > Custom Domains > Connect Domain. Enter a subdomain such as `images.your-domain.com` (the domain must already be on Cloudflare DNS in the same account), confirm, and wait until the status is **Active**. That address is `R2_PUBLIC_BASE_URL`, for example `https://images.your-domain.com`. Use the custom domain in production: the free `r2.dev` address (enable it under Public access > R2.dev subdomain) is rate limited and meant for testing only.
5. **Set the variables** on the host (Render > Environment) or in `backend/.env`: `STORAGE_PROVIDER=r2`, the five `R2_*` values above and, if you want a separate folder per environment, `R2_FOLDER` (for example `thara-staging`). Restart the backend; it refuses to start and lists what is missing or malformed.
6. **Check it.** In admin, upload a product image. In the bucket you should see four objects for it, and the image URL in the product should start with `R2_PUBLIC_BASE_URL` and end in `-full.jpg` (or `.png`/`.webp`). Open the same URL with `-full.jpg` replaced by `-thumb.webp` in a browser: you should get a small square picture.

Things to know:
- Switching the provider does not move existing images. Their URLs are stored in the database, so old Cloudinary or local images keep showing as long as they stay where they are (keep the Cloudinary account while any product or provider still uses it).
- The daily image cleanup deletes through the provider that is active now. After a switch it will not remove old Cloudinary or local files that become unused; remove those by hand from that service if you care about the space.
- No CORS setting is needed; the app loads images directly as pictures.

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
