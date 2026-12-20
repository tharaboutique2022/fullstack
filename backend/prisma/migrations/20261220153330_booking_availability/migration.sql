-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "starts_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "service_providers" ADD COLUMN     "lead_time_minutes" INTEGER NOT NULL DEFAULT 120,
ADD COLUMN     "max_advance_days" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "slot_capacity" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "weekly_off_days" INTEGER[] DEFAULT ARRAY[]::INTEGER[];

-- CreateTable
CREATE TABLE "blocked_dates" (
    "id" TEXT NOT NULL,
    "provider_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "blocked_dates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "blocked_dates_provider_id_date_key" ON "blocked_dates"("provider_id", "date");

-- CreateIndex
CREATE INDEX "bookings_starts_at_idx" ON "bookings"("starts_at");

-- AddForeignKey
ALTER TABLE "blocked_dates" ADD CONSTRAINT "blocked_dates_provider_id_fkey" FOREIGN KEY ("provider_id") REFERENCES "service_providers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill starts_at (Asia/Kolkata) from booking_date + booking_time ("10:00 AM" or "13:30").
UPDATE "bookings" SET "starts_at" = (
  ("booking_date"::timestamp
    + make_interval(mins => (
        CASE
          WHEN upper("booking_time") ~ '^\s*\d{1,2}:\d{2}\s*(AM|PM)\s*$' THEN
            (((substring("booking_time" from '^\s*(\d{1,2}):')::int) % 12)
              + CASE WHEN upper("booking_time") ~ 'PM' THEN 12 ELSE 0 END) * 60
            + substring("booking_time" from ':(\d{2})')::int
          WHEN "booking_time" ~ '^\s*\d{1,2}:\d{2}\s*$' THEN
            substring("booking_time" from '^\s*(\d{1,2}):')::int * 60 + substring("booking_time" from ':(\d{2})')::int
          ELSE 0
        END)::int)
  ) AT TIME ZONE 'Asia/Kolkata'
) WHERE "starts_at" IS NULL;
