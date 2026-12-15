# Phase 1 progress

Source of truth for tasks: `docs/phase-1-payments-orders-tasks.md`. Order of work: harness, 1.2, 1.6, 1.5, 1.9, 1.7, 1.3, 1.4, 1.8, 1.10, 1.12.

Rules: tests only run against `DATABASE_URL_TEST` (guarded in `backend/tests/setup.ts`); every schema change has a migration; after each task run `npm run build` + `npm test` in backend (and `npx tsc --noEmit` in admin/mobile if touched), then commit.

## Done
- Task 1.1 (committed earlier)

## In progress
- Harness + task 1.2 (refunds)

## Next
1.6, 1.5, 1.9, 1.7, 1.3, 1.4, 1.8, 1.10, 1.12

## Blockers
None.

## Manual follow-ups (collected for the final summary)
- `backend/.env.example` line 1 contains what looks like a real DB password; rotate it and replace with a placeholder.
- Before go-live: real stock counts, Razorpay auto-capture + webhook URL/secret, re-check refund/unpaid windows.
