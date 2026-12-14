import PDFDocument from "pdfkit";
import fs from "fs";
import path from "path";
import prisma from "./prisma";

export class CatalogService {
  /**
   * إرجاع كتالوج PDF الرسمي لشركة MG Group
   * يفضل دائماً الملف المصمم الجاهز (قائمة الأسعار والخصومات الكاملة.pdf)
   */
  static async generateCatalogPdf(): Promise<string> {
    const uploadsDir = path.resolve(process.env.UPLOADS_DIR || path.join(process.cwd(), "uploads"));
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    // 1. فحص وجود الكتالوج الأصلي المصمم الجاهز
    const customCatalogNames = [
      "قائمة الأسعار والخصومات الكاملة.pdf",
      "MG_Group_Catalog_Official.pdf",
      "catalog.pdf",
    ];

    for (const name of customCatalogNames) {
      const fullPath = path.join(uploadsDir, name);
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).size > 20_000) {
        return fullPath;
      }
    }

    const outputPath = path.join(uploadsDir, "MG_Group_Catalog.pdf");
    const products = await prisma.product.findMany({
      where: { stock: { gt: 0 }, isActive: true },
      orderBy: [{ category: "asc" }, { id: "asc" }],
    });

    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({
        size: "A4",
        margin: 40,
        info: {
          Title: "كتالوج منتجات MG Group للأجهزة الكهربائية",
          Author: "MG Group",
        },
      });

      const writeStream = fs.createWriteStream(outputPath);
      doc.pipe(writeStream);

      // تسجيل الخط العربي Arial إن وجد
      const regularFontPath = path.join(process.cwd(), "fonts", "arial.ttf");
      const boldFontPath = path.join(process.cwd(), "fonts", "arialbd.ttf");

      if (fs.existsSync(regularFontPath)) {
        doc.registerFont("ArabicRegular", regularFontPath);
        doc.registerFont("ArabicBold", fs.existsSync(boldFontPath) ? boldFontPath : regularFontPath);
        doc.font("ArabicRegular");
      }

      const fontRegular = fs.existsSync(regularFontPath) ? "ArabicRegular" : "Helvetica";
      const fontBold = fs.existsSync(boldFontPath) ? "ArabicBold" : "Helvetica-Bold";

      // 1. ترويسة الكتالوج (Header)
      doc.rect(40, 40, 515, 80).fill("#1e1b4b");

      doc
        .font(fontBold)
        .fontSize(22)
        .fillColor("#ffffff")
        .text("MG GROUP", 60, 55, { align: "left" })
        .fontSize(12)
        .fillColor("#a5b4fc")
        .text("الأجهزة الكهربائية وتجهيزات الكافيهات والمنازل", 60, 82, { align: "left" });

      doc
        .font(fontRegular)
        .fontSize(9)
        .fillColor("#e0e7ff")
        .text("المعرض: 13 جسر السويس - مصر الجديدة | هاتف وواتساب: 201221584153+", 60, 100, { align: "left" });

      doc.moveDown(3);

      // عنوان الكتالوج وتاريخ التحديث
      const currentDate = new Date().toLocaleDateString("ar-EG", {
        year: "numeric",
        month: "long",
        day: "numeric",
      });

      doc
        .font(fontBold)
        .fontSize(14)
        .fillColor("#1e293b")
        .text(`كتالوج الأجهزة والأسعار الرسمية المحدثة (${currentDate})`, 40, 135, { align: "center" })
        .font(fontRegular)
        .fontSize(9)
        .fillColor("#64748b")
        .text("جميع المنتجات أصلية وبضمان رسمي معتمد من 12 إلى 36 شهراً مع معاينة فورية", 40, 155, { align: "center" });

      doc.strokeColor("#cbd5e1").lineWidth(1).moveTo(40, 175).lineTo(555, 175).stroke();

      let currentY = 190;
      let currentCategory = "";

      // تكرار المنتجات في جدول أنيق
      products.forEach((prod) => {
        // فحص هل نحتاج صفحة جديدة؟
        if (currentY > 740) {
          doc.addPage();
          currentY = 50;
        }

        // عنوان التصنيف إذا تغير
        if (prod.category !== currentCategory) {
          currentCategory = prod.category;

          if (currentY > 700) {
            doc.addPage();
            currentY = 50;
          }

          doc.rect(40, currentY, 515, 24).fill("#f1f5f9");
          doc
            .font(fontBold)
            .fontSize(11)
            .fillColor("#312e81")
            .text(`📁 ${currentCategory}`, 50, currentY + 6);

          currentY += 32;
        }

        // خلفية بطاقة المنتج
        doc.rect(40, currentY, 515, 42).strokeColor("#e2e8f0").lineWidth(0.8).stroke();

        // اسم المنتج
        doc
          .font(fontBold)
          .fontSize(10)
          .fillColor("#0f172a")
          .text(prod.name, 50, currentY + 8, { width: 280, ellipsis: true });

        // تفاصيل الضمان والمخزون
        doc
          .font(fontRegular)
          .fontSize(8)
          .fillColor("#64748b")
          .text(`ضمان: ${prod.warrantyMonths} شهر | متوفر فوري بالمخزن والمعرض`, 50, currentY + 24);

        // السعر القطاعي
        doc
          .font(fontBold)
          .fontSize(12)
          .fillColor("#059669")
          .text(`${prod.price.toLocaleString()} ج.م`, 350, currentY + 12, { width: 100, align: "right" });

        // سعر الجملة للتجار
        if (prod.wholesalePrice) {
          doc
            .font(fontRegular)
            .fontSize(8)
            .fillColor("#2563eb")
            .text(`جملة: ${prod.wholesalePrice.toLocaleString()} ج.م`, 460, currentY + 14, { width: 85, align: "right" });
        }

        currentY += 48;
      });

      // تذييل الصفحة الأخير
      if (currentY > 720) {
        doc.addPage();
        currentY = 50;
      }

      currentY += 15;
      doc.rect(40, currentY, 515, 55).fill("#f8fafc");
      doc
        .font(fontBold)
        .fontSize(10)
        .fillColor("#4338ca")
        .text("🚚 كيفية الشراء والطلب السريع عبر واتساب:", 50, currentY + 10)
        .font(fontRegular)
        .fontSize(8.5)
        .fillColor("#334155")
        .text(
          "للطلب المباشر: أرسل اسم المنتج وعنوانك ورقم هاتفك في نفس الشات، وسيتم تأكيد طلبك وتجهيز الشحن فوراً!",
          50,
          currentY + 28,
          { width: 495 }
        );

      doc.end();

      writeStream.on("finish", () => {
        resolve(outputPath);
      });

      writeStream.on("error", (err) => {
        reject(err);
      });
    });
  }
}
