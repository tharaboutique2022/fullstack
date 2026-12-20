# Phase 3: Customer Features and Bookings (task list for Claude Code)

Goal: the app feels like a finished shop and booking product: real images, push notifications, tracked deliveries, returns, reviews, bookings that cannot be double-booked, reminders, and phone-number login. Phases 1 (payments, stock, refunds) and 2 (security, deployment, monitoring) are done.

Work on a branch (`git checkout -b phase-3-customer-features`), one task per Claude Code session, one commit per task. Paths are relative to the repo root. The prompt to paste for each task is in "How to run one task" below.

## Preflight (do once, before Task 3.1)
- Phase 1 and 2 are committed; in `backend` run `npm run build` and `npm test`; in `admin` and `mobile` run `npx tsc --noEmit`. All green.
- `docs/PHASE3_PROGRESS.md` exists (create an empty one with a heading if not).
- `.claude/agents/tester.md`, `.claude/agents/reviewer.md` and `.claude/settings.json` are in place.
- The mobile app is on Expo SDK 58 now (`expo ^58`). Install Expo packages with `npx expo install <package>` so versions match the SDK.

## What exists today (checked in the code, so we do not rebuild it)
- Reviews: backend create + list for products and providers (`modules/reviews`), mobile `ReviewModal`, `ProductReviewsSection`, hooks and api. Missing: rating totals on products, edit, moderation, delivery-based eligibility, photos.
- Notifications: in-app inbox (table, API, `NotificationsScreen`) and email for order, booking and payment events (`services/notification.service.ts`). `NotificationType` is order / booking / payment / general. Missing: push, preferences, unread count.
- Orders: statuses pending, confirmed, processing, shipped, delivered, cancelled with a transition map in `shared/src/orderStatus.ts`; `trackingId`; `StatusTimeline` component. `Order` has one `refundId`/`refundAmount` pair and `paymentStatus` pending/paid/failed/refunded (there is no partial-refund state).
- Bookings: provider slot list (`ServiceProviderTimeSlot.slotTime` strings), create, reschedule, 24h cancel/refund rule, admin status updates, refunds. The slot-taken check in `booking.service.ts` (create and reschedule) is a plain read followed by a write, so it is not race-safe, and there is no unique index. `BookingStatus` is pending, confirmed, completed, cancelled. Appointment time is stored as a date plus a time string; helpers are in `shared/src/bookingTime.ts` (India time).
- Images: single `imageUrl` string on categories, products, variants and providers; gallery tables exist only for providers and packages (`ServiceProviderImage`, `ServicePackageImage`). No upload code anywhere.
- Login: email + password. `User.email` and `User.passwordHash` are required; `User.phone` is optional and not unique. OTP exists only for password reset.
- Security tests (`backend/tests/security`) generate the route list automatically; every new route needs a correct auth rule.
- Wishlist, coupons, addresses, cart, checkout, order cancel, stock, expiry job, reconciliation: exist (Phases 1 and 2).

