-- Typo-tolerant product search (task 3.10). Falls back is not needed: pg_trgm is available on Postgres hosts.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX "products_name_trgm_idx" ON "products" USING GIN (lower("name") gin_trgm_ops);
CREATE INDEX "products_brand_trgm_idx" ON "products" USING GIN (lower("brand") gin_trgm_ops);
CREATE INDEX "product_categories_name_trgm_idx" ON "product_categories" USING GIN (lower("name") gin_trgm_ops);
