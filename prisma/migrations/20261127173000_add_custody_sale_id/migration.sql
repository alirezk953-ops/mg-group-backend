-- ربط كل أصناف فاتورة بيع واحدة بمعرّف مشترك
ALTER TABLE "custody_ledger" ADD COLUMN IF NOT EXISTS "sale_id" TEXT;
CREATE INDEX IF NOT EXISTS "custody_ledger_sale_id_idx" ON "custody_ledger"("sale_id");