## Locked decisions (industry-standard defaults; change only if the owner says so)
| Topic | Decision |
|---|---|
| Image upload | Server-side upload: admin and customers send the file to our API (multipart, memory, 5 MB), the server checks the real file type from its first bytes (JPEG, PNG, WebP only), resizes to at most 2000 px, strips location metadata, then uploads to Cloudinary. We never trust a URL sent by the browser. A small `storage` interface with a Cloudinary implementation and a local-disk implementation for development only. |
| Image rules | Admin route: 8 images per product. Customer route (review and return photos only): 3 MB, 20 uploads per hour per user. Mobile/admin request sized variants through URL transforms. |
| Product gallery | New `ProductImage` table (productId, mediaId, url, sortOrder). `Product.imageUrl` stays as the cover image (kept equal to the first gallery image) so nothing existing breaks. |
| Push | Expo push notifications with Expo's push service. Needs a development or store build to test. Preferences: orders and bookings on by default; offers off until the customer opts in. Notifications are sent only after the database change has committed and never delay or fail the request. |
| Tracking | Manual entry by admin: courier name, tracking number, optional URL, event history. Courier APIs (for example Shiprocket) are a later upgrade. |
| Returns | Within 7 days of `deliveredAt`, reason required, admin approves, refund to the original payment. Refund amount per returned item = what the customer paid for it after its share of any coupon discount. Shipping and platform fee are not refunded on a return, except when the admin marks the reason as defective or wrong item. Exchange = return plus a new order. |
| Refund records | New `Refund` ledger table (one row per refund: order or booking, optional return request, amount, Razorpay refund id, status, error). `Order.refundedTotal` and `Booking.refundedTotal` track the running total; `paymentStatus` becomes `refunded` only when the total refunded equals the amount paid. Refunds never exceed what was paid, enforced with a conditional update. |
| Reviews | Only for items in a delivered order or a completed booking, one review per item, editable and deletable for 30 days, auto-published, customers can report, admin can hide. Up to 3 photos. |
| Booking slots | The provider's existing slot list stays the source of truth for times. New: weekly days off, capacity per slot (default 1), blocked dates, lead time 120 minutes, maximum 60 days ahead. No separate "working hours" concept. |
| Slot safety | Capacity is checked inside a database transaction after taking a Postgres advisory lock for provider + date + time (`pg_advisory_xact_lock`), for both create and reschedule. Unpaid online bookings release their slot after 30 minutes (same rule as unpaid orders). |
| Booking start time | New `Booking.startsAt` (timestamp, computed from date + time in India time, indexed) set on create and reschedule, backfilled for existing bookings. Used by reminders and availability. |
| Reschedule | At least 24 hours before, at most 2 times, only to a free slot. |
| No-show | Admin can mark a booking no-show (new enum value, added in its own migration); no refund. |
| Reminders | 24 hours and 2 hours before `startsAt`, push + email, each sent once. The 24-hour reminder is skipped if the booking was made less than 24 hours ahead. |
| Provider alerts | Email to the provider's contact address on new, cancelled and rescheduled bookings, a daily digest at 07:00 India time, and an admin "Today's bookings" view. |
| Phone login | SMS OTP through MSG91 (India). 6 digits, 5-minute expiry, 5 wrong tries then locked, 30-second resend delay, 5 codes per number per day. A new account made through phone must also provide name and email (email is required in the schema); it gets a random unusable password hash and can set a password later through "forgot password". Phone numbers are stored in +91 format; uniqueness applies to verified numbers only (partial unique index), so existing data needs no cleanup. |
| SMS safety | Console SMS provider is allowed only outside production; production refuses to start if the SMS provider is `console`. Never return the code in a response in production. |
| Optional | Tamil/English language support and deep links/share: only if the owner says yes (tasks 3.11 and 3.12). |

## How to run one task
1. Open Claude Code in the repo root, run `/clear`, press Shift+Tab (plan mode), paste the prompt below with `X.Y` replaced by the task number, read the plan, approve.
2. When it finishes: check the summary, run the owner test listed under the task, then move on. If a session gets long, `/clear` and say "continue Task 3.X from docs/PHASE3_PROGRESS.md".

```
Read CLAUDE.md, then the "Locked decisions" table and the section "Task 3.X" in docs/PHASE3.md.
Implement ONLY task 3.X.
Rules:
- Look at what already exists (see "What exists today") and extend it. Do not rebuild features
  and do not touch files outside this task except where it requires.
- Add tests for this task, including failure paths and race cases that the task lists.
- Every schema change gets a Prisma migration (adding an enum value goes in its own migration).
  Run migrations and tests only against the test database (DATABASE_URL_TEST), never against
  my development data.
- Third-party services (Cloudinary, Expo push, MSG91) go behind an interface with a
  development implementation, so everything works without my credentials. Never invent
  credentials. Never log secrets, tokens, push tokens, phone numbers or OTP codes in full.
- New or changed routes: add the right auth rule so the Phase 2 security suite stays green
  (users must never reach other users' data), and update docs/API.md for this task's endpoints.
- New environment variables go into the env schema, backend/.env.example and docs/ENV.md.
- When done: run the tester subagent (fix everything it reports); run the reviewer subagent
  for anything touching payments, refunds, bookings, reviews, auth or uploads and fix its
  findings; update docs/PHASE3_PROGRESS.md; then `git commit -m "Task 3.X: <summary>"`.
- Finish with a short summary: what changed, new env variables, migrations, new dependencies
  and why, and the manual steps I must do.
```

