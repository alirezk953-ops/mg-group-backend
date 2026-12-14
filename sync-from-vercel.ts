import prisma from "./src/prisma";

async function syncVercelProducts() {
  console.log("🔄 جاري الاتصال بمتجر MG Group على Vercel: https://workspace-five-wine-93.vercel.app/api/products...");
  
  const response = await fetch("https://workspace-five-wine-93.vercel.app/api/products");
  if (!response.ok) {
    throw new Error(`فشل الاتصال بالمتجر: ${response.status} ${response.statusText}`);
  }

  const data = (await response.json()) as { products: any[]; categories: string[] };
  console.log(`📦 تم استلام ${data.products.length} منتج من المتجر الإلكتروني. جاري الحفظ والتحديث في الـ ERP...`);

  let added = 0;
  let updated = 0;

  for (const item of data.products) {
    const retailPrice = Number(item.retail) || 0;
    const wholesalePrice = Number(item.wholesale) || Math.round(retailPrice * 0.9);
    const costPrice = Math.round(wholesalePrice * 0.85);
    const totalStock = Number(item.stock) || 20;
    const showroomStock = Math.floor(totalStock * 0.3);
    const warehouseStock = totalStock - showroomStock;
    
    let warrantyMonths = 12;
    if (item.warranty) {
      if (item.warranty.includes("سنتين") || item.warranty.includes("2")) warrantyMonths = 24;
      else if (item.warranty.includes("3") || item.warranty.includes("ثلاث")) warrantyMonths = 36;
    }

    const rawImage = item.image || item.imageUrl || item.img || item.photo || null;
    const validImage = typeof rawImage === "string" && rawImage.trim().length > 5 ? rawImage.trim() : null;

    const existing = await prisma.product.findFirst({
      where: { name: item.name },
    });

    if (existing) {
      await prisma.product.update({
        where: { id: existing.id },
        data: {
          category: item.category || existing.category,
          price: retailPrice,
          wholesalePrice,
          costPrice,
          stock: totalStock,
          showroomStock,
          warehouseStock,
          warrantyMonths,
          ...(validImage ? { imageUrl: validImage } : {}),
        },
      });
      updated++;
    } else {
      await prisma.product.create({
        data: {
          name: item.name,
          category: item.category || "أجهزة كهربائية",
          price: retailPrice,
          wholesalePrice,
          costPrice,
          stock: totalStock,
          showroomStock,
          warehouseStock,
          warrantyMonths,
          minStockThreshold: 3,
          ...(validImage ? { imageUrl: validImage } : {}),
        },
      });
      added++;
    }
  }

  console.log(`✅ تمت المزامنة بنجاح! تم إضافة: ${added} جديد، وتم تحديث: ${updated} منتج.`);
  const totalInDb = await prisma.product.count();
  console.log(`📊 إجمالي المنتجات في قاعدة بيانات الـ ERP الآن: ${totalInDb} منتج.`);
}

syncVercelProducts()
  .catch((err) => {
    console.error("❌ خطأ أثناء المزامنة:", err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
