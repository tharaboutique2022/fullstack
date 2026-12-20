# Store listing: Thara Boutique

> **Draft, review before launch.** Written from what the code actually does (task 4.5). Re-check every answer against the app you submit; a wrong privacy answer can get an app rejected or removed.

## Identity
| Field | Value |
|---|---|
| App name | Thara Boutique |
| iOS bundle id / Android package | `com.tharaboutique.app` (staging and development builds add `.staging` / `.dev`) |
| Version | `1.0.0` in `mobile/app.json`; build number and version code are auto-incremented by EAS (`appVersionSource: remote`, `autoIncrement: true`) |
| Category | Apple: Shopping (secondary: Lifestyle). Google Play: Shopping (or Beauty) |
| Price | Free, no in-app purchases (payments are for physical goods and real-world services, via Razorpay) |
| Contact | support email, phone and hours from admin > Content & Settings |

## URLs (replace `<api-domain>` with the production API domain)
| Use | URL |
|---|---|
| Privacy policy | `https://<api-domain>/legal/privacy` |
| Terms of service | `https://<api-domain>/legal/terms` |
| Refund and return policy | `https://<api-domain>/legal/refund` |
| Account deletion (Google Play requires a web URL) | `https://<api-domain>/delete-account` |
| Support URL | `https://<api-domain>/legal/about` (or your own website) |
| Marketing URL (optional) | your website |

All policy pages are drafts until the owner reviews and saves them in admin.

## Short description (Google Play, max 80 characters)
Shop beauty products and book salon services in one app.

## Subtitle (Apple, max 30 characters)
Beauty products and bookings

## Promotional text (Apple, max 170 characters)
Order beauty favourites, book trusted salon and beauty professionals, and pay securely online. Track every order and appointment in one place.

## Long description (max 4000 characters)
Thara Boutique brings beauty shopping and salon bookings together.

Shop
- Browse beauty products by category and search with spelling tolerance.
- See clear prices, shipping and fees before you pay.
- Pay securely online with UPI, cards or net banking through Razorpay.
- Track your order from confirmation to delivery, with courier tracking links.
- Return eligible items within 7 days and get refunds to your original payment method.
- Save favourites to your wishlist and apply coupon codes at checkout.
- Download your invoice or receipt for every paid order.

Book
- Find beauty and salon service providers, see packages and prices.
- Pick a date and time slot and pay online to confirm.
- Get reminders before your appointment, reschedule or cancel from the app.

Stay informed
- Optional notifications for orders, bookings and offers. You choose which ones in Account > Notification settings.

Your data, your choice
- Delete your account and personal data any time from Account > Delete account.

Support is available in the app under Help & Support.

## Keywords (Apple, max 100 characters, comma separated)
beauty,salon,makeup,skincare,cosmetics,booking,appointment,boutique,shop,wishlist

## What's new (first release)
First release of Thara Boutique.

## Age rating answers
No violence, sexual content, profanity, gambling, horror, drugs, alcohol or medical content. No user-to-user chat. Users can post product and service reviews (moderated by the store admin: reviews can be hidden and reported).
- Apple: 4+ (answer "None" to every content question; "User-generated content": reviews are moderated and reportable, so describe moderation if asked).
- Google Play IARC questionnaire: Reference / shopping app, no violence, no sexuality, no controlled substances, no gambling, **users can interact / share content: reviews only**, **shares location: no**, **digital purchases: no**. Expected rating: Everyone / 3+.

## Permissions (and why)
| Permission | Used for | Where |
|---|---|---|
| Photo library (read, only when the user picks a picture) | Attaching photos to a review | Review form |
| Notifications | Order, booking and (optional) offer updates; the user can refuse and still use the app | Account > Notification settings |
| Internet | Everything | all |
| Camera, microphone, location, contacts | **Not used.** Blocked in `app.json` | none |

## Apple "App Privacy" (nutrition label) answers
Data **linked to the user**, used for **App Functionality** only unless stated. **Tracking: No** (no ads, no data brokers, no cross-app tracking; no App Tracking Transparency prompt).