---

## Task 3.1 Image upload pipeline
Depends on: nothing.
Files: new `backend/src/modules/media/*`, `backend/src/services/storage/*` (interface, Cloudinary, local-disk dev), `prisma/schema.prisma` (`MediaAsset`: id, url, publicId, width, height, bytes, mimeType, purpose, uploadedBy, attachedAt, deletedAt, createdAt; `ProductImage`), `admin/src/components/ImageUploader.tsx` (new) and the forms in `admin/src/components/forms/*`, `mobile/src/components/product/ProductMedia.tsx`, `shared` types, env schema and `.env.example` (`CLOUDINARY_*`, `STORAGE_PROVIDER=cloudinary|local`).
Do:
- `POST /api/admin/media` (admin) and `POST /api/media` (any logged-in user, purposes `review` and `return` only). Multipart with `multer` memory storage and the size limits from the decisions table, magic-byte type check, resize and metadata strip, upload through the storage interface, save a `MediaAsset`. Rate limit both routes. Production refuses `STORAGE_PROVIDER=local`.
- `ProductImage` gallery with ordering; migration backfills one row from each existing `Product.imageUrl`; the cover stays in sync. Admin forms: uploader with drag and drop, preview, reorder, delete (products, variants, categories, providers, provider and package galleries). Keep manual URL entry as a fallback for existing data.
- Mark an asset `attachedAt` when a saved record references it. A daily job deletes assets never attached after 24 hours and assets whose record was replaced or deleted more than 24 hours ago; it must never delete an asset still referenced by any table.
- Image URL helper (shared): for Cloudinary URLs, return thumbnail, card or detail size via URL transform; any other URL (existing seed data) is returned unchanged. Mobile uses it with `expo-image` placeholders and a swipeable gallery on the product page.
Tests: wrong file type renamed to .jpg, oversize file, non-admin on the admin route, per-user hourly limit, storage failure (mocked), orphan job never deleting a referenced asset.
Owner test: upload several product photos in admin, reorder them, see the gallery and card images in the app; delete one and confirm it disappears.

## Task 3.2 Push notifications and preferences
Depends on: nothing (3.3 onwards use it).
Files: `prisma/schema.prisma` (`PushToken`: userId, token unique, platform, deviceName, lastSeenAt; `NotificationPreference`: userId, orders, bookings, offers; new `NotificationType` values `return`, `review`, `reminder`), new `backend/src/services/push.service.ts` (Expo push client behind an interface plus a fake for tests), `backend/src/services/notification.service.ts`, `modules/notifications/*`, `mobile` (`expo-notifications`, `expo-device` via `npx expo install`), notifications screen, a notification settings screen, `mobile/app.json` plugin config.
Do:
- Endpoints: register and unregister device token, read and update preferences, `GET /notifications/unread-count`, mark all read.
- One `dispatchNotification()`: saves the in-app notification, then sends push if the user's preference allows it, then email where it exists today. Route every existing `notifyOrderUpdate`, `notifyBookingUpdate` and `notifyPaymentSuccess` call through it. Dispatch only after the surrounding transaction has committed; catch and report errors (Sentry), never throw into the caller.
- Push sender: batches of up to 100, `data` carries `{ entityType, entityId }`, Android notification channel, a receipts job every 15 minutes that deletes tokens reported as `DeviceNotRegistered`.
- Mobile: get the token with the EAS `projectId` from app config, register after login and remove on logout, ask permission after the first order or booking (not at launch), tap opens the right order or booking screen, unread badge on the tab, preferences screen in Account.
Tests: register and replace tokens, one user with several devices, preferences respected, receipts cleanup, push failure never breaking an order status change.
Owner test: build a development build (`eas build --profile development`), place an order, change its status in admin, and receive the push; switch Orders off and confirm no push. Push cannot be tested in Expo Go.

