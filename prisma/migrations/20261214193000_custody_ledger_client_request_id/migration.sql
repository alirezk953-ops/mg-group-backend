-- C-08/04-P: idempotency key for custody ledger movements
ALTER TABLE "custody_ledger" ADD COLUMN IF NOT EXISTS "client_request_id" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "custody_ledger_client_request_id_key" ON "custody_ledger" ("client_request_id");
