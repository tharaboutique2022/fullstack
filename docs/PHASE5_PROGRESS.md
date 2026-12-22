# Phase 5 progress

- 5.1 Staff roles and audit log: done (migration 20261221100000; staffRoles + security tests: 615/616, the one miss was a 60s DB hook timeout).
- 5.2 Analytics dashboard: done (GET /api/admin/analytics; tests/analytics 3/3). Revenue = orders paid in range minus their refunds.
- 5.3 Inventory and low-stock email: done (migration 20261221110000; tests/inventory + stock 12/12).
- 5.4 Banners: done (migration 20261221120000; GET /api/banners, admin page, mobile carousel; banners+media tests 31/31).
- 5.5 Broadcast: done (migration 20261221130000; broadcasts tests 5/5; 3/day limit, offers opt-in only, test-send to admin).
- 5.6 CSV export: done (GET /api/admin/exports/{orders,bookings,products,customers,inventory}, owner only, streamed, formula-escaped, audited; exports tests 5/5).
