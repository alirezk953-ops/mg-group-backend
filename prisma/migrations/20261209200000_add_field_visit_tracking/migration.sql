-- Phase 2: merchant geofence, explicit visit lifecycle, and periodic trip tracking.
ALTER TABLE "merchants"
  ADD COLUMN IF NOT EXISTS "geofence_radius_m" INTEGER NOT NULL DEFAULT 100;

ALTER TABLE "visits"
  ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'COMPLETED',
  ADD COLUMN IF NOT EXISTS "check_in_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "check_in_lat" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "check_in_lng" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "check_in_accuracy_m" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "check_out_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "check_out_lat" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "check_out_lng" DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS "check_out_accuracy_m" DOUBLE PRECISION;

CREATE INDEX IF NOT EXISTS "visits_rep_id_status_idx"
  ON "visits"("rep_id", "status");

CREATE TABLE IF NOT EXISTS "trip_locations" (
  "id" SERIAL NOT NULL,
  "client_id" TEXT NOT NULL,
  "trip_id" INTEGER NOT NULL,
  "actor_id" INTEGER NOT NULL,
  "latitude" DOUBLE PRECISION NOT NULL,
  "longitude" DOUBLE PRECISION NOT NULL,
  "accuracy_m" DOUBLE PRECISION NOT NULL,
  "captured_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "trip_locations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "trip_locations_client_id_key"
  ON "trip_locations"("client_id");
CREATE INDEX IF NOT EXISTS "trip_locations_trip_id_captured_at_idx"
  ON "trip_locations"("trip_id", "captured_at");
CREATE INDEX IF NOT EXISTS "trip_locations_actor_id_created_at_idx"
  ON "trip_locations"("actor_id", "created_at");

ALTER TABLE "trip_locations"
  DROP CONSTRAINT IF EXISTS "trip_locations_trip_id_fkey";
ALTER TABLE "trip_locations"
  ADD CONSTRAINT "trip_locations_trip_id_fkey"
  FOREIGN KEY ("trip_id") REFERENCES "trips"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "trip_locations"
  DROP CONSTRAINT IF EXISTS "trip_locations_actor_id_fkey";
ALTER TABLE "trip_locations"
  ADD CONSTRAINT "trip_locations_actor_id_fkey"
  FOREIGN KEY ("actor_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