## Task 3.3 Order tracking and delivery events
Depends on: 3.2 (push).
Files: `prisma/schema.prisma` (`Order`: `courierName`, `trackingUrl`, `shippedAt`, `deliveredAt`; new `OrderEvent`: orderId, type, fromStatus, toStatus, note, actor, createdAt), `modules/orders/*`, `shared/src/orderStatus.ts` and API types, `admin/src/pages/OrdersPage.tsx`, `mobile/src/screens/OrderDetailScreen.tsx`, `mobile/src/components/orders/StatusTimeline.tsx`.
Do:
- Write an `OrderEvent` in the same transaction as every change: created, paid, status changes, tracking added, cancelled, expired, refunded. Migration adds a "created" event for existing orders.
- Admin: moving to `shipped` requires courier name and tracking number; URL optional (auto-built for a few known couriers). Show the event history and allow adding a note. Setting `delivered` sets `deliveredAt`.
- Mobile order detail: real timeline from events, courier, tracking number (copy) and a Track button that opens the URL.
- Push and email on shipped and delivered.
Tests: events written for each transition, shipped without courier rejected, history order, existing flows (payment, cancel, expiry) still produce events.
Owner test: take one order through every status in admin and check the timeline and notifications in the app.

## Task 3.4 Returns and refunds
Depends on: 3.3 (`deliveredAt`), 3.1 only if return photos are included.
Files: `prisma/schema.prisma` (`ReturnRequest`: orderId, userId, status requested/approved/rejected/received/refunded/closed, reasonType customer_remorse/defective/wrong_item, reason, adminNote, restock, createdAt; `ReturnRequestItem`: orderItemId, quantity; `Refund` ledger; `Order.refundedTotal`, `Booking.refundedTotal`), the Phase 1 refund helper and webhook refund handlers, reconciliation service, new `modules/returns/*`, admin Returns page, mobile "Request return" on delivered orders.
Do:
- Refund ledger: extend the existing refund helper to create `Refund` rows, support partial amounts, and update `refundedTotal` with a conditional update so the total can never exceed the amount paid; `paymentStatus` becomes `refunded` only when fully refunded. Keep existing full-refund flows (cancel, extra payment, booking) working through the same ledger. The `refund.processed` and `refund.failed` webhooks update the ledger row. Update the reconciliation job and the admin Payment issues list to understand partial refunds.
- Customer: request a return within 7 days of `deliveredAt`, choose items and quantities (never more than ordered minus already requested or returned), reason, up to 3 photos (optional).
- Admin: approve or reject with a note, mark received, choose restock yes/no per request, trigger the refund; amount is calculated by the server per the decisions table (never typed by hand, but admin may add shipping for defective or wrong item). Failed refunds can be retried from admin.
- Notifications at each step.
Tests: 7-day window, quantities, coupon share maths, partial then full refund, refund above paid rejected, double click on refund, refund failure then retry, restock only when chosen, webhook updating the ledger, reconciliation not flagging valid partial refunds.
Owner test: deliver an order, request a return for one of two items in the app, approve and refund in admin, and check the amount in Razorpay's test dashboard and in the app.

## Task 3.5 Reviews: complete the feature
Depends on: 3.1 (photos), 3.3 (delivered orders), 3.2 (rate prompt).
Files: `prisma/schema.prisma` (`Product.ratingAverage`, `Product.reviewCount`, `Review.status` visible/hidden, `ReviewReport`, `ReviewImage`), `modules/reviews/*`, admin Reviews page, mobile review screens, product card, product detail, order detail.
Do:
- Eligibility: product reviews only for order items in a delivered order; service reviews only for a completed booking. Existing reviews stay valid.
- Edit and delete own review within 30 days. One function recalculates product or provider rating and count; call it inside the same transaction for create, edit, delete and hide. Migration recalculates totals for existing reviews.
- Report a review (one report per user per review); admin Reviews page lists reported and all reviews and can hide or restore. Hidden reviews are excluded from lists and totals.
- Up to 3 photos through the customer upload route.
- Mobile: average and count on product cards and the product page, "Rate your order" prompt on delivered orders and after a push, edit and delete own review.
Tests: eligibility, one review per item, edit window, totals after every action, hidden excluded, report limits, a user cannot edit another user's review.
Owner test: review a delivered product with a photo, edit it, report it from a second account, hide it in admin and watch the rating change.

