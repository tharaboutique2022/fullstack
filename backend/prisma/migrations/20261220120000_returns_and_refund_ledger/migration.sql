-- CreateEnum
CREATE TYPE "RefundStatus" AS ENUM ('pending', 'issued', 'processed', 'failed');
CREATE TYPE "ReturnStatus" AS ENUM ('requested', 'approved', 'rejected', 'received', 'refunded', 'closed');
CREATE TYPE "ReturnReasonType" AS ENUM ('customer_remorse', 'defective', 'wrong_item');

-- AlterTable
ALTER TABLE "orders" ADD COLUMN "refunded_total" DECIMAL(10,2) NOT NULL DEFAULT 0;
ALTER TABLE "bookings" ADD COLUMN "refunded_total" DECIMAL(10,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "return_requests" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "status" "ReturnStatus" NOT NULL DEFAULT 'requested',
    "reason_type" "ReturnReasonType" NOT NULL,
    "reason" TEXT NOT NULL,
    "admin_note" TEXT,
    "restock" BOOLEAN NOT NULL DEFAULT false,
    "restocked_at" TIMESTAMP(3),
    "shipping_refund" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "refund_amount" DECIMAL(10,2),
    "approved_at" TIMESTAMP(3),
    "received_at" TIMESTAMP(3),
    "refunded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "return_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "return_request_items" (
    "id" TEXT NOT NULL,
    "return_request_id" TEXT NOT NULL,
    "order_item_id" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "refund_amount" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "return_request_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "return_request_photos" (
    "id" TEXT NOT NULL,
    "return_request_id" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "return_request_photos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "refunds" (
    "id" TEXT NOT NULL,
    "order_id" TEXT,
    "booking_id" TEXT,
    "return_request_id" TEXT,
    "amount" DECIMAL(10,2) NOT NULL,
    "status" "RefundStatus" NOT NULL DEFAULT 'pending',
    "razorpay_refund_id" TEXT,
    "error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "refunds_pkey" PRIMARY KEY ("id"),
    -- A refund belongs to exactly one order or booking.
    CONSTRAINT "refunds_one_target" CHECK (("order_id" IS NULL) <> ("booking_id" IS NULL)),
    CONSTRAINT "refunds_amount_positive" CHECK ("amount" > 0)
);

-- Money can never go negative or above what was paid.
ALTER TABLE "orders" ADD CONSTRAINT "orders_refunded_total_range" CHECK ("refunded_total" >= 0 AND "refunded_total" <= "total_amount");
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_refunded_total_range" CHECK ("refunded_total" >= 0 AND "refunded_total" <= "total_amount");

-- CreateIndex
CREATE INDEX "return_requests_order_id_idx" ON "return_requests"("order_id");
CREATE INDEX "return_requests_user_id_created_at_idx" ON "return_requests"("user_id", "created_at");
CREATE INDEX "return_requests_status_created_at_idx" ON "return_requests"("status", "created_at");
CREATE UNIQUE INDEX "return_request_items_return_request_id_order_item_id_key" ON "return_request_items"("return_request_id", "order_item_id");
CREATE INDEX "return_request_items_order_item_id_idx" ON "return_request_items"("order_item_id");
CREATE INDEX "return_request_photos_return_request_id_sort_order_idx" ON "return_request_photos"("return_request_id", "sort_order");
CREATE UNIQUE INDEX "refunds_razorpay_refund_id_key" ON "refunds"("razorpay_refund_id");
CREATE INDEX "refunds_order_id_status_idx" ON "refunds"("order_id", "status");
CREATE INDEX "refunds_booking_id_status_idx" ON "refunds"("booking_id", "status");
CREATE INDEX "refunds_return_request_id_status_idx" ON "refunds"("return_request_id", "status");

-- AddForeignKey
ALTER TABLE "return_requests" ADD CONSTRAINT "return_requests_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "return_requests" ADD CONSTRAINT "return_requests_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "return_request_items" ADD CONSTRAINT "return_request_items_return_request_id_fkey" FOREIGN KEY ("return_request_id") REFERENCES "return_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "return_request_items" ADD CONSTRAINT "return_request_items_order_item_id_fkey" FOREIGN KEY ("order_item_id") REFERENCES "order_items"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "return_request_photos" ADD CONSTRAINT "return_request_photos_return_request_id_fkey" FOREIGN KEY ("return_request_id") REFERENCES "return_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_return_request_id_fkey" FOREIGN KEY ("return_request_id") REFERENCES "return_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Backfill: every refund recorded before the ledger existed becomes one processed ledger row, and the running total is set.
INSERT INTO "refunds" ("id", "order_id", "amount", "status", "razorpay_refund_id", "created_at", "updated_at")
SELECT gen_random_uuid()::text, "id", COALESCE("refund_amount", "total_amount"), 'processed', "refund_id", COALESCE("refunded_at", "updated_at"), COALESCE("refunded_at", "updated_at")
FROM "orders" WHERE "payment_status" = 'refunded' AND "refund_id" IS NOT NULL AND COALESCE("refund_amount", "total_amount") > 0;
UPDATE "orders" SET "refunded_total" = LEAST(COALESCE("refund_amount", "total_amount"), "total_amount")
WHERE "payment_status" = 'refunded' AND "refund_id" IS NOT NULL;

INSERT INTO "refunds" ("id", "booking_id", "amount", "status", "razorpay_refund_id", "created_at", "updated_at")
SELECT gen_random_uuid()::text, "id", COALESCE("refund_amount", "total_amount"), 'processed', "refund_id", COALESCE("refunded_at", "updated_at"), COALESCE("refunded_at", "updated_at")
FROM "bookings" WHERE "payment_status" = 'refunded' AND "refund_id" IS NOT NULL AND COALESCE("refund_amount", "total_amount") > 0;
UPDATE "bookings" SET "refunded_total" = LEAST(COALESCE("refund_amount", "total_amount"), "total_amount")
WHERE "payment_status" = 'refunded' AND "refund_id" IS NOT NULL;
