# Phase 3 progress

Task list: `docs/PHASE3.md`. One task per session, one commit per task.

## Done
- 3.1 Image upload pipeline
  - Backend: `modules/media` (multer memory upload, magic-byte check, sharp resize + metadata strip), `services/storage` (Cloudinary + local-disk dev provider behind one interface), `services/mediaCleanup.service.ts` (daily orphan job), `POST /api/admin/media`, `POST /api/media`, per-route rate limits.
  - Schema: `media_assets`, `product_images` (migration `20261219100000_media_pipeline`, backfills one gallery row per existing product image).
  - Product gallery: `images` on product create/update, cover kept equal to the first image; provider gallery now saved on update.
  - Shared: `imageUrlFor` (thumb / card / detail), media and gallery types. Admin: `ImageUploader`/`GalleryUploader` in product, category, variant, swatch and service provider forms (manual URL kept). Mobile: swipeable gallery, sized card images.
  - New dependencies: `multer`, `sharp`, `cloudinary` (+ `@types/multer`).
  - Not done: package gallery upload in admin (no package editor exists yet; the `package` purpose and the cleanup reference list are ready). Review/return photo columns must be added to `MEDIA_REFERENCE_COLUMNS` in tasks 3.4 and 3.5.

- 3.2 Push notifications and preferences
  - Backend: `services/push.service.ts` (Expo push client behind `PushClient`, a log client for development, batches of 100, dead-token cleanup, 15-minute receipts job); `dispatchNotification()` in `services/notification.service.ts` (in-app, then push if the preference allows, then email; never throws; `notifyOrderUpdate`, `notifyBookingUpdate` and `notifyPaymentSuccess` now route through it, so all existing call sites, which run after commit, use it). Routes: `GET/PUT /api/notifications/preferences`, `POST /api/notifications/devices` and `/devices/unregister` (unread count and read-all already existed).
  - Schema: `push_tokens`, `notification_preferences`, `push_tickets`; `NotificationType` gains `return`, `review`, `reminder`. Migrations `20261219110000_notification_types` (enum values only) and `20261219110100_push_notifications`.
  - Mobile: `expo-notifications` and `expo-device` (plugin in `app.json`), token registered after login and removed on logout, permission asked once after the first order or booking, tap opens the order or booking, unread badge on the Account tab, Account > Notification settings screen.
  - Tests: `tests/pushNotifications.test.ts` (tokens, several devices, replacing owner, preferences, receipts cleanup, push failure never breaking an order status change), env tests.
  - New dependencies: `expo-notifications`, `expo-device` (mobile). No backend dependency: Expo's push API is called with `fetch`.
  - Notes: the unread-count and mark-all-read endpoints and mobile hooks already existed. Push cannot be tested in Expo Go; the receipts job and ticket table are per-database, so several API instances are safe (deleting a settled ticket twice is harmless).

- 3.3 Order tracking and delivery events
  - Schema: `Order.courierName/trackingUrl/shippedAt/deliveredAt`, `order_events` (`OrderEventType`, `OrderEventActor`); migration `20261220090000_order_tracking_events` adds a "created" event to every existing order and backfills `shippedAt`/`deliveredAt` from the last update time for shipped/delivered orders.
  - Backend: `modules/orders/orderEvents.ts`; events are written in the same transaction as the change in order creation, payment (`markOrderPaidOnce` now does "paid" and pending to confirmed as two guarded updates, so it can no longer move a cancelled order), `cancelOrderAndRestore` (customer, admin, expiry job: "cancelled"/"expired", status read under a row lock), admin status/tracking changes, and refunds (`refundPayment` and the refund.processed webhook; once per refund). Shipped needs courier and tracking number; known couriers get an auto-built link; links must be http(s). New `POST /api/admin/orders/:id/notes` (internal by default). Customer responses hide internal notes and actor ids.
  - Admin: shipping fields, status note, history list, add-note form. Mobile: real timeline from events, courier, copyable tracking number, Track button.
  - Tests: `tests/orderTracking.test.ts` (events per flow, shipped validation, history order, notes visibility, races, migration backfill); `adminOrders.test.ts` now ships with a courier.
  - New dependency: `expo-clipboard` (mobile) for copying the tracking number. No new env variables.
  - Not done: an event for a failed payment attempt or a failed refund (only completed changes are recorded).

- 3.4 Returns and refunds
  - Schema: `refunds` ledger, `return_requests` (+ items, photos), `refunded_total` on orders and bookings (CHECK 0..total); migration `20261220120000_returns_and_refund_ledger` backfills one ledger row per already-refunded order or booking.
  - Backend: `payments/refund.ledger.ts` (reserve, complete, fail, external); `refundPayment` now reserves through the ledger (still idempotent for full refunds) and takes `{ returnRequestId }` for partial ones; webhooks update the ledger row; reconciliation checks the ledger. New `modules/returns` (customer + admin routes, see docs/API.md). Return events appear on the order history as notes.
  - Admin: Returns page (approve, reject, receive with restock choice, refund with optional shipping, retry, close). Mobile: Request return screen and Returns section on delivered orders.
  - Tests: `tests/returns.test.ts`; the security suite lists the two new owned routes.
  - Not done: return photos in the mobile app (the API, table and cleanup reference are ready; it needs `expo-image-picker`, a new native module); booking refunds use the ledger but have no partial-refund UI.

## Owner actions (collected)
1. 3.1: create a Cloudinary account, set `STORAGE_PROVIDER=cloudinary` and `CLOUDINARY_*` on staging and production (see `docs/ENV.md`); development works without them (files go to `backend/uploads`, which is git-ignored).
2. 3.1: run `npx prisma migrate deploy` on staging/production (dev: `npx prisma migrate dev`).
3. 3.2: run `npx prisma migrate deploy` on staging/production. Set `PUSH_PROVIDER=expo` there (it is the default outside development).
4. 3.2: add push credentials with `eas credentials`: an APNs key (Apple Developer account) for iOS and FCM credentials (Firebase project) for Android. Build with `eas build --profile development` (push cannot be tested in Expo Go).
5. 3.2: owner test: place an order, change its status in admin, receive the push; switch Orders off in Account > Notification settings and confirm no push.
6. 3.3: run `npx prisma migrate deploy` on staging/production (dev: `npx prisma migrate dev`). Stop the dev server first if `prisma generate` reports a locked file.
7. 3.3: rebuild the mobile app (new native module `expo-clipboard`; needs a new development build, not Expo Go-only changes).
8. 3.3: owner test: take one order through every status in admin (shipped needs courier and tracking number) and check the timeline, Track button, copy, and notifications in the app.
9. 3.4: run `npx prisma migrate deploy` on staging/production (dev: `npx prisma migrate dev`); stop the dev server first if `prisma generate` reports a locked file.
10. 3.4: owner test: deliver an order, request a return for one of two items in the app, approve, receive and refund in admin, and check the amount in Razorpay's test dashboard and in the app.
