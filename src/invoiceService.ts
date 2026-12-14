import PDFDocument from "pdfkit";
import { Response } from "express";
import prisma from "./prisma";
import {
  PDF_COLORS,
  drawDivider,
  drawRunsRightAligned,
  drawTextBlock,
  drawTextLine,
  measureText,
  money,
  setupArabicFonts,
  wrapVisualLines,
} from "./pdf/arabicPdf";

interface InvoiceItem {
  name: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

interface InvoiceModel {
  reference: string;
  issuedAt: Date;
  statusLabel: string;
  statusColor: string;
  statusSoft: string;
  partyTitle: string;
  partyName: string;
  partyLines: string[];
  items: InvoiceItem[];
  total: number;
}

export interface SaleProofLike {
  saleId: string;
  repName: string;
  serverCreatedAt: Date | string;
  total: number;
  items: Array<{
    productName: string;
    quantity: number;
    executedPrice: number | null;
  }>;
}

const LEFT = 40;
const PAGE_BOTTOM_GUARD = 96;

function pageRight(doc: PDFKit.PDFDocument): number {
  return doc.page.width - LEFT;
}

/** Company branding header + invoice reference. Returns the Y after the divider. */
function drawBrandHeader(doc: PDFKit.PDFDocument, model: InvoiceModel): number {
  const right = pageRight(doc);

  // Logo badge
  const logoSize = 44;
  const logoX = right - logoSize;
  const logoY = 36;
  doc.roundedRect(logoX, logoY, logoSize, logoSize, 12).fill(PDF_COLORS.brand);
  doc
    .font("Helvetica-Bold")
    .fontSize(15)
    .fillColor("#ffffff")
    .text("MG", logoX, logoY + 15, { width: logoSize, align: "center", lineBreak: false });

  // Company name + tagline (right aligned, next to the logo)
  const nameWidth = 240;
  const nameX = logoX - 14 - nameWidth;
  drawTextLine(doc, "شركة المصطفى", nameX, 34, {
    font: "ArabicBold",
    size: 18,
    color: PDF_COLORS.brandDark,
    width: nameWidth,
    align: "right",
  });
  doc
    .font("Helvetica-Bold")
    .fontSize(8.5)
    .fillColor(PDF_COLORS.brand)
    .text("MG GROUP", nameX, 59, { width: nameWidth, align: "right", characterSpacing: 1, lineBreak: false });
  drawTextLine(doc, "تجهيزات منزلية وتجارية بمعايير الشركات الكبرى", nameX, 71, {
    size: 8.5,
    color: PDF_COLORS.muted,
    width: nameWidth,
    align: "right",
  });

  // Invoice reference badge
  const refText = `INV-${model.reference}`;
  doc.font("Helvetica-Bold").fontSize(10);
  const refWidth = Math.max(128, doc.widthOfString(refText) + 26);
  doc.roundedRect(LEFT, 40, refWidth, 24, 8).fill(PDF_COLORS.brandSoft);
  doc
    .fillColor("#4338ca")
    .font("Helvetica-Bold")
    .fontSize(10)
    .text(refText, LEFT, 47, { width: refWidth, align: "center", lineBreak: false });
  doc
    .font("Helvetica")
    .fontSize(8.5)
    .fillColor(PDF_COLORS.muted)
    .text(model.issuedAt.toLocaleString("en-GB"), LEFT, 71, { width: 200, align: "left", lineBreak: false });

  // Company contact line (logo/name/phone as required)
  drawRunsRightAligned(
    doc,
    [
      { text: "الهاتف:", size: 8.5, color: PDF_COLORS.faint },
      { text: "+20 12 21584153", font: "Helvetica", size: 8.5, color: PDF_COLORS.faint, gapBefore: 4 },
      { text: "|", font: "Helvetica", size: 8.5, color: PDF_COLORS.faint, gapBefore: 9 },
      { text: "13", font: "Helvetica", size: 8.5, color: PDF_COLORS.faint, gapBefore: 9 },
      { text: "جسر السويس، مصر الجديدة", size: 8.5, color: PDF_COLORS.faint, gapBefore: 4 },
      { text: "|", font: "Helvetica", size: 8.5, color: PDF_COLORS.faint, gapBefore: 9 },
      { text: "elmostafagroup.com", font: "Helvetica", size: 8.5, color: PDF_COLORS.faint, gapBefore: 9 },
    ],
    right,
    94
  );

  drawDivider(doc, 114);
  return 128;
}

/** Customer / invoice meta cards. Returns the Y where the items table starts. */
function drawInfoCards(doc: PDFKit.PDFDocument, model: InvoiceModel): number {
  const right = pageRight(doc);
  const top = 128;
  const height = 96;
  const pad = 12;
  const rightCardWidth = 262;
  const rightCardX = right - rightCardWidth;
  const leftCardX = LEFT;
  const leftCardWidth = rightCardX - 12 - leftCardX;

  // Customer card
  doc
    .roundedRect(rightCardX, top, rightCardWidth, height, 10)
    .fill(PDF_COLORS.panel)
    .strokeColor(PDF_COLORS.border)
    .lineWidth(0.8)
    .stroke();

  drawTextLine(doc, model.partyTitle, rightCardX + pad, top + 10, {
    font: "ArabicBold",
    size: 8,
    color: PDF_COLORS.muted,
    width: rightCardWidth - pad * 2,
    align: "right",
  });
  drawTextLine(doc, model.partyName, rightCardX + pad, top + 24, {
    font: "ArabicBold",
    size: 12.5,
    color: PDF_COLORS.ink,
    width: rightCardWidth - pad * 2,
    align: "right",
  });
  let partyY = top + 45;
  for (const line of model.partyLines) {
    partyY =
      drawTextBlock(doc, line, rightCardX + pad, partyY, rightCardWidth - pad * 2, {
        size: 8.5,
        color: PDF_COLORS.body,
        lineGap: 1,
        maxLines: 2,
      }) + 4;
  }

  // Invoice meta card
  doc
    .roundedRect(leftCardX, top, leftCardWidth, height, 10)
    .fill(PDF_COLORS.panel)
    .strokeColor(PDF_COLORS.border)
    .lineWidth(0.8)
    .stroke();

  drawTextLine(doc, "تفاصيل الفاتورة", leftCardX + pad, top + 10, {
    font: "ArabicBold",
    size: 8,
    color: PDF_COLORS.muted,
    width: leftCardWidth - pad * 2,
    align: "right",
  });
  drawTextLine(doc, `رقم الفاتورة: INV-${model.reference}`, leftCardX + pad, top + 25, {
    size: 9,
    color: PDF_COLORS.ink,
    width: leftCardWidth - pad * 2,
    align: "right",
  });
  drawTextLine(
    doc,
    `التاريخ: ${model.issuedAt.toLocaleDateString("ar-EG-u-nu-latn", {
      year: "numeric",
      month: "long",
      day: "numeric",
    })}`,
    leftCardX + pad,
    top + 40,
    { size: 8.5, color: PDF_COLORS.muted, width: leftCardWidth - pad * 2, align: "right" }
  );

  const badgeWidth = measureText(doc, model.statusLabel, "ArabicBold", 8.5) + 22;
  const badgeX = leftCardX + leftCardWidth - pad - badgeWidth;
  doc.roundedRect(badgeX, top + 62, badgeWidth, 21, 10).fill(model.statusSoft);
  drawTextLine(doc, model.statusLabel, badgeX, top + 67, {
    font: "ArabicBold",
    size: 8.5,
    color: model.statusColor,
    width: badgeWidth,
    align: "center",
  });

  return top + height + 20;
}

interface TableColumns {
  product: { x: number; width: number };
  quantity: { x: number; width: number };
  unit: { x: number; width: number };
  total: { x: number; width: number };
}

function tableColumns(doc: PDFKit.PDFDocument): TableColumns {
  const right = pageRight(doc);
  const tableWidth = right - LEFT;
  const productWidth = 250;
  const quantityWidth = 65;
  const unitWidth = 95;
  const totalWidth = tableWidth - productWidth - quantityWidth - unitWidth;

  const productX = right - productWidth;
  const quantityX = productX - quantityWidth;
  const unitX = quantityX - unitWidth;
  return {
    product: { x: productX, width: productWidth },
    quantity: { x: quantityX, width: quantityWidth },
    unit: { x: unitX, width: unitWidth },
    total: { x: LEFT, width: totalWidth },
  };
}

function drawTableHeader(doc: PDFKit.PDFDocument, y: number): number {
  const right = pageRight(doc);
  const cols = tableColumns(doc);
  const height = 26;
  doc.rect(LEFT, y, right - LEFT, height).fill(PDF_COLORS.brandDark);

  drawTextLine(doc, "المنتج / الصنف", cols.product.x + 8, y + 9, {
    font: "ArabicBold",
    size: 9.5,
    color: "#ffffff",
    width: cols.product.width - 16,
    align: "right",
  });
  drawTextLine(doc, "الكمية", cols.quantity.x, y + 9, {
    font: "ArabicBold",
    size: 9.5,
    color: "#ffffff",
    width: cols.quantity.width,
    align: "center",
  });
  drawTextLine(doc, "سعر الوحدة", cols.unit.x + 4, y + 9, {
    font: "ArabicBold",
    size: 9.5,
    color: "#ffffff",
    width: cols.unit.width - 8,
    align: "right",
  });
  drawTextLine(doc, "الإجمالي", cols.total.x + 4, y + 9, {
    font: "ArabicBold",
    size: 9.5,
    color: "#ffffff",
    width: cols.total.width - 8,
    align: "right",
  });

  return y + height;
}

function drawItems(doc: PDFKit.PDFDocument, model: InvoiceModel, startY: number): number {
  const right = pageRight(doc);
  const cols = tableColumns(doc);
  let y = drawTableHeader(doc, startY);

  model.items.forEach((item, index) => {
    doc.font("Arabic").fontSize(8.5);
    const nameLines = wrapVisualLines(doc, item.name, cols.product.width - 16, "Arabic", 8.5, 2);
    const rowHeight = Math.max(24, nameLines.length * 12 + 10);

    if (y + rowHeight > doc.page.height - PAGE_BOTTOM_GUARD) {
      doc.addPage();
      y = drawTableHeader(doc, 44);
    }

    if (index % 2 === 1) {
      doc.rect(LEFT, y, right - LEFT, rowHeight).fill(PDF_COLORS.panel);
    }

    drawTextBlock(doc, item.name, cols.product.x + 8, y + 6, cols.product.width - 16, {
      size: 8.5,
      color: PDF_COLORS.ink,
      lineGap: 1,
      maxLines: 2,
    });
    drawTextLine(doc, String(item.quantity), cols.quantity.x, y + 7, {
      size: 9,
      color: PDF_COLORS.brand,
      width: cols.quantity.width,
      align: "center",
    });
    drawTextLine(doc, money(item.unitPrice), cols.unit.x + 4, y + 7, {
      size: 8.5,
      color: PDF_COLORS.body,
      width: cols.unit.width - 8,
      align: "right",
    });
    drawTextLine(doc, money(item.total), cols.total.x + 4, y + 7, {
      font: "ArabicBold",
      size: 8.5,
      color: PDF_COLORS.ink,
      width: cols.total.width - 8,
      align: "right",
    });

    doc
      .strokeColor(PDF_COLORS.border)
      .lineWidth(0.5)
      .moveTo(LEFT, y + rowHeight)
      .lineTo(right, y + rowHeight)
      .stroke();
    y += rowHeight;
  });

  return y;
}

function drawTotals(doc: PDFKit.PDFDocument, model: InvoiceModel, startY: number): number {
  const boxWidth = 280;
  const boxHeight = 96;
  let y = startY + 14;
  if (y + boxHeight > doc.page.height - PAGE_BOTTOM_GUARD) {
    doc.addPage();
    y = 44;
  }

  doc
    .roundedRect(LEFT, y, boxWidth, boxHeight, 12)
    .fill(PDF_COLORS.totalSoft)
    .strokeColor(PDF_COLORS.totalBorder)
    .lineWidth(1)
    .stroke();

  const pad = 14;
  const innerWidth = boxWidth - pad * 2;

  drawTextLine(doc, "المجموع الفرعي:", LEFT + pad, y + 12, {
    size: 9,
    color: "#4338ca",
    width: innerWidth,
    align: "right",
  });
  drawTextLine(doc, money(model.total), LEFT + pad, y + 12, {
    font: "ArabicBold",
    size: 9,
    color: "#4338ca",
    width: innerWidth,
    align: "left",
  });

  drawTextLine(doc, "مصاريف الشحن:", LEFT + pad, y + 30, {
    size: 9,
    color: PDF_COLORS.success,
    width: innerWidth,
    align: "right",
  });
  drawTextLine(doc, "مجاناً", LEFT + pad, y + 30, {
    font: "ArabicBold",
    size: 9,
    color: PDF_COLORS.success,
    width: innerWidth,
    align: "left",
  });

  doc
    .strokeColor(PDF_COLORS.totalBorder)
    .lineWidth(1)
    .dash(3, { space: 3 })
    .moveTo(LEFT + pad, y + 50)
    .lineTo(LEFT + boxWidth - pad, y + 50)
    .stroke()
    .undash();

  drawTextLine(doc, "الإجمالي النهائي:", LEFT + pad, y + 60, {
    font: "ArabicBold",
    size: 11.5,
    color: PDF_COLORS.brandDark,
    width: innerWidth,
    align: "right",
  });
  drawTextLine(doc, money(model.total), LEFT + pad, y + 60, {
    font: "ArabicBold",
    size: 11.5,
    color: PDF_COLORS.brandDark,
    width: innerWidth,
    align: "left",
  });

  return y + boxHeight;
}

function drawFooter(doc: PDFKit.PDFDocument, contentY: number): void {
  const right = pageRight(doc);
  const width = right - LEFT;
  let footerY = Math.max(contentY + 36, doc.page.height - 78);
  if (footerY > doc.page.height - 52) {
    doc.addPage();
    footerY = 40;
  }
  drawDivider(doc, footerY);
  drawTextLine(
    doc,
    "شكراً لثقتكم وتعاملكم معنا! في حال وجود استفسار أو رغبة بالاسترجاع تواصلوا معنا عبر الواتساب أو تليجرام.",
    LEFT,
    footerY + 12,
    { size: 8.5, color: PDF_COLORS.faint, width, align: "center" }
  );
  drawTextLine(
    doc,
    "MG Group   —   +20 12 21584153   —   elmostafagroup.com",
    LEFT,
    footerY + 26,
    { font: "Helvetica", size: 8, color: PDF_COLORS.faint, width, align: "center" }
  );
}

function renderInvoice(model: InvoiceModel, res: Response, filename: string): void {
  const doc = new PDFDocument({ margin: 40, size: "A4", bufferPages: true });
  setupArabicFonts(doc);

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "no-store");
  doc.pipe(res);

