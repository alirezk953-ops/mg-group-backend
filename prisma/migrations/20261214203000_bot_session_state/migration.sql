-- 05-P: durable bot session + dedupe state with TTL
CREATE TABLE IF NOT EXISTS "bot_session_state" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "payload" JSONB,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "bot_session_state_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "bot_session_state_kind_expires_at_idx" ON "bot_session_state" ("kind", "expires_at");
CREATE INDEX IF NOT EXISTS "bot_session_state_expires_at_idx" ON "bot_session_state" ("expires_at");
