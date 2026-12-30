# Testing feedback (staging app)

Problems and changes noted while testing. Add new items at the bottom; fix them one per task.
"Likely cause" comes from reading the code. It is not confirmed on a device unless it says so.

| # | Item | Type | Priority | Status |
|---|---|---|---|---|
| 1 | Cannot choose a location | Change | Low | Deferred: owner is fine with it for now |
| 2 | Deliver only to Tamil Nadu pincodes | Change | High | Fixed in code (Tamil Nadu only, no Puducherry; bookings not limited) |
| 3 | Account tab keeps showing Notifications (or another page) | Bug | High | Fixed in code, check on a phone |
| 4 | Order stays pending; payment only works from "Retry payment" | Bug | High | Fixed in code, check on a phone |
| 5 | Order confirmation email does not arrive | Bug | High | Fixed: server IP allowed in Brevo |
| 6 | Branded email template (logo, address) | Change | Medium | Layout done; owner saves logo and business details in admin |
| 7 | Confirm the number before sending the OTP, and show the SMS waiting timer | Change | Medium | Fixed in code, check on a phone |
| 8 | Resend code gives a phone call instead of an SMS | Bug | High | Fixed in code, check on a phone |
| 9 | MSG91 webhook (delivery reports) | To check | Low | Checked, see notes |
| 10 | Check whether WhatsApp can be integrated | To check | Low | Checked, see notes |
| 11 | A "No internet" page or popup | Change | Medium | Fixed in code, check on a phone |
| 12 | Rework the whole navigation (Back button, tabs) | Bug | High | Fixed in code, check on a phone |
| 13 | Push notifications do not arrive on the phone | Bug | High | Set up for staging, check on a phone |
| 14 | Admin site logs out on page refresh | Bug | High | Fixed |
| 15 | App looks generic; products share the same image | Change | Medium | Waiting for real photos from owner; redesign is a separate task |
| 16 | Admin: product edit page shows an error, stock cannot be changed | Bug | High | Fixed |

## 1. Cannot choose a location

- **Reported:** the location at the top cannot be chosen. The owner is fine with this for now.
- **In the code:** there is no location picker. The icon opens Addresses (signed in) or the Account page (signed out), and the text falls back to a fixed "Chennai, Tamil Nadu" (`mobile/src/hooks/useAppHeaderActions.ts`).

## 2. Deliver only to Tamil Nadu pincodes

- **Wanted:** for now, only Tamil Nadu pincodes are accepted, so nobody orders from a place with no delivery.
- **In the code:** any 6 digits are accepted (`backend/src/modules/addresses/address.validation.ts`). The default delivery policy text says "across India" (`backend/src/modules/settings/defaultContent.ts`; also check the text saved in admin).
- **Suggested fix:** check on the server, both when an address is saved and at checkout (addresses saved earlier must be caught too), and show a clear message in the app. Keep the allowed pincodes or prefixes in an admin setting so more areas can be added without a new app build.
- **Note:** Tamil Nadu pincodes start with 60 to 64, but that range also holds Puducherry pincodes, so a prefix check alone is not exact.
- **Owner to answer:** Is Puducherry included? Does the same limit apply to service bookings?
- **Done:** checked when an address is saved and at checkout. The list is in admin, Content & Settings, Delivery area. The Puducherry and Karaikal pincodes in the default list are best effort: **owner to check them**. If a delivery policy was saved in admin, update its "across India" text there.

## 3. Account tab keeps showing Notifications

- **Reported:** after opening Notifications (or another page), tapping Account shows that page again, not the Account page with orders, wishlist and services.
- **Likely cause:** the tab bar resets the Account stack only when it can read the stack's state (`mobile/src/components/navigation/MainTabBar.tsx`). When the stack is first opened straight on Notifications (for example from the Home bell), that state is probably not available yet, so nothing is reset.
- **Suggested fix:** make the Account tab open its first screen explicitly, and test every way in (header bell, location icon, cart, payment result).

## 4. Order stays pending; payment does not complete at checkout

