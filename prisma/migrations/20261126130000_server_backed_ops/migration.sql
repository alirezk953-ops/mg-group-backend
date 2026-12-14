-- أوردرات الميدان/توريد الكاش/حقول المعارض: كلها الآن في السيرفر.
-- idempotent عشان تتطبق على DB موجودة أو جديدة بدون تعارض.

CREATE TABLE IF NOT EXISTS "rep_orders" (
    "id" SERIAL NOT NULL,
    "client_id" TEXT NOT NULL,
    "rep_id" INTEGER NOT NULL,
    "merchant_id" INTEGER NOT NULL,
    "visit_id" INTEGER NOT NULL,
    "order_date" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "items_text" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "accuracy_m" DOUBLE PRECISION,
    "gps_verified" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "rep_orders_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "rep_orders_client_id_key" ON "rep_orders"("client_id");
CREATE UNIQUE INDEX IF NOT EXISTS "rep_orders_rep_id_client_id_key" ON "rep_orders"("rep_id", "client_id");
CREATE INDEX IF NOT EXISTS "rep_orders_rep_id_order_date_idx" ON "rep_orders"("rep_id", "order_date");

ALTER TABLE "rep_orders" DROP CONSTRAINT IF EXISTS "rep_orders_rep_id_fkey";
ALTER TABLE "rep_orders" ADD CONSTRAINT "rep_orders_rep_id_fkey"
    FOREIGN KEY ("rep_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rep_orders" DROP CONSTRAINT IF EXISTS "rep_orders_merchant_id_fkey";
ALTER TABLE "rep_orders" ADD CONSTRAINT "rep_orders_merchant_id_fkey"
    FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rep_orders" DROP CONSTRAINT IF EXISTS "rep_orders_visit_id_fkey";
ALTER TABLE "rep_orders" ADD CONSTRAINT "rep_orders_visit_id_fkey"
    FOREIGN KEY ("visit_id") REFERENCES "visits"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "cash_handovers" (
    "id" SERIAL NOT NULL,
    "rep_id" INTEGER NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "cash_handovers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "cash_handovers_rep_id_created_at_idx" ON "cash_handovers"("rep_id", "created_at");

ALTER TABLE "cash_handovers" DROP CONSTRAINT IF EXISTS "cash_handovers_rep_id_fkey";
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_rep_id_fkey"
    FOREIGN KEY ("rep_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "custom_field_definitions" (
    "id" SERIAL NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "options" JSONB,
    "show_to_rep" BOOLEAN NOT NULL DEFAULT true,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "placeholder" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "custom_field_definitions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "custom_field_definitions_key_key" ON "custom_field_definitions"("key");
