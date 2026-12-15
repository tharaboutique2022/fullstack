ALTER TABLE "orders" ADD COLUMN "idempotency_key" TEXT;

-- NULL keys never collide, so only orders placed with an Idempotency-Key are constrained.
CREATE UNIQUE INDEX "orders_user_id_idempotency_key_key" ON "orders"("user_id", "idempotency_key");
