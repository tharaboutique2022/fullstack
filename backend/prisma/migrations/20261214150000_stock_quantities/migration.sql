ALTER TABLE "products"
  ADD COLUMN "stock_quantity" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "low_stock_threshold" INTEGER NOT NULL DEFAULT 5;

ALTER TABLE "product_variants"
  ADD COLUMN "stock_quantity" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "low_stock_threshold" INTEGER NOT NULL DEFAULT 5;

-- Backfill with a PLACEHOLDER quantity of 10 for in-stock items (real counts must be entered in admin before launch).
UPDATE "products" SET "stock_quantity" = CASE WHEN "stock_status" = 'in_stock' THEN 10 ELSE 0 END;
UPDATE "product_variants" SET "stock_quantity" = CASE WHEN "stock_status" = 'in_stock' THEN 10 ELSE 0 END;
