# Phase 1 progress

Source of truth for tasks: `docs/phase-1-payments-orders-tasks.md`. Order of work: harness, 1.2, 1.6, 1.5, 1.9, 1.7, 1.3, 1.4, 1.8, 1.10, 1.12.

Rules: tests only run against `DATABASE_URL_TEST` (guarded in `backend/tests/setup.ts`); every schema change has a migration; after each task run `npm run build` + `npm test` in backend (and `npx tsc --noEmit` in admin/mobile if touched), then commit.

## Done
- Task 1.1 (committed earlier)
- Harness (vitest + supertest, DATABASE_URL_TEST guard)
- Task 1.2 refunds
- Task 1.6 booking callback
- Task 1.5 webhook (tests in backend/tests/webhook.test.ts)
- Task 1.9 atomic coupons + perUserLimit (admin form updated)
- Task 1.7 stock quantities (backend, admin forms, mobile "Only N left"; cancelOrderAndRestore helper reused by 1.3/1.8)
- Task 1.3 admin cancel refunds + status transitions (shared ORDER_STATUS_TRANSITIONS, admin UI, API.md)
- Task 1.4 booking refunds (24h rule in shared/bookingTime.ts, mobile cancel button uses same rule)
- Task 1.8 unpaid-order expiry job (services/orderExpiry.service.ts, started in server.ts; mobile retry note)
- Task 1.10 safer order creation (cart read in tx, Idempotency-Key, mobile sends key)
- Task 1.12 docs (API.md, ENV.md, SETUP.md) + payment verify/sync tests

## Follow-up fixes (done)
- Refund decided from a fresh read after cancel (order user/admin, booking user/admin)
- Extra payment for an already paid order/booking refunded and recorded (webhook, verify, sync)
- Placeholder DB URL in .env.example, timingSafeEqual in verifyRazorpaySignature, admin "Retry refund"

## In progress
- (none)

## Next
(none: all tasks implemented)

## Blockers
None.

## Manual follow-ups (collected for the final summary)
- `backend/.env.example` line 1 contains what looks like a real DB password; rotate it and replace with a placeholder.
- Before go-live: real stock counts, Razorpay auto-capture + webhook URL/secret, re-check refund/unpaid windows.
