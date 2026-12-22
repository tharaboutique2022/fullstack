ALTER TYPE "MediaPurpose" ADD VALUE 'banner';

CREATE TABLE "banners" (
  "id" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "image_url" TEXT NOT NULL,
  "link_type" TEXT NOT NULL DEFAULT 'none',
  "link_value" TEXT,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "starts_at" TIMESTAMP(3),
  "ends_at" TIMESTAMP(3),
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "banners_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "banners_is_active_sort_order_idx" ON "banners"("is_active", "sort_order");
