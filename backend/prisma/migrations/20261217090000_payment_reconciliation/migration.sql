-- CreateTable
CREATE TABLE "payment_issues" (
    "id" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "entity_type" TEXT,
    "entity_id" TEXT,
    "razorpay_payment_id" TEXT,
    "amount" DECIMAL(10,2),
    "detail" TEXT NOT NULL,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "payment_issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reconciliation_runs" (
    "id" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "window_from" TIMESTAMP(3) NOT NULL,
    "window_to" TIMESTAMP(3) NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "payments_checked" INTEGER NOT NULL DEFAULT 0,
    "refunds_checked" INTEGER NOT NULL DEFAULT 0,
    "open_issues" INTEGER NOT NULL DEFAULT 0,
    "new_issues" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "email_sent" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "reconciliation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_issues_dedupe_key_key" ON "payment_issues"("dedupe_key");

-- CreateIndex
CREATE INDEX "payment_issues_resolved_at_last_seen_at_idx" ON "payment_issues"("resolved_at", "last_seen_at");

-- CreateIndex
CREATE INDEX "reconciliation_runs_started_at_idx" ON "reconciliation_runs"("started_at");

