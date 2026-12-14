-- Remove the CRM custom-field builder (merchant dynamic fields) and its stored values.
DROP TABLE IF EXISTS "custom_field_definitions";
ALTER TABLE "merchants" DROP COLUMN IF EXISTS "custom_field_values";
