-- AlterTable
ALTER TABLE "Expense" ALTER COLUMN "category" SET DEFAULT 'عام';

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "orderChannel" TEXT NOT NULL DEFAULT 'Dashboard';

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "imageUrl" TEXT,
ALTER COLUMN "category" SET DEFAULT 'أجهزة منزلية';
