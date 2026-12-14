require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');

const prisma = new PrismaClient();

async function main() {
  const username = process.env.ADMIN_USERNAME || 'admin';
  const password = process.env.ADMIN_PASSWORD;

  if (!password || password.length < 8) {
    throw new Error('ADMIN_PASSWORD must be provided and contain at least 8 characters');
  }

  const pin = await bcrypt.hash(password, 12);
  await prisma.staff.upsert({
    where: { username },
    update: { pin, role: 'ADMIN' },
    create: {
      username,
      name: process.env.ADMIN_NAME || 'Administrator',
      role: 'ADMIN',
      pin,
    },
  });

  console.log(`Admin staff account is ready: ${username}`);
}

main()
  .catch((error) => {
    console.error('Failed to seed admin account:', error instanceof Error ? error.message : 'Unknown error');
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
