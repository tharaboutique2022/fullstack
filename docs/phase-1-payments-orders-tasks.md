# Phase 1: Payments and Orders (task list for Claude Code)

Goal: money and stock are always correct, even when the customer loses signal, abandons payment, or two people buy the last item.

All paths are inside `backend/` unless stated. Work on a git branch (`git checkout -b phase-1-payments`) and commit after each task.

## Locked decisions (industry-standard defaults; change only if the owner says so)
| Topic | Decision | Why |
|---|---|---|
| Booking refunds | Cancel 24h or more before the appointment: full refund. Inside 24h: no in-app cancel and no automatic refund (admin can still cancel and refund manually). Admin or provider cancels: always full refund. | 24-hour notice is the common salon and service-booking norm, and it matches the current rule that the app blocks same-day cancels. |
| Starting stock | Migration sets existing in_stock items to a placeholder quantity of 10 and out_of_stock to 0. Add `lowStockThreshold` default 5. Real counts must be entered in admin before launch (tracked in the readiness checklist). | Keeps the dev data usable while forcing real inventory before go-live. |
| Unpaid orders | Auto-cancel after 30 minutes if not paid. Restore stock and coupon use. A late payment is still honored if the webhook or sync confirms it before cancel. | Standard checkout hold window (15 to 30 minutes). |
| Coupons | One use per customer by default (`perUserLimit` = 1, configurable per coupon) plus the global `maxUses`. | Prevents coupon abuse; standard in e-commerce. |
| Cash on delivery | Not in v1. Launch prepaid (online) only. Revisit after launch. | COD adds return-to-origin and fraud risk and needs a different order and stock flow. |

## How to run this in Claude Code
1. Put this file in the repo as `docs/PHASE1.md`.
2. Start Claude Code in the repo root.
3. For each task, say: "Read docs/PHASE1.md and CLAUDE.md. Implement task 1.X only. Run the type-check. Do not touch other tasks."
4. Review the diff, commit, run `/clear`, then start the next task.
5. Use Razorpay TEST keys only. Never put live keys in the repo.

Suggested CLAUDE.md (keep it this short):
```
Thara Boutique monorepo: backend (Express 5 + Prisma + Postgres), admin (React+Vite), mobile (Expo), shared (types).
Money rules: amounts in INR, Razorpay paise = amount*100. Totals are computed server-side only.
All API responses use the envelope in docs/API.md. Errors use AppError.
Run `npm run build` in backend before finishing a task. Add a Prisma migration for every schema change.
```

## Findings this phase fixes (confirmed in code)
- No Razorpay webhook; only client verify, a redirect callback and a manual sync.
- `refundPaidOrder` (order.service.ts) has an empty catch: refund failure is silent, order becomes cancelled while paymentStatus stays "paid".
- Admin `updateOrderStatus` to "cancelled" does not refund.
- `cancelBookingByUser` (booking.service.ts) has no refund at all for paid bookings.
- Payments with Razorpay status "authorized" are accepted as paid. If auto-capture is off, Razorpay releases authorized payments after a few days, so the customer is refunded while the order stays "paid".
- Booking payment callback URL carries `bookingId`, but `razorpayCallback` in payment.controller.ts only reads `orderId`, so the redirect-callback path fails for bookings. Verify and fix.
- Stock is only an in_stock/out_of_stock flag on Product and ProductVariant: no quantity, no decrement, no restore.
- Order is created and the cart cleared before payment; unpaid orders stay pending forever and a coupon use is consumed.
- `incrementCouponUsage` runs after the order transaction, so concurrent orders can exceed `maxUses`.
- Cart is read outside the order transaction.

---

## Task 1.1 Capture only: stop accepting "authorized" as paid
Files: `modules/payments/payment.service.ts` (verifyOrderPayment, syncOrderPayment, verifyBookingPayment, syncBookingPayment).
Do:
- Treat a payment as paid only when `status === 'captured'`.
- If it is `authorized`, call Razorpay capture for the exact amount, then re-fetch; also enable auto-capture in the Razorpay dashboard and keep the strict check.
Done when: an `authorized` payment never marks an order or booking as paid without a successful capture; unit test covers captured, authorized (captured after capture call) and failed.