## Task 3.6 Booking availability engine
Depends on: nothing (3.7 and 3.8 build on it).
Files: `prisma/schema.prisma` (`ServiceProvider`: `slotCapacity` default 1, `weeklyOffDays Int[]`, `leadTimeMinutes` default 120, `maxAdvanceDays` default 60; `BlockedDate`: providerId, date, reason; `Booking.startsAt`), `modules/services/*`, `modules/bookings/booking.service.ts`, the existing expiry service, admin Services page, mobile `BookingSelectors.tsx` and the booking screens.
Do:
- `Booking.startsAt` computed in India time on create and reschedule; migration backfills existing bookings.
- Availability endpoints: slots for one date, and a month view with available counts per day. They account for weekly off days, blocked dates, lead time, maximum advance, capacity already taken (non-cancelled bookings), and today's past slots.
- Booking create and reschedule: inside one transaction take `pg_advisory_xact_lock` for provider + date + time, recount, compare with capacity, then write. Replace the current read-then-write check.
- Unpaid online bookings release their slot after 30 minutes: extend the expiry job (or add a sibling) that cancels unpaid bookings, restores nothing else, and notifies the customer.
- Admin: per provider set capacity, weekly off days, lead time, advance days, manage blocked dates (calendar), see bookings per slot.
- Mobile: calendar and slot picker only show available options; if a slot was just taken, refresh the list with a clear message.
Tests: parallel requests for the last slot (exactly one success), capacity 2 allows two, off days, blocked dates, lead time, advance limit, reschedule into a full slot, unpaid booking expiry frees the slot, existing bookings unaffected.
Owner test: set capacity 1 for a provider, book the same slot from two phones at the same moment, then block a date and confirm it disappears.

## Task 3.7 Booking lifecycle and provider alerts
Depends on: 3.6, 3.2.
Files: `prisma/schema.prisma` (`BookingStatus.no_show` in its own migration, `Booking.rescheduleCount`, `ServiceProvider.contactEmail` and `contactPhone`, `DigestRun` table for the daily digest), `shared` booking status map, `modules/bookings/*`, email service, admin Bookings page and a "Today's bookings" view, provider form.
Do:
- `BOOKING_STATUS_TRANSITIONS` in `shared` (pending to confirmed or cancelled; confirmed to completed, cancelled or no_show; completed, cancelled and no_show are final) enforced on admin updates; `completed` and `no_show` only after `startsAt`.
- Reschedule: at least 24 hours before, `rescheduleCount` at most 2, uses the availability rules from 3.6, payment untouched.
- Provider alerts by email on new (paid or confirmed), cancelled and rescheduled bookings; daily digest at 07:00 India time recorded in `DigestRun` so it is sent once even with several instances.
- Customer push and email on every change.
Tests: every allowed and refused transition, reschedule limits and window, provider emails (mail mocked), digest sent once.
Owner test: create, reschedule twice, try a third time, cancel; check provider email and the Today's bookings page.

## Task 3.8 Booking reminders
Depends on: 3.2, 3.6, 3.7.
Files: new `backend/src/services/reminder.service.ts`, `server.ts` job registration, `prisma/schema.prisma` (`Booking.reminder24SentAt`, `reminder2SentAt`).
Do:
- Job every 5 minutes selects confirmed bookings where `startsAt` is within 24 hours (or 2 hours) and the reminder flag is empty, claims each with a conditional update, then sends push and email. Several instances running never double-send.
- Skip the 24-hour reminder if the booking was created less than 24 hours before `startsAt`. Skip cancelled and no-show bookings. Respect booking notification preferences. Reset both flags when a booking is rescheduled.
Tests (controlled clock): each reminder exactly once, none after cancel, reset after reschedule, two job runs at once, late booking skips the 24-hour reminder.
Owner test: make a booking 2 hours and 15 minutes ahead, wait for the 2-hour push and email.

