# Phase 3 progress

Task list: `docs/PHASE3.md`. One task per session, one commit per task.

## Done
- 3.1 Image upload pipeline
  - Backend: `modules/media` (multer memory upload, magic-byte check, sharp resize + metadata strip), `services/storage` (Cloudinary + local-disk dev provider behind one interface), `services/mediaCleanup.service.ts` (daily orphan job), `POST /api/admin/media`, `POST /api/media`, per-route rate limits.
  - Schema: `media_assets`, `product_images` (migration `20261219100000_media_pipeline`, backfills one gallery row per existing product image).
  - Product gallery: `images` on product create/update, cover kept equal to the first image; provider gallery now saved on update.
  - Shared: `imageUrlFor` (thumb / card / detail), media and gallery types. Admin: `ImageUploader`/`GalleryUploader` in product, category, variant, swatch and service provider forms (manual URL kept). Mobile: swipeable gallery, sized card images.
  - New dependencies: `multer`, `sharp`, `cloudinary` (+ `@types/multer`).
  - Not done: package gallery upload in admin (no package editor exists yet; the `package` purpose and the cleanup reference list are ready). Review/return photo columns must be added to `MEDIA_REFERENCE_COLUMNS` in tasks 3.4 and 3.5.

## Owner actions (collected)
1. 3.1: create a Cloudinary account, set `STORAGE_PROVIDER=cloudinary` and `CLOUDINARY_*` on staging and production (see `docs/ENV.md`); development works without them (files go to `backend/uploads`, which is git-ignored).
2. 3.1: run `npx prisma migrate deploy` on staging/production (dev: `npx prisma migrate dev`).
