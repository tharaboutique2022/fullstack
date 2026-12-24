# Phase 5 progress

- 5.1 Staff roles and audit log: done (migration 20261221100000; staffRoles + security tests: 615/616, the one miss was a 60s DB hook timeout).
- 5.2 Analytics dashboard: done (GET /api/admin/analytics; tests/analytics 3/3). Revenue = orders paid in range minus their refunds.
- 5.3 Inventory and low-stock email: done (migration 20261221110000; tests/inventory + stock 12/12).
- 5.4 Banners: done (migration 20261221120000; GET /api/banners, admin page, mobile carousel; banners+media tests 31/31).
- 5.5 Broadcast: done (migration 20261221130000; broadcasts tests 5/5; 3/day limit, offers opt-in only, test-send to admin).
- 5.6 CSV export: done (GET /api/admin/exports/{orders,bookings,products,customers,inventory}, owner only, streamed, formula-escaped, audited; exports tests 5/5).
- 5.7 docs updated, orders/bookings search added.
- 5.7 Polish and final check: done. Full backend run 1190/1192 then fixed authRefresh (12/12) and security rerun 690/690; admin+mobile tsc clean; npm audit: 1 moderate semver in backend/admin, rest is mobile/Expo tooling (not auto-fixed). Not done: mobile-width pass. (Pagination+search on coupons, reviews, returns, products, services and categories pages was added afterwards; see the follow-up note below.) Exports are owner-only.

## Phase 5 final summary (2026-12-22)

Delivered: staff roles + audit log (5.1), analytics dashboard (5.2), inventory/stock history/low-stock email (5.3), banners + mobile carousel (5.4), broadcast notifications (5.5), owner-only CSV export (5.6), polish, docs and search (5.7).

Final verification (single full run):
- Shared build, backend build: pass.
- Backend tests: 1192/1192 pass (46 files, includes the security suite; test DB only).
- Admin and mobile `tsc --noEmit`: clean.
- npm audit: 24 (1 critical, 17 high, 6 moderate). 23 are in hoisted root node_modules from mobile/Expo/React Native tooling (incl. critical `shell-quote`, high `ws` 7.x); 1 is `semver` (moderate) in backend. None in admin or shared. Not auto-fixed (`audit fix --force` would break Expo); whether they are dev/build-time only was not confirmed.

Known gaps: pagination + search on coupons, reviews, returns, products, services, categories pages; mobile-width pass.

## Follow-up: admin list pagination and search (2026-12-24)
- Coupons list is now paged with search (response is `{ items, pagination }`); returns and reviews gained `search`; products and services pages use their existing server search and paging; product categories page filters the tree by name (kept parents and children).
- Tests added in coupon, reviews and returns suites (affected files 37/37). Admin and backend tsc clean.
