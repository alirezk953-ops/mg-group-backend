-- P-01: prevent concurrent IN_PROGRESS visits for the same rep
CREATE UNIQUE INDEX IF NOT EXISTS "visits_one_in_progress_per_rep_idx"
ON "visits" ("rep_id")
WHERE "status" = 'IN_PROGRESS';