- **Reported:** every order goes to pending. Payment does not work right after placing it; it works only with "Retry payment".
- **Wanted:** pay on the spot, and the order is confirmed only when payment succeeds.
- **In the code:** the app is meant to open Razorpay straight after "Place order" (`mobile/src/screens/CheckoutScreen.tsx`).
- **Seen on the phone (owner):** after "Place order" the app goes back to the cart, so the payment page is not shown.
- **Likely cause (from the code, fits what was seen):** placing the order empties the cart, and the checkout screen then redirects to the cart because it has no items. This can collide with opening the payment screen.
- **Suggested fix:** stop the checkout screen redirecting to the cart while an order is being placed, so payment can open.
- **Suggested design:** keep creating the order as "payment pending" before payment (the server needs it to hold stock and to match the Razorpay payment), open payment immediately, show "Order confirmed" only after the server verifies payment, label unpaid orders "Payment pending", and cancel them automatically after a time limit (check first whether this already happens).
- **Also check:** service bookings use the same payment screen.

## 5. Order confirmation email does not arrive

- **Reported:** ordering used to send a confirmation email to Gmail; on staging nothing arrives.
- **In the code:** email goes through SMTP (`backend/src/services/email.service.ts`). Without SMTP settings nothing is sent and nothing is logged in production mode. A send failure is caught, so the order still succeeds.
- **Cause (from the staging logs):** `Invalid login: 525 5.7.1 Unauthorized IP address`. The mail provider (Brevo) does not allow the server IP. Production uses the same settings and server, so it is very likely affected too.
- **Fix:** add the server IP to the authorised IPs in Brevo (no code change), then test an order.

## 6. Branded email template

- **Wanted:** emails carry the Thara Boutique logo, address and contact details and look professional.
- **In the code:** all emails are plain text (`backend/src/services/email.service.ts`).
- **Suggested fix:** one shared HTML layout for order, booking, password reset and invoice emails, keeping the plain-text version too.
- **Owner to answer:** logo file, business address, phone, support email, and whether to show a GSTIN.
- **Done:** emails have an HTML layout. In admin, Content & Settings, save the logo URL (Email), legal name, address and GSTIN (Invoice details) and support phone and email. Contacts still at their built-in placeholder are left out.

## 7. Confirm the number and show a timer

- **Wanted:** before sending an SMS, ask "is this number correct?" (show the number, allow editing). After sending, show a clear timer while waiting for the SMS.
- **In the code:** login has a 30 second "Resend code in Ns" countdown (`mobile/src/components/auth/useWidgetOtp.ts`). There is no confirmation step.
- **Apply to:** every screen that sends a code: login, sign-up, linking a phone, account deletion.

## 8. Resend code gives a call instead of an SMS

- **Reported:** the first SMS did not arrive; on resend, a voice call came. Customers expect an SMS.
- **Likely cause:** the app resends without naming a channel (`mobile/src/lib/otpFlow.ts`), so MSG91 uses the retry channel configured on the widget.
- **Suggested fix:** set the widget retry to SMS in the MSG91 dashboard (no new build), or pass the SMS channel (`retryChannel` 11) from the app. A "Call me instead" button could be offered separately.
- **Also check:** why the first SMS did not arrive (MSG91 OTP delivery logs).

## 9. MSG91 webhook

- **Wanted:** find out what it is and whether to use it.
- **What it is:** MSG91 calls a URL on our server with delivery reports (delivered or failed). It does not change how login works; it helps to see why an SMS did not arrive. It needs a new server route.
- **Checked:** not needed for login. MSG91 dashboard delivery logs already show why an SMS failed. Build the webhook only if failures should appear in our admin.

## 10. WhatsApp

- **Wanted:** check whether WhatsApp can be integrated (for example OTP or order updates). Not to be built yet.
- **Checked:** possible, not built. It needs a WhatsApp Business account verified by Meta, a number for it, approved message templates, and a provider (MSG91 offers WhatsApp) with per-message charges. OTP and order updates would each need their own template.

## 11. No internet page or popup

- **Wanted:** when there is no internet, show a clear full page or popup.
- **In the code:** there is only a small banner (`mobile/src/components/layout/OfflineBanner.tsx`).
- **Suggested fix:** a full-screen "No internet connection" message with a "Try again" button that closes by itself when the connection returns. Keep what the customer typed, and do not cover a payment that is in progress.

## 12. Back button and navigation in general

