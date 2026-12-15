ALTER TABLE "orders"
  ADD COLUMN "refund_id" TEXT,
  ADD COLUMN "refunded_at" TIMESTAMP(3),
  ADD COLUMN "refund_error" TEXT,
  ADD COLUMN "refund_amount" DECIMAL(10,2);

ALTER TABLE "bookings"
  ADD COLUMN "refund_id" TEXT,
  ADD COLUMN "refunded_at" TIMESTAMP(3),
  ADD COLUMN "refund_error" TEXT,
  ADD COLUMN "refund_amount" DECIMAL(10,2);
