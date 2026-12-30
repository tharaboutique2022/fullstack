# Testing feedback (staging app)

Problems and changes noted while testing. Add new items at the bottom; fix them one per task.
"Likely cause" comes from reading the code. It is not confirmed on a device unless it says so.

| # | Item | Type | Priority | Status |
|---|---|---|---|---|
| 1 | Cannot choose a location | Change | Low | Open |
| 2 | Deliver only to Tamil Nadu pincodes | Change | High | Open, needs owner answers |
| 3 | Account tab keeps showing Notifications (or another page) | Bug | High | Open |
| 4 | Order stays pending; payment only works from "Retry payment" | Bug | High | Open |
| 5 | Order confirmation email does not arrive | Bug | High | Cause found: Brevo blocks the server IP |
| 6 | Branded email template (logo, address) | Change | Medium | Open, needs owner details |

## 1. Cannot choose a location

- **Reported:** the location at the top cannot be chosen. The owner is fine with this for now.
- **In the code:** there is no location picker. The icon opens Addresses (signed in) or the Account page (signed out), and the text falls back to a fixed "Chennai, Tamil Nadu" (`mobile/src/hooks/useAppHeaderActions.ts`).

## 2. Deliver only to Tamil Nadu pincodes

- **Wanted:** for now, only Tamil Nadu pincodes are accepted, so nobody orders from a place with no delivery.
- **In the code:** any 6 digits are accepted (`backend/src/modules/addresses/address.validation.ts`). The default delivery policy text says "across India" (`backend/src/modules/settings/defaultContent.ts`; also check the text saved in admin).
- **Suggested fix:** check on the server, both when an address is saved and at checkout (addresses saved earlier must be caught too), and show a clear message in the app. Keep the allowed pincodes or prefixes in an admin setting so more areas can be added without a new app build.
- **Note:** Tamil Nadu pincodes start with 60 to 64, but that range also holds Puducherry pincodes, so a prefix check alone is not exact.
- **Owner to answer:** Is Puducherry included? Does the same limit apply to service bookings?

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