## Task 1.2 Reliable refunds (one helper, no silent failures)
Files: `modules/payments/razorpay.service.ts`, `modules/orders/order.service.ts`, `prisma/schema.prisma`, new migration.
Do:
- Add fields to Order and Booking: `refundId String?`, `refundedAt DateTime?`, `refundError String?`, `refundAmount Decimal?`.
- Create `refundPayment(entity, amount)` helper: calls `createRazorpayRefund(paymentRef, amount)`, on success saves refundId/refundedAt/refundAmount and sets paymentStatus "refunded", on failure saves `refundError` and logs it (never swallow).
- Make the refund idempotent (skip if refundId already set; pass a receipt/notes).
- Replace the empty-catch `refundPaidOrder`.
Done when: failed refund leaves a visible `refundError` and the order shows it to admin; success sets paymentStatus "refunded".

## Task 1.3 Admin cancel refunds + valid status transitions
Files: `modules/orders/order.service.ts` (updateOrderStatus), `order.validation.ts`.
Do:
- When admin sets status "cancelled" on a paid order, call `refundPayment` (full amount) and restore stock/coupon (after tasks 1.7 and 1.9 exist).
- Add an allowed-transition map (pending -> confirmed/cancelled, confirmed -> processing/shipped/cancelled, processing -> shipped/cancelled, shipped -> delivered, delivered and cancelled are final). Reject other jumps with BAD_REQUEST.
- Add "shipped" to docs/API.md status list.
Done when: invalid transitions are rejected; admin cancel of a paid order refunds.

## Task 1.4 Booking cancellation refunds
Files: `modules/bookings/booking.service.ts` (cancelBookingByUser), booking admin status update.
Do:
- Add constant `BOOKING_FULL_REFUND_HOURS = 24`.
- User cancel: allowed only if the appointment (date + time slot) is at least 24 hours away; then refund the full paid amount via `refundPayment`. Inside 24h return a clear message to contact support. (Current code only compares the date; switch to date + time.)
- Admin cancel of a paid booking: always full refund.
- Send a notification like orders do.
Done when: cancelling a paid booking 24h+ ahead refunds in full, inside 24h is blocked for the user, admin cancel always refunds, and the user is notified.

## Task 1.5 Razorpay webhook
Files: `app.ts`, new `modules/payments/webhook.controller.ts`, `payment.routes.ts`, `razorpay.service.ts`, `.env.example`, `config/env.ts`, `docs/ENV.md`, `docs/API.md`.
Do:
- Add env `RAZORPAY_WEBHOOK_SECRET`.
- Add `POST /api/payments/razorpay/webhook` (no auth). Mount it BEFORE `express.json()` using `express.raw({ type: 'application/json' })` so the raw body can be verified with HMAC-SHA256 against the `X-Razorpay-Signature` header (constant-time compare).
- Handle events: `payment.captured`, `payment.failed`, `refund.processed`, `refund.failed`.
- Find the entity by `payload.payment.entity.order_id` matching `paymentTxnId` (or `notes.orderId` / `notes.bookingId`).
- Reuse `markOrderPaid` / `markBookingPaid` (export them). Check amount and currency like verify does.
- Must be idempotent: duplicate or late events change nothing; always return 200 quickly after valid signature.
- Send the payment-success notification from here too.
Done when: with the Razorpay dashboard test webhook, a captured payment marks the order paid and confirmed with no client call; replaying the same event does nothing; bad signature returns 400.

## Task 1.6 Fix booking redirect callback
Files: `modules/payments/payment.controller.ts` (razorpayCallback), `payment.service.ts`.
Do: read both `orderId` and `bookingId` from the query, call the matching verify function, redirect to `/complete` with the right entity.
Done when: a booking paid through the redirect flow is marked paid.

## Task 1.7 Real stock quantities
Files: `prisma/schema.prisma`, migration, `modules/products/product.service.ts`, `product.validation` (catalog.validation.ts), `modules/cart/cart.service.ts`, `modules/orders/order.service.ts`, `admin/src/pages/ProductsPage.tsx`, `shared/src` types, mobile product and cart screens.
Do:
- Add `stockQuantity Int @default(0)` and `lowStockThreshold Int @default(5)` to Product (non-variant) and ProductVariant. Keep `stockStatus` derived: in_stock if quantity > 0.
- Migration backfill: in_stock -> 10 (placeholder), out_of_stock -> 0.
- Admin product and variant forms: edit quantity and threshold; highlight low stock in the product list.
- Cart add/update: reject quantity above available stock.
- Order creation (inside the transaction): for each line run a conditional decrement (`updateMany where id = X and stockQuantity >= qty`); if count is 0, abort the transaction with a clear "Only N left" error.
- Restore stock on cancel, payment-expiry and admin cancel.
- Mobile: show "Only N left" when quantity is at or below the threshold.
Done when: two simultaneous orders for the last unit result in exactly one success; cancelling restores the unit.

