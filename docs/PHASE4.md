# Phase 4: Launch and Compliance (task list for Claude Code)

Goal: everything the App Store, Google Play, Razorpay and Indian law expect before real customers pay: policies, account deletion, support info, tax invoices, force-update, store-ready builds. Phases 1 to 3 are done.

Branch: `git checkout -b phase-4-launch`. One task per Claude Code session, one commit per task.

## Locked decisions (defaults; tell me if you want any changed)
| Topic | Decision |
|---|---|
| Policies | Privacy, Terms, Refund/Return, Shipping, About: stored in the database, edited in admin, shown in the app and on public web pages (`/legal/<slug>`) because both stores need a public URL. Starting text is a draft; the owner must review it (ideally a lawyer). |
| Support | Support email, phone, WhatsApp number, hours, and an FAQ list, all edited in admin and shown on the Help screen. |
| Account deletion | In the app (Account > Delete account, asks for password or OTP) and on a public web page (Google Play requires it). Personal data is erased; order and invoice records stay for tax law, with the name, phone, email and address removed. Blocked while an order is undelivered or a booking is upcoming. |
| Force update | `GET /api/app-config` returns minimum and latest app version per platform and a maintenance flag. Below minimum, the app shows a blocking "Update" screen; below latest, a dismissible banner. |
| GST invoices | Only if the owner gives a GSTIN. Prices stay GST-inclusive. Invoice number is sequential per financial year (`TB/2026-27/000001`), created when an order is paid (or delivered for COD). PDF with seller, buyer, items, tax split (CGST+SGST in the seller's state, otherwise IGST), shipping, totals. Without a GSTIN, a plain receipt. Downloadable in app and admin, emailed on payment. |
| Shipping | Flat fee and platform fee become admin settings, plus an optional "free shipping above Rs X". |
| Cash on delivery | Not at launch (online payment only). |

## Preflight
- Phase 3 committed; `npm run build` and `npm test` in backend pass; `npx tsc --noEmit` in admin and mobile pass.

## Task 4.1 App settings, policies, support
Files: `prisma/schema.prisma` (`AppSetting` key/value; `ContentPage`: slug, title, body markdown, updatedAt), new backend module, public route `/legal/:slug` (simple HTML), admin "Content & Settings" page, mobile Policy and Help screens.
Do: seed draft Privacy, Terms, Refund/Return (7 days, as in Phase 3), Shipping, About pages and an FAQ; admin edit; mobile screens read from the API (cached); settings for support contact, flat shipping fee, platform fee, free-shipping threshold; order totals use these settings instead of the hardcoded constants.
Tests: settings change totals, public page renders, only admin can edit.

## Task 4.2 Account deletion
Files: `modules/users/*`, mobile Account screen, public `/delete-account` web page, admin note.
Do: delete endpoint (re-authenticate with password or OTP), refuse while active orders or upcoming bookings exist, otherwise anonymize the user, delete addresses, push tokens, wishlist, cart, reviews' personal fields (keep ratings), sessions; keep orders and invoices without personal data. Web page explains the process and links to the in-app flow, plus an email request form for people who lost the app.
Tests: blocked with active order, anonymization removes personal data, tokens revoked, login fails afterwards.

## Task 4.3 Force update and maintenance mode
Files: `GET /api/app-config`, `AppSetting` keys, mobile startup gate, admin settings fields.
Do: as in the decisions table; the mobile app calls it at start and when returning to foreground; fail open if the call fails.
Tests: version comparison (including 1.10 vs 1.9), maintenance flag.

## Task 4.4 Invoices and GST
Files: `prisma/schema.prisma` (`Invoice`: number, orderId, issuedAt, pdfUrl or generated on demand, seller/buyer snapshot; sequence per financial year; settings for GSTIN, legal name, address, state), PDF generation (`pdfkit`), email attachment, mobile "Download invoice" on paid orders, admin order page link.
Do: number allocation inside a transaction (no gaps or duplicates under concurrency); snapshot of seller and buyer at issue time; credit note record when a return is refunded (Phase 3.4) with its own number; works without GSTIN as a receipt.
Tests: concurrent invoices get unique sequential numbers, tax split (same state vs other state), refund creates a credit note, user cannot download another user's invoice.

## Task 4.5 Store readiness (mobile)
Files: `mobile/app.json`, `mobile/eas.json`, `docs/STORE_LISTING.md`.
Do: production, staging and development EAS profiles; app name, bundle id / package, version and build number auto-increment; permission texts (camera/photos, notifications) in clear language; remove unused permissions; icon and splash check; `docs/STORE_LISTING.md` with the short and long description, keywords, category, age rating answers, Apple privacy "nutrition label" answers and Google Data safety answers based on what the app really collects (derive from the code), privacy and support URLs, and a screenshot shot-list.
Tests: none besides `npx expo-doctor` and `npx tsc --noEmit` for mobile.

## Task 4.6 Cleanup and docs
Do: delete `mobile/.expo-bundle-test*` and `New Text Document.txt` if still there; bring README, `docs/API.md` (every endpoint including shipped status, payment sync, webhook, new Phase 3 and 4 routes), `docs/ENV.md` (one table of all variables), `docs/DEPLOYMENT.md` and `docs/RUNBOOK.md` up to date.

## Task 4.7 Final full check and launch runbook
Do: run everything once: backend build and full tests, admin and mobile type-checks, security suite, `npm audit` for production dependencies; add a small smoke-test script (`scripts/smoke.sh` or Node) that hits `/health`, `/ready`, products, login and app-config on a given base URL; write `docs/LAUNCH.md`: step-by-step go-live (switch Razorpay live keys and webhook, env on host, migrate, seed no demo data, create the real admin, smoke test, one real small order and refund, build and submit the apps, monitoring check, rollback steps). Fix whatever fails.

---

## Order
4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7. (4.1 first because 4.4 and 4.5 use its settings and URLs.)

## Owner actions (Claude Code cannot do these)
- Review and approve the policy text; a lawyer check is wise because the refund and privacy terms are legally binding.
- Decide: do you have a GSTIN? Give legal name, address and state for invoices.
- Apple Developer account (about 99 USD per year) and Google Play Console (25 USD one time); both take days to verify.
- Razorpay: finish KYC, live keys, webhook for production.
- Real products and photos loaded through admin, real provider details.
- Domain name for the API, admin and legal pages.
- App screenshots (shot-list comes from task 4.5) and store listing text approval.
- Test on real phones: full order, return, booking, deletion of a test account.
