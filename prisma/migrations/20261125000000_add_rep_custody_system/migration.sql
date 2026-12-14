-- Additive Zero-Breakage Migration: Rep Custody, Unit Tracking, Ledger & Immutable Audit Log

-- 1. Safe alteration on existing Product table
ALTER TABLE "Product" ADD COLUMN IF NOT EXISTS "requires_serial" BOOLEAN NOT NULL DEFAULT false;

-- 2. rep_loads: Rep daily/periodic custody loads
CREATE TABLE IF NOT EXISTS "rep_loads" (
    "id" SERIAL NOT NULL,
    "rep_id" INTEGER NOT NULL,
    "load_date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'open',
    "total_value" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "max_value_limit" DOUBLE PRECISION,
    "issued_by" INTEGER NOT NULL,
    "confirmed_by_rep_at" TIMESTAMP(3),
    "settled_by_warehouse_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rep_loads_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "rep_loads_status_check" CHECK ("status" IN ('pending_approval', 'open', 'confirmed', 'settled'))
);

CREATE INDEX IF NOT EXISTS "rep_loads_rep_id_status_idx" ON "rep_loads"("rep_id", "status");

-- 3. product_units: Individual serial unit tracking
CREATE TABLE IF NOT EXISTS "product_units" (
    "id" SERIAL NOT NULL,
    "product_id" INTEGER NOT NULL,
    "serial_number" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'in_stock',
    "current_rep_id" INTEGER,
    "current_load_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_units_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "product_units_serial_number_key" UNIQUE ("serial_number"),
    CONSTRAINT "product_units_status_check" CHECK ("status" IN ('in_stock', 'pending_custody', 'with_rep', 'sold', 'returned', 'damaged'))
);

CREATE INDEX IF NOT EXISTS "product_units_product_id_status_idx" ON "product_units"("product_id", "status");
CREATE INDEX IF NOT EXISTS "product_units_current_rep_id_current_load_id_idx" ON "product_units"("current_rep_id", "current_load_id");

-- 4. custody_ledger: Append-only immutable movement ledger
CREATE TABLE IF NOT EXISTS "custody_ledger" (
    "id" SERIAL NOT NULL,
    "load_id" INTEGER NOT NULL,
    "rep_id" INTEGER NOT NULL,
    "product_id" INTEGER NOT NULL,
    "unit_id" INTEGER,
    "movement_type" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "price_at_issue" DOUBLE PRECISION,
    "executed_price" DOUBLE PRECISION,
    "price_variance" DOUBLE PRECISION,
    "gps_lat" DOUBLE PRECISION,
    "gps_lng" DOUBLE PRECISION,
    "gps_accuracy" DOUBLE PRECISION,
    "flags" JSONB,
    "server_created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_by" INTEGER NOT NULL,

    CONSTRAINT "custody_ledger_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "custody_ledger_movement_type_check" CHECK ("movement_type" IN ('issue', 'sale', 'return', 'transfer', 'damaged', 'adjustment_reversal'))
);

CREATE INDEX IF NOT EXISTS "custody_ledger_load_id_product_id_idx" ON "custody_ledger"("load_id", "product_id");
CREATE INDEX IF NOT EXISTS "custody_ledger_rep_id_movement_type_idx" ON "custody_ledger"("rep_id", "movement_type");

-- 5. audit_log: Immutable audit log for sensitive custody actions
CREATE TABLE IF NOT EXISTS "audit_log" (
    "id" SERIAL NOT NULL,
    "actor_id" INTEGER NOT NULL,
    "actor_role" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" INTEGER NOT NULL,
    "before_data" JSONB,
    "after_data" JSONB,
    "server_created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "audit_log_entity_type_entity_id_idx" ON "audit_log"("entity_type", "entity_id");
CREATE INDEX IF NOT EXISTS "audit_log_actor_id_idx" ON "audit_log"("actor_id");

-- 6. Foreign Keys
ALTER TABLE "rep_loads" ADD CONSTRAINT "rep_loads_rep_id_fkey" FOREIGN KEY ("rep_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "rep_loads" ADD CONSTRAINT "rep_loads_issued_by_fkey" FOREIGN KEY ("issued_by") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "product_units" ADD CONSTRAINT "product_units_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "product_units" ADD CONSTRAINT "product_units_current_rep_id_fkey" FOREIGN KEY ("current_rep_id") REFERENCES "Staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "product_units" ADD CONSTRAINT "product_units_current_load_id_fkey" FOREIGN KEY ("current_load_id") REFERENCES "rep_loads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "custody_ledger" ADD CONSTRAINT "custody_ledger_load_id_fkey" FOREIGN KEY ("load_id") REFERENCES "rep_loads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "custody_ledger" ADD CONSTRAINT "custody_ledger_rep_id_fkey" FOREIGN KEY ("rep_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "custody_ledger" ADD CONSTRAINT "custody_ledger_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "custody_ledger" ADD CONSTRAINT "custody_ledger_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "product_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "custody_ledger" ADD CONSTRAINT "custody_ledger_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 7. Database-level Immutability Triggers (Prevent UPDATE/DELETE on custody_ledger and audit_log)
CREATE OR REPLACE FUNCTION prevent_immutable_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Table % is append-only and immutable (% is not allowed)', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_custody_ledger_immutable ON "custody_ledger";
CREATE TRIGGER trg_custody_ledger_immutable
BEFORE UPDATE OR DELETE ON "custody_ledger"
FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();

DROP TRIGGER IF EXISTS trg_audit_log_immutable ON "audit_log";
CREATE TRIGGER trg_audit_log_immutable
BEFORE UPDATE OR DELETE ON "audit_log"
FOR EACH ROW EXECUTE FUNCTION prevent_immutable_mutation();
