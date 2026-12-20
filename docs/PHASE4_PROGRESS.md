# Phase 4 progress
Branch: `phase-4-launch`. One line per finished task.

- Task 4.1 done: AppSetting + ContentPage tables (migration `app_settings_content_pages`, orders get platform_fee/shipping_fee backfilled 7/44), settings registry (support, fees, free-shipping threshold, app versions, invoice details, FAQ), draft policy pages at `/legal/:slug` and `/api/content/:slug`, `/api/settings/public`, admin "Content & Settings" page, mobile Policy/Help screens read from API, checkout uses quote fees. Tests: `tests/settings.test.ts`.
- Task 4.2 done: account deletion (`POST /api/users/me/delete` with password or SMS code, `GET /api/users/me/deletion-status`, `POST /api/users/me/deletion-code`), user.deletedAt migration, anonymization, public `/delete-account` page + email request form, mobile Account > Delete account, admin note. Tests: `tests/accountDeletion.test.ts`.
