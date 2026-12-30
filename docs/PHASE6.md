# Phase 6: Sign-in (phone OTP widget, Google) and web-readiness

Order: mobile app launches first; the web store follows soon after and uses the same API and database.
Status: 6.1 to 6.3 built; the rest is planned.

## Account rules (apply to every client)
- One person, one account. Email is unique; a verified phone number is unique.
- Phone OTP, email and password, and Google are three ways into the same account.

| Sign-in | Situation | Result |
|---|---|---|
| Phone OTP | Verified number exists | Sign in to that account |
| Phone OTP | New number, new email | Create account |
| Phone OTP | New number, email already used | Refuse: sign in the old way, then add the phone |
| Google | Google ID already linked | Sign in |
| Google | Same email, email verified on our side | Link and sign in |
| Google | Same email, not verified | Ask for password or OTP of that account, then link |
| Google | New email | Create account, then ask to verify a phone |

- Never merge two existing accounts automatically (orders and invoices).
- A number that was only typed in (unverified) never signs anyone into an existing account. Its owner signs in the old way and verifies the number from the profile. (Wiping the password on an OTP "claim" was rejected: whoever set up the account could reset it again through their own email.)

## Tasks (one per session)
- [x] 6.1 Account rules: `emailVerifiedAt` (migration, set when a password-reset code is used), takeover fix, emails stored lowercase, tests.
- [x] 6.2 MSG91 OTP widget, backend: verify the access token on the server, take the phone number from MSG91's reply (never from the client), reject reused tokens; covers login, phone linking and account-deletion confirmation. Keep the SMS provider interface so a DLT template can replace the widget.
- [x] 6.3 MSG91 OTP widget, mobile (new dependency, needs a new native build). Type-checked, unit-tested and bundled; tested by the owner on an Android development build.
- [ ] 6.4 Google sign-in, backend and mobile: verify the ID token on the server; accept a list of client IDs (Android, iOS, web).
- [ ] 6.5 iPhone: Sign in with Apple (or hide Google on iOS). Check the current App Store guideline first.

## Build now so the web store needs no rework
- All rules (prices, stock, coupons, account linking) stay in the backend.
- Sign-in endpoints accept tokens from both mobile and web client IDs.
- `CORS_ORIGIN` already takes a comma-separated list: add the web origin when it exists.
- Types and the API client stay in `shared/`, free of React Native imports.

## Web store (after the app launches)
- [ ] 6.6 Refresh token in an HttpOnly, Secure, SameSite cookie for web clients, with CSRF protection; mobile keeps sending it in the body.
- [ ] 6.7 Web store (recommended: Next.js, for search visibility), Razorpay web checkout, MSG91 web widget, Google web client.

## Needed from the owner
- MSG91 widget ID and token; check what the free allowance covers, the SMS rate, and set a monthly cap.
- Start DLT registration.
- Google Cloud OAuth client IDs (Android, iOS, web).

## To confirm before building
- Exact MSG91 widget SDK and endpoints, from docs.msg91.com/otp-widget.
- How MSG91 limits OTP abuse, since the widget sends from the client and bypasses our server rate limits.
