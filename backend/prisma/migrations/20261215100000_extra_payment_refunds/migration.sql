CREATE TABLE "extra_payment_refunds" (
    "id" TEXT NOT NULL,
    "payment_id" TEXT NOT NULL,
    "order_id" TEXT,
    "booking_id" TEXT,
    "amount" DECIMAL(10,2) NOT NULL,
    "refund_id" TEXT,
    "refunded_at" TIMESTAMP(3),
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "extra_payment_refunds_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "extra_payment_refunds_payment_id_key" ON "extra_payment_refunds"("payment_id");
CREATE INDEX "extra_payment_refunds_order_id_idx" ON "extra_payment_refunds"("order_id");
CREATE INDEX "extra_payment_refunds_booking_id_idx" ON "extra_payment_refunds"("booking_id");
