# Phase 5: Admin Growth Features and Polish (task list for Claude Code)

Goal: the owner can run the business from the admin app: see numbers, manage stock, banners and offers, give staff limited access, export data, and message customers. Phases 1 to 4 are done.

Branch: `git checkout -b phase-5-admin-growth`. One commit per task.

Already done in earlier phases (do not rebuild): review moderation (3.5), refunds and returns pages (1, 3.4), order and booking status screens, Today's bookings (3.7), settings and content pages (4.1).

## Locked decisions (defaults)
| Topic | Decision |
|---|---|
| Staff roles | `owner` (everything), `manager` (everything except staff, settings, refunds above Rs 5,000 and data export), `staff` (orders, bookings, stock; no money actions, no content, no analytics). Existing admin becomes `owner`. Enforced on the server per route, and hidden in the admin UI. |
| Audit log | Every admin write action records who, what, entity, before/after summary (no secrets), IP, time. Read-only, owner only, kept 1 year. |
| Analytics | Daily/weekly/monthly revenue (paid orders minus refunds), orders by status, average order value, top products, new customers, coupon usage, booking counts by provider and service, no-show rate, return rate. Times in India time. |
| Stock | `Product` and variants get a quantity and a low-stock threshold (default 5), if Phase 1 did not already. Low-stock list, daily email to owner, stock adjustment with reason and history. |
| Banners | Home screen banners (image, optional link to product/category/provider/coupon), order, active dates, on/off. Cached in the app. |
| Broadcast | Admin sends a push (and optional in-app) message to all customers or a segment (ordered in last 30 days, no order yet, booked a service). Only to customers who allowed the "offers" preference. Rate-limited to 3 broadcasts per day, with a preview and a test-send to the admin first. |
| CSV export | Orders, customers (owner only), bookings, products, stock; date filters; streamed, no personal data beyond what the role may see. |

## Task 5.1 Staff roles and audit log
Files: `prisma/schema.prisma` (role enum extended, `AuditLog`), auth middleware, a `requireRole` helper, admin "Staff" page (owner only: create, deactivate, change role, reset password), audit middleware on admin write routes, admin "Activity log" page.
Do: apply roles to every admin route (the Phase 2 security test must fail if an admin route has no role rule); staff accounts need strong passwords; deactivating a user revokes tokens; log money actions and role changes with extra detail.
Tests: each role allowed/denied on sample routes, deactivated staff blocked, audit row written, owner cannot remove the last owner.

## Task 5.2 Analytics dashboard
Files: `modules/analytics/*`, admin Dashboard page.
Do: endpoints with date-range and grouping; SQL aggregation (not loading all rows); dashboard cards, revenue line chart, top lists, booking and return stats; compare with the previous period.
Tests: totals with refunds and partial refunds, India-time day boundaries, empty range, non-owner/manager denied.

## Task 5.3 Inventory and low-stock alerts
Files: stock fields and `StockAdjustment` history, admin Inventory page, daily low-stock email job (once per day, claimed so several instances do not double-send), `OWNER_EMAIL`.
Do: list with filters (low, out), quick adjust with reason, history per product; order, cancel, return restock paths write history rows.
Tests: adjustment history, low-stock list, daily email sent once, negative stock rejected.

## Task 5.4 Banners and home content
Files: `Banner` table, admin Banners page (upload with the Phase 3 uploader, reorder, schedule), public `GET /api/banners`, mobile home carousel with link handling.
Tests: schedule filtering, ordering, inactive hidden, only admin/manager can edit.

## Task 5.5 Broadcast notifications
Files: `Broadcast` table (message, segment, status, counts), admin Broadcast page, sender job using the Phase 3 push service in batches.
Tests: segment selection, preference respected, daily limit, test-send goes only to the admin, counts recorded.

## Task 5.6 CSV export
Files: `modules/exports/*`, buttons on admin Orders, Bookings, Products, Customers, Inventory pages.
Do: streaming CSV with filters, escape formula injection (cells starting with `=`, `+`, `-`, `@`), role limits from the decisions table, audit entry per export.
Tests: filters, escaping, role denied, large export streams.

## Task 5.7 Polish and final check
Do: admin UI pass (loading, error, empty states, table pagination and search on every list, mobile-width layout), update `docs/API.md`, `docs/ENV.md`, `docs/RUNBOOK.md` for Phase 5, run everything once (backend build and full tests, admin and mobile tsc, security suite, `npm audit`), fix failures, write the final summary in `docs/PHASE5_PROGRESS.md`.

## Order
5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7.

## Owner actions
- Decide staff accounts and who gets which role.
- Set `OWNER_EMAIL` for low-stock emails.
- Banner images and offer text.
- Check broadcast wording so it is not spam (offers only to customers who opted in).
- After Phase 5: follow `docs/LAUNCH.md` for go-live.
