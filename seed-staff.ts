import bcrypt from "bcryptjs";
import prisma from "./src/prisma";

/**
 * Development seed.
 *
 * SECURITY:
 * - PINs are hashed with bcrypt before storage (never plaintext).
 * - Production seeding requires explicit SEED_*_PIN environment variables so
 *   that well-known demo credentials (1234/5678/0000) can never be created.
 */
function resolvePin(envName: string, devFallback: string): string {
  const provided = process.env[envName]?.trim();
  if (provided && provided.length >= 4) return provided;

  if (process.env.NODE_ENV === "production") {
    throw new Error(`${envName} must be set to a strong PIN before seeding production.`);
  }
  return devFallback;
}

async function main() {
  const staff = [
    {
      username: "admin",
      name: "المدير العام (Admin)",
      role: "ADMIN",
      pin: resolvePin("SEED_ADMIN_PIN", "1234"),
    },
    {
      username: "employee",
      name: "سالي محمد (موظفة مبيعات)",
      role: "EMPLOYEE",
      pin: resolvePin("SEED_EMPLOYEE_PIN", "5678"),
    },
    {
      username: "delivery",
      name: "طارق فؤاد (مندوب توصيل)",
      role: "DELIVERY",
      staffType: "DRIVER",
      pin: resolvePin("SEED_DELIVERY_PIN", "0000"),
    },
  ];

  for (const member of staff) {
    await prisma.staff.upsert({
      where: { username: member.username },
      update: {},
      create: {
        username: member.username,
        name: member.name,
        role: member.role,
        staffType: (member as any).staffType || "REP",
        pin: await bcrypt.hash(member.pin, 12),
      },
    });
  }

  console.log("✅ تم إنشاء حسابات الموظفين والمدير (بكلمات مرور مشفرة bcrypt).");
}

main().catch(console.error).finally(() => prisma.$disconnect());
