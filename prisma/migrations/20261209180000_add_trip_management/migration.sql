-- MG Group ERP - Phase 1: Trip Management and Vehicle Loading
-- Additive migration; existing custody and field-sales data is preserved.

ALTER TABLE "rep_loads"
  ADD COLUMN IF NOT EXISTS "trip_id" INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS "rep_loads_trip_id_key"
  ON "rep_loads"("trip_id");

ALTER TABLE "rep_loads"
  DROP CONSTRAINT IF EXISTS "rep_loads_trip_id_fkey";

CREATE TABLE IF NOT EXISTS "vehicles" (
  "id" SERIAL NOT NULL,
  "code" TEXT NOT NULL,
  "plate_number" TEXT,
  "label" TEXT,
  "status" TEXT NOT NULL DEFAULT 'ACTIVE',
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "vehicles_code_key" ON "vehicles"("code");
CREATE UNIQUE INDEX IF NOT EXISTS "vehicles_plate_number_key" ON "vehicles"("plate_number");
CREATE INDEX IF NOT EXISTS "vehicles_status_idx" ON "vehicles"("status");

CREATE TABLE IF NOT EXISTS "trips" (
  "id" SERIAL NOT NULL,
  "trip_code" TEXT NOT NULL,
  "client_id" TEXT,
  "trip_date" TEXT NOT NULL,
  "vehicle_id" INTEGER NOT NULL,
  "driver_id" INTEGER NOT NULL,
  "rep_id" INTEGER NOT NULL,
  "supervisor_id" INTEGER,
  "created_by_id" INTEGER NOT NULL,
  "zone" TEXT,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "started_at" TIMESTAMPTZ(6),
  "paused_at" TIMESTAMPTZ(6),
  "completed_at" TIMESTAMPTZ(6),
  "closed_at" TIMESTAMPTZ(6),
  "last_gps_lat" DOUBLE PRECISION,
  "last_gps_lng" DOUBLE PRECISION,
  "last_gps_accuracy_m" DOUBLE PRECISION,
  "last_gps_at" TIMESTAMPTZ(6),
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "trips_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "trips_trip_code_key" ON "trips"("trip_code");
CREATE UNIQUE INDEX IF NOT EXISTS "trips_client_id_key" ON "trips"("client_id");
CREATE INDEX IF NOT EXISTS "trips_trip_date_status_idx" ON "trips"("trip_date", "status");
CREATE INDEX IF NOT EXISTS "trips_driver_id_trip_date_status_idx" ON "trips"("driver_id", "trip_date", "status");
CREATE INDEX IF NOT EXISTS "trips_rep_id_trip_date_status_idx" ON "trips"("rep_id", "trip_date", "status");

CREATE TABLE IF NOT EXISTS "trip_loading_sheets" (
  "id" SERIAL NOT NULL,
  "trip_id" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "prepared_by_id" INTEGER,
  "prepared_at" TIMESTAMPTZ(6),
  "checked_by_id" INTEGER,
  "checked_at" TIMESTAMPTZ(6),
  "approved_by_id" INTEGER,
  "approved_at" TIMESTAMPTZ(6),
  "notes" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "trip_loading_sheets_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "trip_loading_sheets_trip_id_key" ON "trip_loading_sheets"("trip_id");
CREATE INDEX IF NOT EXISTS "trip_loading_sheets_status_created_at_idx" ON "trip_loading_sheets"("status", "created_at");

CREATE TABLE IF NOT EXISTS "trip_loading_items" (
  "id" SERIAL NOT NULL,
  "loading_sheet_id" INTEGER NOT NULL,
  "product_id" INTEGER NOT NULL,
  "requested_qty" INTEGER NOT NULL,
  "counted_qty" INTEGER,
  "note" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "trip_loading_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "trip_loading_items_loading_sheet_id_product_id_key"
  ON "trip_loading_items"("loading_sheet_id", "product_id");
CREATE INDEX IF NOT EXISTS "trip_loading_items_product_id_idx" ON "trip_loading_items"("product_id");

ALTER TABLE "rep_loads"
  ADD CONSTRAINT "rep_loads_trip_id_fkey"
  FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "trips"
  ADD CONSTRAINT "trips_vehicle_id_fkey"
  FOREIGN KEY ("vehicle_id") REFERENCES "vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trips"
  ADD CONSTRAINT "trips_driver_id_fkey"
  FOREIGN KEY ("driver_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trips"
  ADD CONSTRAINT "trips_rep_id_fkey"
  FOREIGN KEY ("rep_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trips"
  ADD CONSTRAINT "trips_supervisor_id_fkey"
  FOREIGN KEY ("supervisor_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trips"
  ADD CONSTRAINT "trips_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "trip_loading_sheets"
  ADD CONSTRAINT "trip_loading_sheets_trip_id_fkey"
  FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "trip_loading_sheets"
  ADD CONSTRAINT "trip_loading_sheets_prepared_by_id_fkey"
  FOREIGN KEY ("prepared_by_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trip_loading_sheets"
  ADD CONSTRAINT "trip_loading_sheets_checked_by_id_fkey"
  FOREIGN KEY ("checked_by_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "trip_loading_sheets"
  ADD CONSTRAINT "trip_loading_sheets_approved_by_id_fkey"
  FOREIGN KEY ("approved_by_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "trip_loading_items"
  ADD CONSTRAINT "trip_loading_items_loading_sheet_id_fkey"
  FOREIGN KEY ("loading_sheet_id") REFERENCES "trip_loading_sheets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "trip_loading_items"
  ADD CONSTRAINT "trip_loading_items_product_id_fkey"
  FOREIGN KEY ("product_id") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
