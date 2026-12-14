-- السماح بزيارة متابعة ثانية لنفس المعرض في اليوم نفسه.
DROP INDEX "visits_merchant_id_rep_id_visit_date_key";
CREATE INDEX "visits_merchant_id_rep_id_visit_date_idx" ON "visits"("merchant_id", "rep_id", "visit_date");
