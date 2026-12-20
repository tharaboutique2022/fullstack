-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('visible', 'hidden');

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "rating_average" DECIMAL(2,1),
ADD COLUMN     "review_count" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN     "status" "ReviewStatus" NOT NULL DEFAULT 'visible';

-- CreateTable
CREATE TABLE "review_images" (
    "id" TEXT NOT NULL,
    "review_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "review_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_reports" (
    "id" TEXT NOT NULL,
    "review_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "review_images_review_id_sort_order_idx" ON "review_images"("review_id", "sort_order");

-- CreateIndex
CREATE UNIQUE INDEX "review_reports_review_id_user_id_key" ON "review_reports"("review_id", "user_id");

-- CreateIndex
CREATE INDEX "reviews_status_created_at_idx" ON "reviews"("status", "created_at");

-- AddForeignKey
ALTER TABLE "review_images" ADD CONSTRAINT "review_images_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_reports" ADD CONSTRAINT "review_reports_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_reports" ADD CONSTRAINT "review_reports_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: totals for existing reviews (all existing reviews are visible).
UPDATE "products" p SET
  "review_count" = s.cnt,
  "rating_average" = ROUND(s.avg::numeric, 1)
FROM (
  SELECT "product_id", COUNT(*)::int AS cnt, AVG("rating") AS avg
  FROM "reviews" WHERE "target_type" = 'product' AND "product_id" IS NOT NULL AND "status" = 'visible'
  GROUP BY "product_id"
) s WHERE p."id" = s."product_id";

UPDATE "service_providers" sp SET
  "review_count" = s.cnt,
  "rating" = ROUND(s.avg::numeric, 1)
FROM (
  SELECT "provider_id", COUNT(*)::int AS cnt, AVG("rating") AS avg
  FROM "reviews" WHERE "target_type" = 'service' AND "provider_id" IS NOT NULL AND "status" = 'visible'
  GROUP BY "provider_id"
) s WHERE sp."id" = s."provider_id";
