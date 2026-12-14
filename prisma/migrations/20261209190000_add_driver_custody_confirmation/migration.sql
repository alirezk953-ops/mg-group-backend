-- Phase 1 completion: driver handover confirmation for an existing RepLoad.
ALTER TABLE "rep_loads"
  ADD COLUMN IF NOT EXISTS "confirmed_by_driver_id" INTEGER,
  ADD COLUMN IF NOT EXISTS "confirmed_by_driver_at" TIMESTAMPTZ(6);

ALTER TABLE "rep_loads"
  DROP CONSTRAINT IF EXISTS "rep_loads_confirmed_by_driver_id_fkey";
ALTER TABLE "rep_loads"
  ADD CONSTRAINT "rep_loads_confirmed_by_driver_id_fkey"
  FOREIGN KEY ("confirmed_by_driver_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "rep_loads_confirmed_by_driver_id_idx"
  ON "rep_loads"("confirmed_by_driver_id");
