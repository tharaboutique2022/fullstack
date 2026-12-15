-- CreateIndex
CREATE INDEX "products_is_active_created_at_idx" ON "products"("is_active", "created_at");

-- CreateIndex
CREATE INDEX "products_is_active_price_idx" ON "products"("is_active", "price");

-- CreateIndex
CREATE INDEX "orders_payment_txn_id_idx" ON "orders"("payment_txn_id");

-- CreateIndex
CREATE INDEX "orders_payment_ref_idx" ON "orders"("payment_ref");

-- CreateIndex
CREATE INDEX "orders_status_payment_status_created_at_idx" ON "orders"("status", "payment_status", "created_at");

-- CreateIndex
CREATE INDEX "bookings_payment_txn_id_idx" ON "bookings"("payment_txn_id");

-- CreateIndex
CREATE INDEX "bookings_payment_ref_idx" ON "bookings"("payment_ref");