  doc.info.Title = `Invoice ${model.reference}`;
  doc.info.Author = "MG Group";

  drawBrandHeader(doc, model);
  const tableStart = drawInfoCards(doc, model);
  const tableEnd = drawItems(doc, model, tableStart);
  const totalsEnd = drawTotals(doc, model, tableEnd);
  drawFooter(doc, totalsEnd);

  doc.end();
}

export async function generateInvoicePdf(orderId: number, res: Response): Promise<void> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      user: true,
      items: {
        include: { product: true },
      },
    },
  });

  if (!order) {
    res.status(404).json({ error: "الطلب غير موجود" });
    return;
  }

  const reference = order.orderCode.slice(0, 8).toUpperCase();
  const completed = order.status === "Completed";

  const items: InvoiceItem[] = order.items.map((item) => {
    const quantity = Number(item.quantity);
    const unitPrice = Number(item.unitPrice);
    return {
      name: item.product?.name || `منتج #${item.productId}`,
      quantity,
      unitPrice,
      total: unitPrice * quantity,
    };
  });

  const model: InvoiceModel = {
    reference,
    issuedAt: order.createdAt,
    statusLabel: completed ? "مسددة ومكتملة" : "قيد المتابعة والتجهيز",
    statusColor: completed ? PDF_COLORS.success : PDF_COLORS.warn,
    statusSoft: completed ? PDF_COLORS.successSoft : PDF_COLORS.warnSoft,
    partyTitle: "بيانات العميل",
    partyName: order.user.name || "—",
    partyLines: [
      `الهاتف: ${order.user.phone || "—"}`,
      `العنوان: ${order.user.address || "—"}`,
    ],
    items,
    total: Number(order.total),
  };

  renderInvoice(model, res, `invoice-${reference}.pdf`);
}

export function generateSaleInvoicePdf(proof: SaleProofLike, res: Response): void {
  const reference = String(proof.saleId || "").slice(0, 12).toUpperCase();
  const items: InvoiceItem[] = proof.items.map((item) => {
    const quantity = Number(item.quantity || 0);
    const unitPrice = Number(item.executedPrice ?? 0);
    return {
      name: item.productName,
      quantity,
      unitPrice,
      total: unitPrice * quantity,
    };
  });

  const model: InvoiceModel = {
    reference,
    issuedAt: new Date(proof.serverCreatedAt),
    statusLabel: "فاتورة بيع",
    statusColor: PDF_COLORS.success,
    statusSoft: PDF_COLORS.successSoft,
    partyTitle: "بيانات المندوب",
    partyName: proof.repName || "—",
    partyLines: [],
    items,
    total: Number(proof.total || 0),
  };

  renderInvoice(model, res, `sale-invoice-${reference || "MG"}.pdf`);
}
