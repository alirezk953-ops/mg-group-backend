-- Add admin review columns to cash_handovers and optional signature_url to visits.
ALTER TABLE "cash_handovers" ADD COLUMN IF NOT EXISTS "reviewed_by_id" INTEGER;
ALTER TABLE "cash_handovers" ADD COLUMN IF NOT EXISTS "reviewed_at" TIMESTAMPTZ(6);
ALTER TABLE "cash_handovers" ADD COLUMN IF NOT EXISTS "review_note" TEXT;

CREATE INDEX IF NOT EXISTS "cash_handovers_status_created_at_idx"
  ON "cash_handovers"("status", "created_at");

ALTER TABLE "cash_handovers" DROP CONSTRAINT IF EXISTS "cash_handovers_reviewed_by_id_fkey";
ALTER TABLE "cash_handovers" ADD CONSTRAINT "cash_handovers_reviewed_by_id_fkey"
  FOREIGN KEY ("reviewed_by_id") REFERENCES "Staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "visits" ADD COLUMN IF NOT EXISTS "signature_url" TEXT;