## Task 3.9 Phone number OTP login
Depends on: nothing (uses the Phase 2 token code).
Files: `prisma/schema.prisma` (`PhoneOtp`: phone, codeHash, expiresAt, attempts, createdAt, consumedAt; `User.phoneVerifiedAt`; partial unique index on verified phones), new `modules/auth/otp.*`, `backend/src/services/sms/*` (interface, MSG91 provider, console provider), mobile Login screen and Profile, env schema.
Do:
- `POST /api/auth/otp/request` and `POST /api/auth/otp/verify` with the limits from the decisions table plus per-IP limits; hashed codes; the response to a request is identical whether or not the number belongs to an account; constant-time comparison.
- Verify: existing account with that verified number logs in; existing account whose number is unverified can verify it; otherwise ask for name and email and create the account. Existing email users can add and verify a phone from their profile. Returns the same access and refresh tokens as email login.
- Mobile: "Continue with phone" next to the email form, resend countdown, clear errors, name/email step for new numbers.
- Production must refuse to start with the console SMS provider.
Tests: limits, expiry, lockout after 5 tries, enumeration (same response), new account creation, linking, unverified number claimed by OTP, two accounts and one verified number rejected, console provider blocked in production.
Owner test: sign up with a new number and with an existing account's number; try wrong codes six times. (MSG91 live SMS needs the DLT approval; use the console provider until then.)

## Task 3.10 Search and app polish
Depends on: nothing.
Files: `modules/products/product.service.ts`, `prisma/schema.prisma` (migration creating the `pg_trgm` extension and trigram indexes on product name, brand and category name), `mobile/src/screens/SearchScreen.tsx` and list screens.
Do:
- Typo-tolerant ranked search (exact and prefix matches first, then similarity); pagination with infinite scroll using the existing paging contract. If the host cannot enable `pg_trgm`, fall back to `ILIKE` plus a normalized search column and say so in the summary.
- Audit every mobile screen for loading, error, empty and offline states; add a global "No connection" banner (use `expo-network`); consistent pull-to-refresh. List what you changed.
- Accessibility labels on buttons and images; large-text check on small iPhones.
Tests: misspellings, ranking order, pagination bounds, empty query, SQL special characters.
Owner test: search with a typo, scroll long lists, switch on airplane mode on each main screen.

## Task 3.11 (optional) Tamil and English
Only if the owner says yes. i18n (`i18next`) in mobile and admin, all strings in resource files, language switch in Account, remembered choice, locale-aware dates, numbers and currency, notification texts in the user's language (store `User.language`).

## Task 3.12 (optional) Deep links and sharing
Only if the owner says yes. Universal links and Android app links on a domain the owner controls, share buttons for products and providers, push taps routed through the same links.

## Task 3.13 Final pass
- Check `docs/API.md`, `docs/ENV.md`, `docs/DEPLOYMENT.md` (Cloudinary, push credentials, MSG91) and `docs/RUNBOOK.md` (what to do when push, SMS, image storage or reminders fail) for anything missing from tasks 3.1 to 3.10.
- Run everything: backend build and tests, admin and mobile type-checks, the security suite. List all new env variables in one table in `docs/ENV.md`.
- Write the final Phase 3 summary in `docs/PHASE3_PROGRESS.md`, including owner actions.

---

## Order and dependencies
3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, (3.11 and 3.12 only if approved), 3.13.
3.6, 3.9 and 3.10 do not depend on the earlier tasks and can be done earlier if you want.

## Owner actions (Claude Code cannot do these)
- Cloudinary account; put the keys in your local `backend/.env` and in the host settings for staging and production.
- Apple Developer account with an APNs key, and a Firebase project for Android push; add the credentials with `eas credentials`. Test push in a development or staging build, not Expo Go.
- MSG91 account and DLT registration (sender ID and an approved OTP template). Start early; approval takes days.
- Each service provider's contact email and phone for booking alerts.
- Approve the return policy wording (7 days, shipping not refunded unless defective or wrong item) and put it on the Policy screen.
- Real product photos ready to upload after 3.1.
- Decide whether 3.11 (Tamil/English) and 3.12 (deep links) are in.
