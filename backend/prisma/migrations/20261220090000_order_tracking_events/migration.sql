-- CreateEnum
CREATE TYPE "OrderEventType" AS ENUM ('created', 'paid', 'status_changed', 'tracking_added', 'cancelled', 'expired', 'refunded', 'note');

-- CreateEnum
CREATE TYPE "OrderEventActor" AS ENUM ('customer', 'admin', 'system');

-- AlterTable
ALTER TABLE "orders"
    ADD COLUMN "courier_name" TEXT,
    ADD COLUMN "tracking_url" TEXT,
    ADD COLUMN "shipped_at" TIMESTAMP(3),
    ADD COLUMN "delivered_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "order_events" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "order_id" TEXT NOT NULL,
    "type" "OrderEventType" NOT NULL,
    "from_status" "OrderStatus",
    "to_status" "OrderStatus",
    "note" TEXT,
    "actor" "OrderEventActor" NOT NULL,
    "actor_id" TEXT,
    "customer_visible" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "order_events_seq_key" ON "order_events"("seq");
CREATE INDEX "order_events_order_id_created_at_seq_idx" ON "order_events"("order_id", "created_at", "seq");

-- AddForeignKey
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: existing orders get a "created" event at their creation time.
INSERT INTO "order_events" ("id", "order_id", "type", "to_status", "actor", "created_at")
SELECT gen_random_uuid()::text, "id", 'created', 'pending', 'customer', "created_at"
FROM "orders"
ORDER BY "created_at", "id";

-- Backfill: the best known shipped / delivered times for orders that already got that far (the last update time).
UPDATE "orders" SET "shipped_at" = "updated_at" WHERE "status" IN ('shipped', 'delivered');
UPDATE "orders" SET "delivered_at" = "updated_at" WHERE "status" = 'delivered';
