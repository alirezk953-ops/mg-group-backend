-- المرحلة 0: سلامة الجلسة وسلامة بيانات المندوب.
-- الأعمدة دي كانت موجودة في schema.prisma بس مش في أي migration، فأي قاعدة
-- بيانات جديدة كانت هتقع. IF NOT EXISTS عشان تتطبق بأمان على DB موجودة بالفعل.

ALTER TABLE "Staff"
    ADD COLUMN IF NOT EXISTS "maxCustodyLimit" DOUBLE PRECISION NOT NULL DEFAULT 50000,
    ADD COLUMN IF NOT EXISTS "allowedGpsRadiusMeters" INTEGER NOT NULL DEFAULT 300,
    ADD COLUMN IF NOT EXISTS "lastGpsLat" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "lastGpsLng" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "lastGpsAccuracy" DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS "lastGpsTimestamp" TIMESTAMP(3),
    ADD COLUMN IF NOT EXISTS "assignedGovernorates" TEXT,
    ADD COLUMN IF NOT EXISTS "assignedZones" TEXT,
    ADD COLUMN IF NOT EXISTS "isActive" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS "token_version" INTEGER NOT NULL DEFAULT 0;

-- منع مسح سجل الزيارات/الحضور عند حذف موظف (كان CASCADE في هجرة قديمة).
ALTER TABLE "visits" DROP CONSTRAINT IF EXISTS "visits_rep_id_fkey";
ALTER TABLE "visits" ADD CONSTRAINT "visits_rep_id_fkey"
    FOREIGN KEY ("rep_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "rep_attendance" DROP CONSTRAINT IF EXISTS "rep_attendance_rep_id_fkey";
ALTER TABLE "rep_attendance" ADD CONSTRAINT "rep_attendance_rep_id_fkey"
    FOREIGN KEY ("rep_id") REFERENCES "Staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- فهارص الاستعلامات اليومية + منع تكرار الزيارة لنفس المندوب بنفس clientId.
CREATE UNIQUE INDEX IF NOT EXISTS "visits_rep_id_client_id_key" ON "visits"("rep_id", "client_id");
CREATE INDEX IF NOT EXISTS "visits_rep_id_visit_date_idx" ON "visits"("rep_id", "visit_date");
CREATE INDEX IF NOT EXISTS "visits_rep_id_outcome_visit_date_idx" ON "visits"("rep_id", "outcome", "visit_date");
