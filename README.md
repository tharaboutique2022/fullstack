# E-Commerce & Beauty Service Booking Application

TypeScript monorepo with shared API types, structured error handling, and TanStack Query on both frontends.

## Structure

```text
shared/    Shared API types + fetch client
backend/   Express + Prisma + PostgreSQL (TypeScript)
admin/     React + Vite admin dashboard (TypeScript + TanStack Query)
mobile/    Expo React Native app (TypeScript + TanStack Query)
docs/      Setup and API docs
```

## What it does

- **Shop**: catalogue with variants, typo-tolerant search, cart, coupons, online payment (Razorpay), order tracking, returns and refunds, wishlist, reviews, GST-ready invoices and receipts (PDF).
- **Book**: service providers, packages, time slots, online payment, reminders, reschedule and cancel.
- **Accounts**: email or phone-OTP login, push notifications, account deletion in the app and on the web.
- **Admin**: catalogue, orders, returns, bookings, customers, coupons, payment reconciliation, and **Content & Settings** (support details, fees, policy pages, app versions, maintenance mode, invoice details).
- **Public web pages** served by the API: `/legal/<privacy|terms|refund|shipping|about>`, `/delete-account`, share and app-link pages. The policy texts start as drafts and must be reviewed before launch.

## Quick start

1. Start PostgreSQL (Docker or local install)
2. Install dependencies:

```bash
npm install
```

3. Backend:

```bash
cd backend
copy .env.example .env
npx prisma migrate dev --name init
npm run db:seed
npm run dev
```

4. Admin:

```bash
cd admin
copy .env.example .env
npm run dev
```

5. Mobile:

```bash
cd mobile
copy .env.example .env
npm run start
```

## Default admin

Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `backend/.env` before `npm run db:seed` (no default credentials exist).

## API response format

Success:

```json
{
  "success": true,
  "message": "Success",
  "data": {},
  "meta": { "timestamp": "2026-06-25T10:00:00.000Z" }
}
```

Error:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": { "email": ["Invalid email address"] }
  },
  "meta": { "timestamp": "2026-06-25T10:00:00.000Z" }
}
```

## Checks

```bash
cd backend && npm run build && npm test     # tests use DATABASE_URL_TEST only
cd admin && npx tsc --noEmit
cd mobile && npx tsc --noEmit && npx expo-doctor
```

## Docs map

| File | What |
|---|---|
| [docs/SETUP.md](docs/SETUP.md) | local setup |
| [docs/API.md](docs/API.md) | every endpoint and the response envelope |
| [docs/ENV.md](docs/ENV.md) | every environment variable (one table) |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | hosting, backups, CI, mobile builds |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | operations on a bad day |
| [docs/LAUNCH.md](docs/LAUNCH.md) | go-live checklist |
| [docs/STORE_LISTING.md](docs/STORE_LISTING.md) | App Store and Google Play listing and privacy answers |
| docs/PHASE1.md to PHASE4.md | task lists and `PHASE*_PROGRESS.md` |
