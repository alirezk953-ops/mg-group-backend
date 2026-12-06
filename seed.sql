-- Staff accounts must be created via seed-staff.ts using bcrypt hashing (never plaintext PINs).
-- The values below are intentionally invalid placeholders and cannot be used to log in.
INSERT INTO "Staff" (username, name, role, pin, "createdAt", "updatedAt") VALUES ('admin', 'Admin User', 'ADMIN', '!INVALID_PLACEHOLDER_USE_BCRYPT_SEED_STAFF_TS!', NOW(), NOW());
INSERT INTO "Staff" (username, name, role, pin, "createdAt", "updatedAt") VALUES ('user1', 'Sales User', 'EMPLOYEE', '!INVALID_PLACEHOLDER_USE_BCRYPT_SEED_STAFF_TS!', NOW(), NOW());
SELECT * FROM "Staff";