| Apple data type | Collected? | Purpose | Notes |
|---|---|---|---|
| Name | Yes | App functionality, customer support | Account, orders, bookings |
| Email address | Yes | App functionality, account, support | Login, order and booking emails, invoices |
| Phone number | Yes | App functionality | Delivery contact, booking contact, optional phone login (SMS code) |
| Physical address | Yes | App functionality | Delivery addresses |
| Purchases (purchase history) | Yes | App functionality | Orders, bookings, invoices |
| Photos or videos | Yes (optional) | App functionality | Review photos the user chooses |
| Other user content | Yes (optional) | App functionality | Review text, return reasons, order notes |
| Device ID | Yes | App functionality | Push notification token (and device name) |
| Crash data / performance data | Yes | App functionality (diagnostics) | Sentry, only when a DSN is set in the build; **not linked to the user** if you leave user data off in Sentry |
| Payment info | **No** (handled entirely by Razorpay; the app and server never see card, UPI or bank details) | | The server keeps only the payment reference and amount |
| Location, contacts, browsing history, search history (sent to us), health, financial info, sensitive info, identifiers for advertising | No | | Recent searches are stored only on the phone |

## Google Play "Data safety" answers
- **Does the app collect or share user data?** Collects: yes. Shares with third parties: yes, only as listed below (service providers acting on our behalf, which Google does not count as "sharing" when they only process data for the app; still list Razorpay and the courier handling as needed).
- **Is all user data encrypted in transit?** Yes (https only in release builds).
- **Can users request data deletion?** Yes: in the app (Account > Delete account) and on the web at `https://<api-domain>/delete-account`.

| Google data type | Collected | Shared | Purpose | Optional |
|---|---|---|---|---|
| Personal info: Name | Yes | With delivery partners and service providers (needed to fulfil orders and bookings) | App functionality, account management | No |
| Personal info: Email address | Yes | No | App functionality, account management, communications | No |
| Personal info: Phone number | Yes | With delivery partners and service providers | App functionality, account management | Yes (optional unless needed for delivery or bookings) |
| Personal info: Address | Yes | With delivery partners | App functionality | No (needed to deliver) |
| Financial info: Purchase history | Yes | No | App functionality | No |
| Financial info: Payment info (card, UPI, bank) | **No** (entered on Razorpay's payment page) | | | |
| Photos and videos: Photos | Yes | No | App functionality (reviews) | Yes |
| Messages / other in-app content | Yes (reviews, return reasons, notes) | No | App functionality | Yes |
| App activity: In-app search history | **No** (kept only on the device) | | | |
| App info and performance: Crash logs, diagnostics | Yes (if Sentry DSN is configured) | Sentry (processor) | Analytics / diagnostics | No |
| Device or other IDs: push token | Yes | Expo push service (processor) | App functionality (notifications) | Yes |
| Location, contacts, calendar, audio, health, web browsing | No | | | |

Data is deleted: account data on request; order, payment and invoice records are kept as long as Indian tax law requires, with personal details removed.

## Review notes for Apple and Google
- Provide a test customer account (email and password) that has at least one delivered order, and test payment instructions: the review build must point at a backend using **Razorpay test mode** or a clearly marked demo path; otherwise reviewers cannot pay. Do not give reviewers real payment instructions on production.
- Say that physical goods and real-world services are paid through Razorpay (permitted outside in-app purchase), and that there is no digital content.
- Mention account deletion path: Account > Delete account.

## Screenshot shot-list
Take on a real device or simulator with realistic demo content (real product photos, no "test" names). Sizes: iPhone 6.9" (1290x2796) and 6.5" (1284x2778), iPad 13" if `supportsTablet` stays on, Android phone (1080x1920 or larger) plus 7" and 10" tablet if you want tablet listing.
1. Home: banners and categories.
2. Category browse and product list with prices.
3. Product detail: photos, variants, add to cart.
4. Search with results (typo tolerance, e.g. "lipstik").
5. Cart and checkout: address, shipping fee and total.
6. Payment success and order confirmation.
7. Order tracking: timeline with courier tracking.
8. Services: provider list and provider detail with packages.
9. Booking: date and time slot picker and booking confirmation.
10. Account: wishlist, notification settings, Delete account (shows privacy control).
Also needed: app icon 1024x1024 (done, no transparency), Google Play feature graphic 1024x500 (not in the repo, create it), optional preview video.

## Before you submit (owner checklist)
1. Fill `REPLACE-WITH-STAGING-API-URL` and the Apple `ascAppId` in `mobile/eas.json`; confirm the production API URL.
2. Run `eas build:version:set` once per platform if you have shipped builds before (remote versioning starts from `buildNumber 1` / `versionCode 1`).
3. Read and save every policy page in admin; fill the support email, phone and hours.
4. Set the app store links in admin (App Store URL, Play Store URL) and the minimum/latest versions once the apps are live.
5. Replace `assets/splash-icon.png` if it should have a transparent background (it is an opaque 1024x1024 image shown on `#FFFBFC`).
6. Fill in the Android SHA-256 fingerprints and iOS app id env variables for deep links (see docs/ENV.md).