## Task 1.8 Expire unpaid orders (30 minutes)
Files: new `services/orderExpiry.service.ts`, `server.ts`, `order.service.ts`.
Do:
- Background job every 5 minutes: find orders with status pending and paymentStatus pending/failed older than 30 minutes (constant `UNPAID_ORDER_EXPIRY_MINUTES = 30`). Before cancelling, sync with Razorpay; if a captured payment exists, mark it paid instead.
- Cancel the rest, restore stock and coupon redemption (tasks 1.7 and 1.9), set cancelReason "Payment not completed".
- Mobile: after failed or abandoned payment, show a "Retry payment" action on the order (initiate endpoint already exists).
Done when: abandoned orders cancel automatically and stock returns; a late payment is still honored via webhook/sync before cancel.

## Task 1.9 Atomic coupon usage + per-customer limit
Files: `modules/coupons/coupon.service.ts`, `modules/orders/order.service.ts`, `prisma/schema.prisma`, `admin/src/pages/CouponsPage.tsx`.
Do:
- Add `perUserLimit Int @default(1)` to Coupon and a `CouponRedemption` model (couponId, userId, orderId, createdAt; unique on orderId).
- Inside the order transaction: count the user's active redemptions (orders not cancelled) and reject if at `perUserLimit`; increment `usedCount` with a conditional `updateMany` (`usedCount < maxUses` or `maxUses` null) and require count 1; create the redemption.
- On cancel or expiry: delete the redemption and decrement `usedCount`.
- Admin coupon form: field for per-customer limit.
Done when: with maxUses = 1, two parallel orders cannot both use the coupon; a customer cannot reuse a one-per-customer coupon, but can again after cancelling that order.

## Task 1.10 Safer order creation
Files: `modules/orders/order.service.ts`.
Do:
- Read the cart inside the transaction and verify the items deleted equal the items ordered.
- Accept an optional `Idempotency-Key` header; store it on Order (unique per user) and return the existing order on a repeat request.
Done when: double-tapping "Place order" creates one order.

## Task 1.11 Tests for the money path
Files: new `backend/tests/`, `backend/package.json`.
Do:
- Add vitest + supertest with a separate test database (`DATABASE_URL_TEST`), Razorpay SDK mocked.
- Cover: signature verification (valid, invalid), amount mismatch, authorized vs captured, webhook (valid, bad signature, duplicate), refund success and failure paths, admin cancel refund, booking cancel refund (24h rule), stock oversell race, coupon maxUses and per-user limit, unpaid-order expiry, order totals (subtotal, discount, fee, shipping).
- Add `npm test` and run it in CI later (Phase 2).
Done when: `npm test` passes and fails if any of tasks 1.1 to 1.10 is reverted.

## Task 1.12 Docs
Update `docs/API.md` (webhook, sync/callback endpoints, shipped status, refund fields, coupon limits, error cases), `docs/ENV.md` (webhook secret), `docs/SETUP.md` (how to test webhooks locally with a tunnel or the Razorpay dashboard).

---

## Order to do the tasks
1.1 -> 1.2 -> 1.3 -> 1.4 -> 1.6 -> 1.5 -> 1.9 -> 1.7 -> 1.8 -> 1.10 -> 1.11 (write tests along the way, not only at the end) -> 1.12

Note: 1.3 refers to stock and coupon restore, which arrive in 1.7 and 1.9. Add a TODO in 1.3 and wire the restore calls when those tasks land, or do 1.7 and 1.9 before finishing 1.3.

## Before go-live (tracked here so it is not forgotten)
- Replace the placeholder stock of 10 with real quantities in admin.
- Turn on auto-capture in the Razorpay dashboard and set the webhook URL and secret.
- Re-check the refund window and unpaid-order window with the owner.

## Corrections to the earlier checklist
- Booking reschedule already exists (`rescheduleBookingByUser`), so it is no longer a missing feature.
- Booking cancel has no refund (confirmed).
