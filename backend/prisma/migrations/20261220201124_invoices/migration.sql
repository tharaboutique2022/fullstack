-- CreateEnum
CREATE TYPE "InvoiceKind" AS ENUM ('invoice', 'credit_note');

-- CreateTable
CREATE TABLE "invoices" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "kind" "InvoiceKind" NOT NULL,
    "tax_invoice" BOOLEAN NOT NULL,
    "order_id" TEXT NOT NULL,
    "return_request_id" TEXT,
    "financial_year" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "amount" DECIMAL(10,2) NOT NULL,
    "seller" JSONB NOT NULL,
    "buyer" JSONB NOT NULL,
    "lines" JSONB NOT NULL,
    "totals" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_counters" (
    "kind" "InvoiceKind" NOT NULL,
    "financial_year" TEXT NOT NULL,
    "last_seq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "invoice_counters_pkey" PRIMARY KEY ("kind","financial_year")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE INDEX "invoices_order_id_idx" ON "invoices"("order_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_kind_financial_year_sequence_key" ON "invoices"("kind", "financial_year", "sequence");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- One invoice per order and one credit note per return request (concurrent or repeated issuing can never duplicate).
CREATE UNIQUE INDEX "invoices_one_invoice_per_order" ON "invoices"("order_id") WHERE "kind" = 'invoice';
CREATE UNIQUE INDEX "invoices_one_credit_note_per_return" ON "invoices"("return_request_id") WHERE "kind" = 'credit_note' AND "return_request_id" IS NOT NULL;
