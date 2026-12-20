-- AlterTable
ALTER TABLE "bookings" ADD COLUMN     "reschedule_count" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "service_providers" ADD COLUMN     "contact_email" TEXT,
ADD COLUMN     "contact_phone" TEXT;

-- CreateTable
CREATE TABLE "digest_runs" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "run_date" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "digest_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "digest_runs_kind_run_date_key" ON "digest_runs"("kind", "run_date");
