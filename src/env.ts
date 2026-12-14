import dotenv from "dotenv";

dotenv.config();

const jwtSecret = process.env.JWT_SECRET || "";
if (!jwtSecret || jwtSecret.length < 32 || /^(erp_super_secret|your_|change_me|test)/i.test(jwtSecret)) {
  throw new Error("JWT_SECRET must be a strong secret of at least 32 characters");
}
if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is required");
}
if (!process.env.PORT) {
  process.env.PORT = "3000";
}

export function isMessagingBotsEnabled(): boolean {
  return !["false", "0", "off"].includes(
    String(process.env.ENABLE_MESSAGING_BOTS ?? "true").trim().toLowerCase()
  );
}
