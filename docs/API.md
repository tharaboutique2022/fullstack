# API Reference

Base URL: `http://localhost:4000`

## Response contract

All endpoints return a consistent JSON envelope.

### Success

```json
{
  "success": true,
  "message": "Products fetched successfully",
  "data": {},
  "meta": {
    "timestamp": "2026-06-25T10:00:00.000Z",
    "pagination": {
      "page": 1,
      "limit": 10,
      "total": 25,
      "totalPages": 3
    }
  }
}
```

### Error

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": {
      "email": ["Invalid email address"]
    }
  },
  "meta": {
    "timestamp": "2026-06-25T10:00:00.000Z"
  }
}
```

### Error codes

| Code | HTTP | Meaning |
|------|------|---------|
| `VALIDATION_ERROR` | 400 | Invalid request body/query |
| `BAD_REQUEST` | 400 | Business rule violation |
| `UNAUTHORIZED` | 401 | Missing/invalid token |
| `FORBIDDEN` | 403 | Insufficient role |
| `NOT_FOUND` | 404 | Resource/route not found |
| `CONFLICT` | 409 | Duplicate record |
| `TOO_MANY_REQUESTS` | 429 | Rate limit exceeded |
| `INTERNAL_ERROR` | 500 | Unexpected server error |

Protected routes require:

```text
Authorization: Bearer <token>
```

## Health

| Method | Endpoint | Auth |
|--------|----------|------|
| GET | `/health` | No |

## Auth

| Method | Endpoint | Auth | Body |
|--------|----------|------|------|
| POST | `/api/auth/register` | No | `{ name, email, phone?, password }` |
| POST | `/api/auth/login` | No | `{ email, password }` → `{ user, token, refreshToken }` |
| POST | `/api/auth/refresh` | No | `{ refreshToken }` → new `{ user, token, refreshToken }`. The old refresh token stops working |
| POST | `/api/auth/logout` | No | `{ refreshToken }` — revokes that session; always 200 |
| PATCH | `/api/auth/me/password` | User | `{ currentPassword, newPassword }` → fresh `{ user, token, refreshToken }`; every other device is signed out |
| POST | `/api/auth/forgot-password` | No | `{ email }` — returns `{ message, devOtp? }` in non-production |
| POST | `/api/auth/reset-password` | No | `{ email, otp, password }` |
| GET | `/api/auth/me` | User | - |

### Sessions (task 2.4)

- `token` is a JWT valid for **30 minutes** (`JWT_EXPIRES_IN`) and carries the user's `tokenVersion`; bumping that column (password change/reset) invalidates all older access tokens at once.
- `refreshToken` is 48 random bytes, stored only as a SHA-256 hash, **single use**, valid 7 days for admins and 30 days for customers.
- Reusing a spent or revoked refresh token revokes the whole login chain (both the thief and the owner must sign in again). Clients must therefore never send two refreshes with the same token at once; the shared client coalesces them.
- Clients retry a request once after a 401 following a successful refresh. Mobile keeps both tokens in `expo-secure-store`; the admin keeps the access token in memory and the refresh token in localStorage.
- Existing sessions with a 7-day token from before this change keep working until they expire, because tokens without a version count as version 0.

### Phone OTP with the MSG91 widget (task 6.2)

The app sends and checks the OTP with MSG91 and passes the resulting `accessToken` here. The server verifies it with MSG91 and takes the phone number from MSG91's reply; a number sent by the client is ignored. A token works once.

| Method | Endpoint | Auth | Body |
|--------|----------|------|------|
| POST | `/api/auth/otp/widget` | No | `{ accessToken, name?, email? }` → `{ status: "ok", user, token, refreshToken }`, or `{ status: "profile_required" }`: send the **same** token again within 10 minutes with `name` and `email` |
| POST | `/api/auth/me/phone/widget` | User | `{ accessToken }` → the user with the verified phone |
| POST | `/api/users/me/delete` | User | `{ accessToken }` confirms account deletion; the verified number must be the one on the account |

Errors: `400` invalid, used or expired token, or no Indian mobile verified; `409` email or phone belongs to another account; `503` MSG91 unreachable or not configured. With `SMS_PROVIDER=widget` the code endpoints (`/otp/request`, `/me/phone/request`, `/users/me/deletion-code`) answer `400`.

## Cart

All routes require a valid JWT.

| Method | Endpoint | Auth | Body |
|--------|----------|------|------|
| GET | `/api/cart` | User | - |
| POST | `/api/cart/items` | User | `{ productId, variantId?, quantity? }` |
| PATCH | `/api/cart/items/:id` | User | `{ quantity }` |
| DELETE | `/api/cart/items/:id` | User | - |
| DELETE | `/api/cart` | User | - |

### Add to cart rules

- Simple products: send `productId` only (no `variantId`).
- Variant products: `variantId` is required.
- Duplicate lines merge by increasing `quantity` (max 99 per line).
- Out-of-stock or inactive products/variants are rejected on add/update.
- Quantity above the available stock is rejected with `400` and `Only N left in stock` (checked on add and update, including the quantity already in the cart).

### Cart response shape

```json
{
  "id": "uuid",
  "userId": "uuid",
  "itemCount": 2,
  "subtotal": "1999.00",
  "items": [
    {
      "id": "uuid",
      "productId": "uuid",
      "variantId": "uuid",
      "quantity": 1,
      "unitPrice": "999.00",
      "lineTotal": "999.00",
      "isAvailable": true,
      "availableQuantity": 8,
      "lowStockThreshold": 5,
      "imageUrl": "https://...",
      "product": { "id": "...", "name": "...", "slug": "...", "imageUrl": null, "hasVariants": true },
      "variant": { "id": "...", "title": "M / Red", "price": "999.00", "stockStatus": "in_stock", "imageUrl": null, "sku": null }
    }
  ],
  "updatedAt": "2026-06-25T10:00:00.000Z"
}
```

## Public catalog

| Method | Endpoint | Auth | Query |
|--------|----------|------|-------|
| GET | `/api/categories/products` | No | `parentId?`, `rootsOnly?`, `kind?` |
| GET | `/api/products` | No | `page`, `limit`, `categoryId?`, `departmentId?`, `search?`, `sort?` |
| GET | `/api/products/:id` | No | - |
| GET | `/api/categories/services` | No | - |
| GET | `/api/service-providers` | No | `page`, `limit`, `categoryId?`, `search?` |
| GET | `/api/service-providers/:id` | No | - |
| GET | `/api/service-providers/:id/time-slots` | No | - |
| GET | `/api/services` | No | Alias for service-providers list |
| GET | `/api/services/:id` | No | Alias for service-provider detail |

| PATCH | `/api/auth/me` | User | `{ name?, phone? }` |

## Addresses

All routes require a valid JWT.

| Method | Endpoint | Auth | Body |
|--------|----------|------|------|
| GET | `/api/addresses` | User | - |
| GET | `/api/addresses/default` | User | - |
| POST | `/api/addresses` | User | `{ label?, line1, line2?, city, state, pincode, isDefault? }` |
| PUT | `/api/addresses/:id` | User | partial address fields |
| DELETE | `/api/addresses/:id` | User | - |

Delivery area: saving an address, or placing an order to one, with a pincode outside the admin settings `deliveryPincodePrefixes` / `deliveryBlockedPincodes` (default: Tamil Nadu) returns 400.

## Bookings

All routes require a valid JWT.

| Method | Endpoint | Auth | Body |
|--------|----------|------|------|
| GET | `/api/bookings` | User | - |
| GET | `/api/bookings/:id` | User | - |
| POST | `/api/bookings` | User | `{ providerId, packageId, bookingDate, bookingTime, contactPhone, alternatePhone?, notes? }` |
| POST | `/api/bookings/:id/cancel` | User | `{ reason }` (min 5 chars) |

`bookingDate` format: `YYYY-MM-DD`. `bookingTime` must match an active provider time slot (e.g. `"07:00 AM"`).

### Cancelling and refunds

- `POST /api/bookings/:id/cancel` is allowed only while the appointment (date + time slot, Asia/Kolkata) is at least **24 hours** away. Inside 24 hours it returns `400 BAD_REQUEST` ("...at least 24 hours before the appointment. Please contact support.").
- `POST /api/bookings/:id/reschedule` (`{ bookingDate, bookingTime }`) follows the same rule, checked against the **original** appointment: inside 24 hours it returns `400 BAD_REQUEST` ("Appointments within 24 hours can't be rescheduled. Please contact support."). This closes the loophole of rescheduling later and then cancelling for a full refund. There is no admin reschedule endpoint today, so nothing there is restricted.
- Booking responses include `canCancel`, `canReschedule` (true only for a `pending`/`confirmed` booking at least `changeNoticeHours` ahead) and `changeNoticeHours` (24). The mobile app uses these instead of hardcoding the window.
- A paid booking cancelled in time is refunded **in full** through Razorpay and the user is notified. An admin cancel (`PATCH /api/admin/bookings/:id/status` with `cancelled`) always refunds a paid booking in full, whatever the notice.
- Booking responses include `refundId`, `refundedAt`, `refundAmount` and `refundError`. The booking is cancelled even if the refund call fails; `refundError` is then set and `paymentStatus` stays `paid` so it can be refunded manually. A cancelled booking cannot be cancelled again.

## Orders

All routes require a valid JWT.

| Method | Endpoint | Auth | Body |
|--------|----------|------|------|
| GET | `/api/orders/checkout-quote` | User | - |
| GET | `/api/orders` | User | - |
| GET | `/api/orders/:id` | User | - |
| POST | `/api/orders` | User | `{ notes?, shippingOption?, addressId?, contactPhone, paymentMethod: "online", couponCode? }`. Optional header `Idempotency-Key` (max 100 chars) |
| POST | `/api/orders/:id/cancel` | User | `{ reason }` (min 5 chars) |

`POST /api/orders` creates an order from the current cart (platform fee ₹7 + standard shipping ₹44), clears the cart, and creates a **Razorpay** order. Response:

```json
{
  "order": { "...": "..." },
  "payment": {
    "gateway": "razorpay",
    "keyId": "rzp_test_...",
    "razorpayOrderId": "order_...",
    "amount": 12345,
    "currency": "INR",
    "name": "Thara Boutique",
    "description": "Order ORD-...",
    "prefill": { "name": "...", "email": "...", "contact": "..." }
  },
  "paymentError": "optional if initiation failed"
}
```

### Order creation rules

- The cart is read and emptied inside one database transaction. Two simultaneous submits of the same cart create one order; the other gets `400` ("Cart is empty") or `409 CONFLICT`.
- **Idempotency-Key**: send the same key on a retry (double tap, lost response) and the original order is returned (`200`, instead of `201`) rather than a new order. Keys are scoped per user.
- **Stock**: every line is decremented atomically (`stock_quantity >= qty`). If an item is short the whole order is rejected with `400` and `Only N left of <name>` (or `<name> is out of stock`); nothing is reserved or charged.
- **Coupons**: validated and redeemed inside the same transaction. Errors: `Invalid coupon code`, `This coupon has expired`, `This coupon has reached its usage limit` (global `maxUses`), `You have already used this coupon` (per-customer `perUserLimit`, default 1; admin-configurable per coupon).
- **Unpaid orders** are cancelled automatically after **30 minutes** (job runs every 5 minutes). Stock and the coupon use are restored and `cancelReason` is `Payment not completed`. Before cancelling, Razorpay is asked for a captured payment; if one exists the order is marked paid instead. A payment captured after the order was cancelled is refunded automatically (webhook).
- **Cancelling** (user or admin) restores stock and the coupon use exactly once. A paid order is refunded in full; failures are recorded in `refundError` and never lost. Order responses include `refundId`, `refundedAt`, `refundAmount`, `refundError`.

Order error cases: `400` cart empty / items unavailable / not enough stock / coupon rejected / over-long `Idempotency-Key`; `409` cart changed while ordering; `400` order can no longer be cancelled.

## Payments (Razorpay)

| Method | Endpoint | Auth | Notes |
|--------|----------|------|-------|
| POST | `/api/payments/orders/:id/initiate` | User | Retry payment for a pending/failed order |
| POST | `/api/payments/orders/:id/sync` | User | Ask Razorpay whether the order was paid (e.g. after losing signal) and update it |
| POST | `/api/payments/bookings/:id/initiate` | User | Start payment for a booking |
| POST | `/api/payments/bookings/:id/sync` | User | Same as order sync, for a booking |
| POST | `/api/payments/razorpay/verify` | User | Verify payment after Razorpay checkout (`orderId` **or** `bookingId`) |
| GET | `/api/payments/razorpay/callback?orderId=…` or `?bookingId=…` | None | Browser redirect after checkout; verifies the payment and redirects to `/api/payments/razorpay/complete?status=success\|failure&orderId=…\|bookingId=…` |
| POST | `/api/payments/razorpay/webhook` | Signature | Razorpay server-to-server events (see below) |
| GET | `/api/payments/orders/:id/status` | User | Order + payment fields |

Only a payment with Razorpay status `captured` marks an order/booking paid. An `authorized` payment is captured for the exact amount first; if that does not end in `captured` the payment is rejected. Amount and currency (INR) must match. A paid, refunded or cancelled order is never moved back to paid by a late verify/sync/webhook.

**Second payments:** if an order/booking is already paid (or refunded) with one payment and Razorpay reports a *different* captured payment of the same amount for it (webhook, verify or sync), that extra payment is refunded in full through Razorpay, logged, and recorded in `extra_payment_refunds` (unique per payment id, with `refundId` or `error`). The order/booking and its original payment are never modified. A failed extra refund is retried on the next webhook delivery or sync.

**Refund decision:** every cancel path (user, admin, booking) decides whether to refund from a fresh read taken after the cancel step, so a payment that lands between the first read and the cancel is still refunded.

`POST /api/payments/razorpay/verify` body:

```json
{
  "orderId": "uuid",
  "razorpayOrderId": "order_...",
  "razorpayPaymentId": "pay_...",
  "razorpaySignature": "..."
}
```

On successful verification, order `paymentStatus` becomes `paid` and order `status` moves from `pending` to `confirmed`.

### Razorpay webhook

`POST /api/payments/razorpay/webhook` (no auth; called by Razorpay). The body is verified as raw bytes with HMAC-SHA256 using `RAZORPAY_WEBHOOK_SECRET` against the `X-Razorpay-Signature` header (constant-time compare). A missing or wrong signature returns `400 BAD_REQUEST`.

Handled events: `payment.captured` (marks the order/booking paid and confirmed, sends the payment notification), `payment.failed`, `refund.processed`, `refund.failed`. Other events are acknowledged with 200 and ignored. Orders/bookings are matched by `paymentTxnId` (the Razorpay order id), then by `notes.orderId` / `notes.bookingId`. Amount and currency (INR) must match. Events are idempotent: duplicates and late events change nothing. A captured payment that arrives for an already cancelled order/booking is refunded automatically. Unexpected server errors return 500 so Razorpay retries.

## Admin catalog

All routes require a staff JWT (owner, manager or staff) under `/api/admin/*`; each route's own role rule is in the Phase 5 table at the end.

Products (`POST/PUT /api/admin/products`) take `stockQuantity` and `lowStockThreshold` (default 5), and the same two fields on each variant. `stockQuantity` is the source of truth: `stockStatus` is derived from it (`in_stock` when quantity > 0) and any `stockStatus` sent by a client is ignored. Product and variant responses return `stockQuantity`, `lowStockThreshold` and `stockStatus`. Existing items were migrated with a placeholder quantity of 10 (in stock) or 0 (out of stock): enter real counts before launch.

Coupons (`POST/PATCH /api/admin/coupons`) take `perUserLimit` (default 1) in addition to `maxUses`.

Admin list search and paging: `GET /api/admin/coupons?page&limit&search` now returns `{ items, pagination }` (was a bare array); search matches code or description. `GET /api/admin/returns` accepts `search` (order number or customer name) and `GET /api/admin/reviews` accepts `search` (comment, product, provider or customer name). `GET /api/admin/products` and `/api/admin/service-providers` already took `search`; the admin pages now use it.

Service provider CRUD uses `/api/admin/service-providers` (legacy `/api/admin/services` aliases remain).

## Image uploads (task 3.1)

Both routes take `multipart/form-data` with one image in the field `file` and a text field `purpose` (`product`, `category`, `variant`, `provider`, `package`, `review`, `return`). The server checks the real file type from its first bytes (JPEG, PNG or WebP only; the filename and Content-Type are ignored), applies the orientation, resizes to at most 2000 px, removes EXIF/location data and stores the result through the storage provider. Response (`201`): `{ id, url, width, height, bytes, purpose }`.

| Route | Auth | Limits |
|---|---|---|
| `POST /api/admin/media` | admin | 5 MB; 120 uploads / 15 min per admin; any purpose |
| `POST /api/media` | any signed-in user | 3 MB; 20 uploads / hour per user; purposes `review` and `return` only (`403` otherwise) |

Errors: `400` not an allowed image type, damaged file, missing file or invalid purpose; `413` file too large; `429` (with `Retry-After`) rate limit; `502` the storage service failed (nothing is recorded).

**Product gallery.** `POST/PUT /api/admin/products` accept `images`: an ordered array (max 8) of `{ "mediaId": "<uuid>" }` (uploaded image, URL looked up on the server) or `{ "url": "https://..." }` (manually entered link, kept for existing data). When `images` is sent it replaces the whole gallery; `imageUrl` (the cover) is always set to the first image. Sending only `imageUrl` still works and updates the first gallery image. Product responses include `images: [{ id, mediaId, url, sortOrder }]`. A product image must be a `product`/`variant` upload; unknown, deleted or duplicate images give `400`.

Provider `PUT /api/admin/service-providers/:id` now applies `gallery` (array of URLs) when sent, replacing the provider gallery in order.

Uploaded images are marked attached when a saved record references them. A daily job deletes images never attached after 24 hours and images no record has referenced for 24 hours; it re-checks every table before deleting and never removes an image that is still referenced. Cloudinary URLs can be requested at thumbnail, card or detail size (`imageUrlFor` in `@ecomm/shared`); other URLs are returned unchanged.

## Notifications and push (task 3.2)

All routes require a valid JWT and only ever touch the caller's own data.

| Method | Endpoint | Body | Result |
|--------|----------|------|--------|
| GET | `/api/notifications` | - | the latest 100 in-app notifications |
| GET | `/api/notifications/unread-count` | - | `{ count }` |
| POST | `/api/notifications/read-all` | - | marks all of the caller's notifications read |
| POST | `/api/notifications/:id/read` | - | marks one read (404 if it is not the caller's) |
| GET | `/api/notifications/preferences` | - | `{ orders, bookings, offers }` |
| PUT | `/api/notifications/preferences` | any of `{ orders?, bookings?, offers? }` (booleans, at least one, no other keys) | the saved preferences |
| POST | `/api/notifications/devices` | `{ token, platform: 'ios'\|'android', deviceName? }` | registers this device; `400` unless `token` is an Expo push token (`ExponentPushToken[...]`) |
| POST | `/api/notifications/devices/unregister` | `{ token }` | removes the caller's own device token (never another user's) |

Preferences control **push only**: the in-app notification is always saved. Defaults: orders and bookings on, offers off. Order, return and order-payment messages follow `orders`; booking, reminder and booking-payment messages follow `bookings`; general (offer) messages follow `offers`. Notification types: `order`, `booking`, `payment`, `general`, `return`, `review`, `reminder`.

A device token belongs to one user: registering a token that another account used moves it to the current user. Registering and unregistering are limited to 30 requests per 15 minutes per user.

**How a notification is sent.** Every order, booking and payment event calls `dispatchNotification()` (`services/notification.service.ts`) after the database change has committed: it saves the in-app notification, sends a push to the user's devices when the preference allows it, then sends the email where one exists. It never throws into the caller; failures go to Sentry (areas `notification`, `push`, `email`). The push carries `data: { entityType, entityId, type }`, is sent in batches of at most 100 through Expo's push service, and uses the Android channel `default`. Expo's answer is stored as a ticket; every 15 minutes a job reads the receipts and deletes device tokens reported as `DeviceNotRegistered` (tickets older than 24 hours are dropped).

## Admin orders & bookings

All routes require admin JWT.

| Method | Endpoint | Body |
|--------|----------|------|
| GET | `/api/admin/orders` | Query: `page`, `limit`, `status?` |
| GET | `/api/admin/orders/:id` | - |
| PATCH | `/api/admin/orders/:id/status` | `{ status, courierName?, trackingId?, trackingUrl?, note? }`. Only valid transitions are accepted (see below); cancelling a paid order refunds it in full. `shipped` needs `courierName` and `trackingId` (sent now or already saved), else `400`. Courier/tracking fields are only accepted with `shipped` (re-sending `shipped` with new details updates the tracking). `trackingUrl` must be http(s); when omitted it is built for Delhivery, Blue Dart, DTDC, India Post, Xpressbees and Ecom Express. `note` is stored on the status event and shown to the customer |
| POST | `/api/admin/orders/:id/notes` | `{ note (1-500 chars), visibleToCustomer? }` (default internal). Returns the order, `201` |
| GET | `/api/admin/bookings` | Query: `page`, `limit`, `status?` |
| GET | `/api/admin/bookings/:id` | - |
| PATCH | `/api/admin/bookings/:id/status` | `{ status }` |
| POST | `/api/admin/orders/:id/retry-refund` | Re-runs a failed refund (cancelled, still `paid`, `refundError` set). `400` otherwise. Returns the order; `refundError` is cleared on success or replaced if it fails again |
| POST | `/api/admin/bookings/:id/retry-refund` | Same, for a booking |

Order statuses: `pending`, `confirmed`, `processing`, `shipped`, `delivered`, `cancelled`.

Allowed admin transitions: `pending` → `confirmed`/`cancelled`; `confirmed` → `processing`/`shipped`/`cancelled`; `processing` → `shipped`/`cancelled`; `shipped` → `delivered`; `delivered` and `cancelled` are final. Any other jump returns `400 BAD_REQUEST`. Cancelling restores stock and the coupon use, and refunds a paid order in full via Razorpay. If the refund fails the order is still cancelled and `refundError` is set on it (order responses expose `refundId`, `refundedAt`, `refundAmount`, `refundError`).

### Order tracking and history

Order responses (customer and admin) include `courierName`, `trackingId` (the courier's number), `trackingUrl`, `shippedAt`, `deliveredAt` and `events`: the order's history, oldest first. Each event is `{ id, type, fromStatus, toStatus, note, actor, customerVisible, createdAt }`; admin responses also carry `actorId`. Types: `created`, `paid`, `status_changed`, `tracking_added`, `cancelled`, `expired`, `refunded`, `note`. Actors: `customer`, `admin`, `system`.

Every change to an order writes its event in the same database transaction (order placed, payment, status moves, tracking, cancel by customer/admin, expiry, refund). Customers only receive events with `customerVisible: true`; internal admin notes are never sent to them. `deliveredAt` is set when the order moves to `delivered`, `shippedAt` when it moves to `shipped`. Shipped and delivered orders notify the customer (in-app, push, email; the shipped message carries courier, number and link).

Booking statuses: `pending`, `confirmed`, `completed`, `cancelled`.

Admin list/detail responses include a `user` summary (`name`, `email`, `phone`).

## Returns and refunds (task 3.4)

Customer (login required; always scoped to the caller's own orders):

| Method | Path | Notes |
|---|---|---|
| GET | `/api/returns/eligibility/:orderId` | `{ canRequest, reason, deadline, items[{ orderItemId, ordered, available, unitRefund }] }`. `404` for someone else's order |
| POST | `/api/returns` | `{ orderId, items[{ orderItemId, quantity }], reasonType (customer_remorse/defective/wrong_item), reason (5-500), photoUrls? (max 3, must be the caller's own `return` uploads) }`. Only `delivered` paid orders, within 7 days of `deliveredAt`; quantity per item is at most ordered minus units held by other requests that are not rejected or closed. `201` |
| GET | `/api/returns`, `/api/returns/:id` | Own requests |

Admin: `GET /api/admin/returns?status&page&limit`, `GET /api/admin/returns/:id` (with `refundPreview`), and POST `approve` (`note?`, `reasonType?`), `reject` (`note`), `receive` (`restock`, `note?`; stock goes back only when true), `refund` (`includeShipping?`), `close` (`note`, no refund) under `/api/admin/returns/:id/`. Status flow: requested, approved, received, refunded (or rejected / closed).

Refund amount is always computed by the server: each returned unit refunds its price less its share of the order's coupon discount (in proportion to price). Shipping and platform fee are added only when the admin sets `includeShipping` and the reason is defective or wrong item, once per order. `refund` can be repeated after a failure (`200` with `status: received` and `refundError`); a refund that is already done or in progress returns `409`.

### Refund ledger
Every refund (cancellation, booking, return; duplicate-payment refunds keep their own table) is a row in `refunds`. `orders.refunded_total` / `bookings.refunded_total` hold the running total of pending, issued and processed rows; it is increased with a conditional update and can never exceed the amount paid. `paymentStatus` becomes `refunded` only when the refunds Razorpay accepted add up to the full amount. `refund.processed` / `refund.failed` webhooks find the row by Razorpay refund id or by `notes.refundRowId`; a failed refund gives its amount back. Reconciliation treats a refund as recorded when it is in the ledger.

## Admin account (seed)

There is no default admin. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12+ characters in production) before running the seed; the password is never printed.

## Shared types

TypeScript types live in `shared/src/api.types.ts` and are used by backend, admin, and mobile.

## Rate limits (task 2.3)

All limits are per 15-minute window and answered with HTTP 429, `error.code = TOO_MANY_REQUESTS` and a `Retry-After` header (seconds).

| Scope | Limit |
|-------|-------|
| Whole API (per IP; `/health` and the Razorpay webhook are exempt) | 300 |
| `/api/auth/*` (per IP) | 20 |
| Failed logins (per account, email lower-cased and trimmed) | 10 |
| `POST /api/orders`, `POST /api/payments/{orders,bookings}/:id/initiate` (per user) | 30 |
| Password-reset code | invalidated after 5 wrong tries; request a new code |

Counters live in process memory, so they are exact only for a **single API instance**. Before running more than one instance, move the store to Redis (`createStore()` in `src/middleware/rateLimit.ts`). `TRUST_PROXY` (default 1 in production) makes the client IP come from `X-Forwarded-For`; set it to the real number of proxy hops.

## HTTP hardening (task 2.5)

- **Request id**: every response has an `X-Request-Id` header and `meta.requestId`; the same id is on every log line of that request. A caller-supplied `X-Request-Id` (8-64 chars of `A-Za-z0-9_-`) is kept, anything else is replaced. Quote it when reporting a problem.
- **CORS**: `CORS_ORIGIN` is an exact-match allowlist outside development. A browser request from any other origin gets `403` with the normal error envelope. Requests with no `Origin` header (the mobile app, Razorpay webhook, curl) are not CORS requests and are unaffected.
- **Headers**: `Content-Security-Policy: default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, a locked-down `Permissions-Policy`, `nosniff`, `Referrer-Policy: no-referrer`, HSTS in production. The Razorpay result page additionally allows its inline `<style>`; no scripts anywhere.
- **Body limits**: 20 kb JSON/form for everything except `/api/admin/*` (1 mb) and the Razorpay webhook (256 kb, raw). Larger bodies get `413`.
- **Errors**: in production a 5xx always answers `Internal server error`; messages, stacks and database details only go to the server log.

## Health, readiness and shutdown (task 2.6)

| Endpoint | Meaning | Use for |
|----------|---------|---------|
| `GET /health` | The process is alive. Never touches the database. | Liveness probe / restart decision |
| `GET /ready` | `SELECT 1` succeeds (3 s timeout) and the server is not shutting down; otherwise `503`. | Load-balancer health check, deploy gate |

On `SIGTERM`/`SIGINT` the server stops the expiry job, stops accepting connections, lets in-flight requests finish for up to **30 s** (then force-closes the rest and exits 1), disconnects Prisma and exits. `/ready` returns 503 from the first moment of shutdown. `unhandledRejection` and `uncaughtException` are logged and end the process with exit code 1 so the platform restarts it. Keep-alive is 65 s, above Render's 60 s idle limit.

## Payment reconciliation (task 2.13)

A daily job (02:30 UTC, 08:00 IST) compares the last **72 hours** of Razorpay payments and refunds with orders and bookings and records each mismatch in `payment_issues` (an issue disappears from "Open" by itself once the data is fixed). Items younger than 15 minutes are not judged, because webhooks and refunds are asynchronous. Flags:

| Kind | Meaning |
|---|---|
| `captured_no_paid_entity` | Captured at Razorpay (not fully refunded) but no order, booking or extra-payment record owns that payment |
| `paid_no_captured_payment` | Marked paid here (online) but Razorpay's payment is missing, not captured, or the reference is empty |
| `cancelled_paid_no_refund` | Cancelled after payment with no refund id and no recorded refund error |
| `refund_error` | An order/booking has a `refundError` (use **Retry refund**) |
| `extra_payment_not_refunded` | A duplicate payment whose refund is not done |
| `refund_not_recorded` | Razorpay refunded a payment that is still "paid" here |
| `refund_unmatched` | Razorpay refund for a payment we do not know |
| `refund_failed_at_razorpay` | Razorpay reports the refund as failed |

The owner gets **one e-mail per scheduled run, and only when issues are open** (or when the run itself failed). Set `OWNER_EMAIL`. Manual runs never send e-mail.

| Method | Endpoint | Auth |
|---|---|---|
| GET | `/api/admin/reconciliation/issues?status=open\|resolved\|all&page&limit` | Admin |
| GET | `/api/admin/reconciliation/latest` | Admin |
| POST | `/api/admin/reconciliation/run` ("Run now") | Admin |

Admin site: **Payment issues**. Needs live Razorpay credentials in the environment (a failed Razorpay call fails the run, is recorded, reported to Sentry as `area:reconciliation`, and e-mailed).

## Authorization test suite (task 2.14)

`backend/tests/security/` builds the route list from the running Express app (`routeList.ts`), so a new route cannot skip the checks:

- every route must have an `authenticate` guard **or** be listed in `PUBLIC_ROUTES` in `authorization.test.ts` (with a reason); every `/api/admin/*` route must also require the `admin` role;
- each protected route is called with no token, a garbage token, a token signed with another secret, an expired token and an `alg: none` token (all must be 401); each admin route is called as a customer (403), including with a token that *claims* admin;
- every non-admin route with a path parameter must be classified in `OWNERSHIP`; the `idor-tested` ones are attacked in the IDOR tests (orders, bookings, payments, addresses, cart, notifications, wishlist, reviews, profile): another customer's resource is refused and unchanged;
- every body route gets malformed JSON (400), an oversized body (413 outside admin) and six hostile payloads (never 5xx); every GET gets hostile path/query values (never 5xx).

When this suite fails after adding a route, protect the route (or add it to `PUBLIC_ROUTES` on purpose); when an `OWNERSHIP` entry is missing, write the IDOR test for it. The suite found one real bug while it was written (`GET /api/admin/users?page=-1` returned 500); it is fixed.

---

## Phase 4 endpoints (launch and compliance)

### App settings, policy pages and app config (task 4.1, 4.3)
| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| GET | `/api/settings/public` | No | `{ supportEmail, supportPhone, supportWhatsapp, supportHours, flatShippingFee, platformFee, freeShippingAbove, faq[], pages[] }`. Nothing private (no GSTIN, no invoice details) |
| GET | `/api/content/:slug` | No | `{ slug, title, body (markdown), updatedAt, isDraftDefault }` for `privacy`, `terms`, `refund`, `shipping`, `about`; unknown slug is 404 |
| GET | `/legal/:slug` | No | Same page as simple HTML (the public URL for the app stores) |
| GET | `/api/app-config` | No | `{ ios: { minVersion, latestVersion, storeUrl }, android: {...}, maintenance: { enabled, message } }`, `Cache-Control: no-store`. The app compares its own version (numeric, 1.10 > 1.9): below `minVersion` = blocking Update screen, below `latestVersion` = dismissible banner; `maintenance.enabled` blocks the app. The app opens normally if this call fails |
| GET / PUT | `/api/admin/settings` | Admin | GET returns `{ settings, defaults }`. PUT takes any subset of the setting keys (fees, support, versions, maintenance, GSTIN and invoice details, `faq` as `[{ q, a }]`); invalid values are 400 |
| GET | `/api/admin/content` | Admin | All five pages (saved text, or the built-in draft) |
| PUT | `/api/admin/content/:slug` | Admin | `{ title, body }` |

Fees: `flatShippingFee`, `platformFee` and the optional `freeShippingAbove` (shipping is 0 when the discounted subtotal reaches it) decide new order totals on the server. The fees charged are stored on each order (`platformFee`, `shippingCharge` in the order JSON), so changing a setting never changes old orders.

### Account deletion (task 4.2)
| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| GET | `/api/users/me/deletion-status` | User | `{ canDelete, blockers[] }`. Blocked by an order that is not delivered or cancelled, an open return, a pending refund, or an upcoming booking |
| POST | `/api/users/me/deletion-code` | User | Sends a 6-digit SMS code to the user's verified phone (for people without a usable password) |
| POST | `/api/users/me/delete` | User | `{ password }`, `{ code }` **or** `{ accessToken }` (MSG91 widget). 409 with the reasons when blocked. On success personal data is erased, sessions are revoked and the account cannot sign in again. Orders, bookings and invoices stay without name, phone, email and address |
| GET / POST | `/delete-account` | No | Public web page (Google Play requirement) explaining the process, with an email form for people who lost the app. The POST only emails the owner and answers the same for every address |

### Invoices (task 4.4)
| Method | Endpoint | Auth | Notes |
|---|---|---|---|
| GET | `/api/orders/:id/invoices` | User (owner) | `[{ id, number, kind: invoice\|credit_note, taxInvoice, issuedAt, amount }]`. A paid order with no invoice yet gets one |
| POST | `/api/invoices/:id/link` | User (owner) | `{ url, expiresInSeconds: 300 }`: a signed link for one invoice |
| GET | `/api/invoices/:id/download?t=<token>` | Signed link | The PDF. Needs the token from the line above; a login token does not work |
| GET | `/api/admin/orders/:id/invoices` | Admin | Same list for any order |
| GET | `/api/admin/invoices/:id/pdf` | Admin | The PDF |

Without a GSTIN (and legal name, address and state) in admin settings the document is a plain **Receipt** numbered `TB/2026-27/000001`; with them it is a **Tax invoice** (prices GST-inclusive, CGST+SGST when the delivery address is in the seller's state, otherwise IGST, rate from setting `gstRatePercent`). A refunded return gets a **credit note** `TB/CN/2026-27/000001`. Numbers restart each financial year (April to March, IST) and never have gaps or duplicates.

## Complete route index

Generated from the running app (same list the security test checks). "user" = any signed-in customer (owner-scoped where the path has an id), "admin" = admin role.

| Method | Path | Auth |
|---|---|---|
| GET | `/.well-known/apple-app-site-association` | public |
| GET | `/.well-known/assetlinks.json` | public |
| DELETE | `/api/addresses/:id` | user |
| PUT | `/api/addresses/:id` | user |
| GET | `/api/addresses/default` | user |
| GET | `/api/addresses` | user |
| POST | `/api/addresses` | user |
| PATCH | `/api/admin/bookings/:id/payment` | admin |
| POST | `/api/admin/bookings/:id/retry-refund` | admin |
| PATCH | `/api/admin/bookings/:id/status` | admin |
| GET | `/api/admin/bookings/:id` | admin |
| GET | `/api/admin/bookings/today` | admin |
| GET | `/api/admin/bookings` | admin |
| PUT | `/api/admin/content/:slug` | admin |
| GET | `/api/admin/content` | admin |
| PATCH | `/api/admin/coupons/:id` | admin |
| GET | `/api/admin/coupons` | admin |
| POST | `/api/admin/coupons` | admin |
| GET | `/api/admin/invoices/:id/pdf` | admin |
| POST | `/api/admin/media` | admin |
| GET | `/api/admin/orders/:id/invoices` | admin |
| POST | `/api/admin/orders/:id/notes` | admin |
| POST | `/api/admin/orders/:id/retry-refund` | admin |
| PATCH | `/api/admin/orders/:id/status` | admin |
| GET | `/api/admin/orders/:id` | admin |
| GET | `/api/admin/orders` | admin |
| DELETE | `/api/admin/product-categories/:id` | admin |
| PUT | `/api/admin/product-categories/:id` | admin |
| GET | `/api/admin/product-categories` | admin |
| POST | `/api/admin/product-categories` | admin |
| DELETE | `/api/admin/products/:id` | admin |
| PUT | `/api/admin/products/:id` | admin |
| GET | `/api/admin/products` | admin |
| POST | `/api/admin/products` | admin |
| GET | `/api/admin/reconciliation/issues` | admin |
| GET | `/api/admin/reconciliation/latest` | admin |
| POST | `/api/admin/reconciliation/run` | admin |
| POST | `/api/admin/returns/:id/approve` | admin |
| POST | `/api/admin/returns/:id/close` | admin |
| POST | `/api/admin/returns/:id/receive` | admin |
| POST | `/api/admin/returns/:id/refund` | admin |
| POST | `/api/admin/returns/:id/reject` | admin |
| GET | `/api/admin/returns/:id` | admin |
| GET | `/api/admin/returns` | admin |
| POST | `/api/admin/reviews/:id/hide` | admin |
| POST | `/api/admin/reviews/:id/restore` | admin |
| GET | `/api/admin/reviews` | admin |
| DELETE | `/api/admin/service-categories/:id` | admin |
| PUT | `/api/admin/service-categories/:id` | admin |
| GET | `/api/admin/service-categories` | admin |
| POST | `/api/admin/service-categories` | admin |
| DELETE | `/api/admin/service-providers/:id/blocked-dates/:blockedId` | admin |
| GET | `/api/admin/service-providers/:id/blocked-dates` | admin |
| POST | `/api/admin/service-providers/:id/blocked-dates` | admin |
| GET | `/api/admin/service-providers/:id/slot-bookings` | admin |
| GET | `/api/admin/service-providers/:id/time-slots` | admin |
| DELETE | `/api/admin/service-providers/:id` | admin |
| PUT | `/api/admin/service-providers/:id` | admin |
| GET | `/api/admin/service-providers` | admin |
| POST | `/api/admin/service-providers` | admin |
| DELETE | `/api/admin/services/:id` | admin |
| PUT | `/api/admin/services/:id` | admin |
| GET | `/api/admin/services` | admin |
| POST | `/api/admin/services` | admin |
| GET | `/api/admin/settings` | admin |
| PUT | `/api/admin/settings` | admin |
| GET | `/api/admin/users` | admin |
| GET | `/api/app-config` | public |
| POST | `/api/auth/forgot-password` | public |
| POST | `/api/auth/login` | public |
| POST | `/api/auth/logout` | public |
| PATCH | `/api/auth/me/password` | user |
| POST | `/api/auth/me/phone/request` | user |
| POST | `/api/auth/me/phone/verify` | user |
| POST | `/api/auth/me/phone/widget` | user |
| GET | `/api/auth/me` | user |
| PATCH | `/api/auth/me` | user |
| POST | `/api/auth/otp/request` | public |
| POST | `/api/auth/otp/verify` | public |
| POST | `/api/auth/otp/widget` | public |
| POST | `/api/auth/refresh` | public |
| POST | `/api/auth/register` | public |
| POST | `/api/auth/reset-password` | public |
| POST | `/api/bookings/:id/cancel` | user |
| POST | `/api/bookings/:id/reschedule` | user |
| GET | `/api/bookings/:id` | user |
| GET | `/api/bookings` | user |
| POST | `/api/bookings` | user |
| DELETE | `/api/cart/items/:id` | user |
| PATCH | `/api/cart/items/:id` | user |
| POST | `/api/cart/items` | user |
| POST | `/api/cart/merge` | user |
| DELETE | `/api/cart` | user |
| GET | `/api/cart` | user |
| GET | `/api/categories/products` | public |
| GET | `/api/categories/services` | public |
| GET | `/api/content/:slug` | public |
| POST | `/api/coupons/validate` | user |
| GET | `/api/invoices/:id/download` | public |
| POST | `/api/invoices/:id/link` | user |
| POST | `/api/media` | user |
| POST | `/api/notifications/:id/read` | user |
| POST | `/api/notifications/devices/unregister` | user |
| POST | `/api/notifications/devices` | user |
| GET | `/api/notifications/preferences` | user |
| PUT | `/api/notifications/preferences` | user |
| POST | `/api/notifications/read-all` | user |
| GET | `/api/notifications/unread-count` | user |
| GET | `/api/notifications` | user |
| POST | `/api/orders/:id/cancel` | user |
| GET | `/api/orders/:id/invoices` | user |
| GET | `/api/orders/:id` | user |
| GET | `/api/orders/checkout-quote` | user |
| GET | `/api/orders` | user |
| POST | `/api/orders` | user |
| POST | `/api/payments/bookings/:id/initiate` | user |
| POST | `/api/payments/bookings/:id/sync` | user |
| POST | `/api/payments/orders/:id/initiate` | user |
| GET | `/api/payments/orders/:id/status` | user |
| POST | `/api/payments/orders/:id/sync` | user |
| GET | `/api/payments/razorpay/callback` | public |
| POST | `/api/payments/razorpay/callback` | public |
| GET | `/api/payments/razorpay/complete` | public |
| POST | `/api/payments/razorpay/verify` | user |
| POST | `/api/payments/razorpay/webhook` | public |
| GET | `/api/products/:id` | public |
| GET | `/api/products` | public |
| GET | `/api/returns/:id` | user |
| GET | `/api/returns/eligibility/:orderId` | user |
| GET | `/api/returns` | user |
| POST | `/api/returns` | user |
| POST | `/api/reviews/:id/report` | user |
| DELETE | `/api/reviews/:id` | user |
| PATCH | `/api/reviews/:id` | user |
| GET | `/api/reviews/mine` | user |
| GET | `/api/reviews/products/:productId` | public |
| POST | `/api/reviews/products` | user |
| GET | `/api/reviews/providers/:providerId` | public |
| POST | `/api/reviews/services` | user |
| GET | `/api/service-providers/:id/availability/month` | public |
| GET | `/api/service-providers/:id/availability` | public |
| GET | `/api/service-providers/:id/time-slots` | public |
| GET | `/api/service-providers/:id` | public |
| GET | `/api/service-providers` | public |
| GET | `/api/services/:id` | public |
| GET | `/api/services` | public |
| GET | `/api/settings/public` | public |
| POST | `/api/users/me/delete` | user |
| POST | `/api/users/me/deletion-code` | user |
| GET | `/api/users/me/deletion-status` | user |
| GET | `/api/wishlist/:productId/status` | user |
| DELETE | `/api/wishlist/:productId` | user |
| GET | `/api/wishlist` | user |
| POST | `/api/wishlist` | user |
| GET | `/delete-account` | public |
| POST | `/delete-account` | public |
| GET | `/health` | public |
| GET | `/legal/:slug` | public |
| GET | `/p/:id` | public |
| GET | `/ready` | public |
| GET | `/s/:id` | public |

Notes on routes not described above: `POST /api/payments/razorpay/callback` and `GET /api/payments/razorpay/complete` are the browser redirect pages of Razorpay checkout; `GET /.well-known/*`, `/p/:id` and `/s/:id` serve app links and share pages; `GET /ready` is the readiness probe (503 while the database is down or the server is shutting down); `POST /api/media` and `POST /api/admin/media` upload images (customer review photos, admin catalogue images); `POST /api/notifications/devices` registers a push token. Order status `shipped` is set with `PATCH /api/admin/orders/:id/status` together with courier name, tracking id and tracking URL.

## Phase 5: staff roles, analytics, inventory, banners, broadcasts, exports

Roles are `user`, `owner`, `manager` and `staff`. Every `/api/admin/*` route needs a staff role (anything but `user`) **and** declares its own role rule (the security suite fails a route without one). Sign-in for a deactivated account is refused, and its tokens stop working at once.

| Area | owner | manager | staff |
|---|---|---|---|
| Orders, bookings (list, view, status, notes, invoices), inventory | yes | yes | yes |
| Booking payment edits, retry refund, returns, reviews, coupons, catalog, media, customers, analytics, banners, broadcasts, payment issues, content pages | yes | yes | no |
| Staff accounts, settings, activity log, CSV exports | yes | no | no |
| Refunds (cancelling a paid order or booking, retry refund, return refund) | any amount | up to Rs 5,000 per action | never |

A refused refund is `403 FORBIDDEN`. Staff passwords need 12+ characters with upper case, lower case, a digit and a symbol (also when changed through reset or change password).

| Method | Endpoint | Role | Notes |
|---|---|---|---|
| GET/POST | `/api/admin/staff` | owner | List (`page`, `limit`, `search`) / create `{ name, email, password, role }` |
| PATCH | `/api/admin/staff/:id` | owner | `{ role?, active?, name? }`. Never removes the last active owner. Changing role or deactivating signs the person out everywhere |
| POST | `/api/admin/staff/:id/reset-password` | owner | `{ password }` |
| GET | `/api/admin/audit-log` | owner | `page`, `limit`, `entity?`, `search?`. Read only; rows older than 1 year are deleted daily |
| GET | `/api/admin/analytics` | owner, manager | `from`, `to` (India days, default last 30), `group=day\|week\|month`. Revenue = orders paid in the range minus what was refunded on them; also returns the previous period of equal length |
| GET | `/api/admin/inventory` | all staff | `filter=all\|low\|out`, `search`, `page`, `limit`. One row per product or variant |
| POST | `/api/admin/inventory/adjust` | all staff | `{ productId, variantId?, change, reason, note? }`; going below zero is `400` |
| GET | `/api/admin/inventory/:productId/history` | all staff | `variantId?`, `page` |
| GET | `/api/banners` | public | Active banners inside their dates, in order: `{ id, title, imageUrl, linkType, linkValue, departmentId?, linkTitle? }` |
| GET/POST/PUT/DELETE | `/api/admin/banners`, `/api/admin/banners/:id`; PUT `/api/admin/banners/order` `{ ids }` | owner, manager | `startDate`/`endDate` are India days, both included |
| GET | `/api/admin/broadcasts` | owner, manager | History with counts |
| POST | `/api/admin/broadcasts/preview` | owner, manager | `{ segment }` gives `{ recipients }` |
| POST | `/api/admin/broadcasts/test` | owner, manager | `{ title, body }`; goes to the sender's own devices only, no daily slot |
| POST | `/api/admin/broadcasts` | owner, manager | `{ title, body, segment, alsoInApp }`; `202`. Segments: `all`, `ordered_30d`, `no_order`, `booked`. Only customers with "offers" on. Max 3 per India day (`429`) |
| GET | `/api/admin/exports/{orders,bookings,products,customers,inventory}` | owner | `from`, `to`, `status?`, `filter?`. Streamed CSV; text starting with `= + - @` is prefixed with `'`. Every export writes an audit row |

Money in INR. No new response envelope: all of these use the standard one except the CSV downloads.
