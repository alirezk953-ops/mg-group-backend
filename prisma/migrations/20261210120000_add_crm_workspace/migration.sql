-- Dedicated isolated CRM workspace. Existing system/field merchant tables are unchanged.
CREATE TABLE IF NOT EXISTS "crm_workspace" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "payload" JSONB NOT NULL,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "crm_workspace_pkey" PRIMARY KEY ("id")
);