- **Reported:** on Notifications, Back goes to Addresses, the next Back to another page, then to Edit profile. The owner wants the whole navigation looked at.
- **Likely cause:** screens opened from other tabs (header bell, location icon, cart, checkout) are pushed on top of whatever the Account tab already held, and the tab reset in `mobile/src/components/navigation/MainTabBar.tsx` does not clear them. In React Navigation 7, `navigate` to a screen already in the stack adds it again instead of going back to it. Same root as item 3.
- **Suggested fix (together with item 3):** when another tab opens an Account screen, rebuild that stack as Account home plus the screen, so Back always goes to a predictable place. Also check the Android back button and the screens after payment and login.
- **Owner wants:** the whole navigation reworked, not only this case.
- **Paths to cover:** header bell and location icon, Cart and Checkout links to Login, Addresses and My orders, payment result to order or booking detail, booking checkout, Home banners, Search results, Wishlist and product pages.

## 13. Push notifications do not arrive

- **Reported:** the notification shows inside the app, but no push notification comes to the phone.
- **Likely cause (not confirmed):** Android push needs Firebase (FCM). The repository has no `google-services.json` and `mobile/app.config.js` does not point to one, so the app probably cannot get a push token.
- **Suggested fix:** owner creates a Firebase project with an Android app for each package name in use (production, `.staging`, `.dev`), adds `google-services.json` to the app config, and uploads the FCM V1 service account key with `eas credentials` (never commit that key). Needs a new build. Check too that notification permission was granted.
- **Done:** `mobile/app.config.js` uses `mobile/google-services.json` when the file exists. Firebase project `thara-boutique-8490c` has the three Android apps. The staging app has its FCM V1 key in `eas credentials`, and staging build versionCode 4 includes the file. Still needed: a test on a phone, and the FCM V1 key for the production and dev apps before building them.

## 14. Admin site logs out on refresh

- **Reported:** refreshing the admin page logs out.
- **Cause (from the code):** after a reload the access token is gone, and the first call is `/api/auth/me`. `shared/src/apiClient.ts` never renews the session for paths starting `/api/auth/`, so the 401 logs the admin out although the refresh token is still valid.
- **Suggested fix:** skip renewal only for the sign-in, refresh and logout calls, not for `/api/auth/me`, with a test.
- **Also check:** the mobile app uses the same client, so it may be logged out when its access token expires.

## 15. App looks generic, images repeat

- **Reported:** the app looks cliché and products show the same image.
- **Wanted:** different, proper images for the categories, brands and products, and a less generic look.
- **In the code:** the sample data reuses one placeholder image (`backend/prisma/seed.ts`). The images are data, so they can be changed from admin without a new build.
- **Suggested fix:** the owner uploads real product photos in admin. Until then, freely licensed photos per category can be put in the sample data. Design changes are a separate task.

## 16. Admin stock does not save after 0

- **Reported:** after stock is reduced to 0 in admin, a new number entered later does not save.
- **In the code (not reproduced):** the server accepts any whole number from 0 up. Which screen (Products edit or Inventory adjust) and which message appears are not known yet. Inventory "Adjust" takes a change (+ or -), not the new total.
- **Related bug found while reading:** saving a product with variants can be rejected when the option names are not in alphabetical order (for example Size then Color). `admin/src/components/forms/ProductForm.tsx` sorts each variant's values by option name, but `backend/src/modules/products/product.service.ts` matches them by position. The sample dresses are affected.
- **Owner confirmed:** the error is on the product edit page; stock cannot be edited there (seen with a variant product). This points to the option order bug above.
- **Second cause (from the code):** saving deletes and recreates every variant (`syncProductVariants` in `backend/src/modules/products/product.service.ts`). Cart and order rows keep a restricted link to a variant, so saving a product that is in a cart or has been ordered is expected to fail. Fixing the option order alone would not be enough.
- **Suggested fix:** update variants in place (keep their ids), deactivate instead of delete the ones with orders, record stock changes, and sort values by option position in the server and admin. Add a test that saves an ordered variant product. Review before committing (stock code).
- **Done:** variants are updated in place and keep their ids; a removed variant that was ordered is kept hidden; stock that was not edited is not overwritten.
