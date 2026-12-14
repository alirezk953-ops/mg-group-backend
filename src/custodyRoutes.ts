import { Router, Response, Request } from "express";
import rateLimit from "express-rate-limit";
import prisma from "./prisma";
import { authMiddleware, requireRole, AuthenticatedRequest } from "./authMiddleware";
import { CustodyService } from "./custodyService";
import { generateSaleInvoicePdf } from "./invoiceService";
import { buildProofUrl, verifyProofToken } from "./custodyProofToken";

export const custodyRouter: Router = Router();
export const repRouter: Router = Router();

const proofLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "محاولات كثيرة جداً. حاول لاحقاً." },
});

async function logProofAccessAttempt(input: {
  action: string;
  entityType: string;
  entityId: number;
  details: Record<string, unknown>;
}) {
  try {
    await prisma.auditLog.create({
      data: {
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        details: input.details as any,
      },
    });
  } catch (e) {
    console.error("Proof audit log failed:", e);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// مسارات الإدارة وأمين المخزن (/api/custody/...)
// ═══════════════════════════════════════════════════════════════════════════

// ملخص المخاطر والتنبيهات للإدارة
custodyRouter.get(
  "/dashboard-metrics",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const metrics = await CustodyService.getDashboardMetrics();
      res.json({ success: true, data: metrics });
    } catch (err: any) {
      console.error("Custody dashboard metrics error:", err);
      res.status(500).json({ error: "تعذر تحميل مؤشرات العهدة" });
    }
  }
);

// قائمة المناديب/الموظفين لصرف الحمولة
custodyRouter.get(
  "/reps",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const reps = await prisma.staff.findMany({
        select: { id: true, name: true, username: true, role: true, phone: true },
        orderBy: { name: "asc" },
      });
      res.json({ success: true, data: reps });
    } catch (err: any) {
      res.status(500).json({ error: "تعذر جلب قائمة المناديب" });
    }
  }
);

// قائمة المنتجات المتاحة للصرف (بدون كشف التكلفة)
custodyRouter.get(
  "/products",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const products = await prisma.product.findMany({
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          category: true,
          price: true,
          wholesalePrice: true,
          stock: true,
          warehouseStock: true,
          requiresSerial: true,
        },
        orderBy: { name: "asc" },
      });
      res.json({ success: true, data: products });
    } catch (err: any) {
      res.status(500).json({ error: "تعذر جلب قائمة الأصناف" });
    }
  }
);

// استعراض الحمولات
custodyRouter.get(
  "/loads",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const loads = await prisma.repLoad.findMany({
        include: {
          rep: { select: { id: true, name: true, phone: true } },
          issuedBy: { select: { id: true, name: true } },
          ledgerEntries: {
            include: {
              product: { select: { id: true, name: true, requiresSerial: true } },
              unit: { select: { id: true, serialNumber: true, status: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
        take: 100,
      });
      res.json({ success: true, data: loads });
    } catch (err: any) {
      res.status(500).json({ error: "تعذر جلب سجل الحمولات" });
    }
  }
);

// صرف حمولة جديدة
custodyRouter.post(
  "/loads",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const actor = { id: req.user!.id, role: req.user!.role, name: req.user!.name };
      const load = await CustodyService.issueLoad(req.body, actor);
      res.status(201).json({ success: true, data: load });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "تعذر صرف الحمولة" });
    }
  }
);

// اعتماد حمولة تجاوزت الحد الأقصى (ADMIN فقط)
custodyRouter.post(
  "/loads/:id/approve",
  authMiddleware,
  requireRole(["ADMIN"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const loadId = Number(req.params.id);
      if (!Number.isInteger(loadId) || loadId <= 0) {
        return res.status(400).json({ error: "معرف الحمولة غير صالح" });
      }
      const actor = { id: req.user!.id, role: req.user!.role, name: req.user!.name };
      const load = await CustodyService.approveLoad(loadId, actor);
      res.json({ success: true, data: load });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "تعذر اعتماد الحمولة" });
    }
  }
);

// تسوية وإغلاق الحمولة
custodyRouter.post(
  "/loads/:id/settle",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const loadId = Number(req.params.id);
      if (!Number.isInteger(loadId) || loadId <= 0) {
        return res.status(400).json({ error: "معرف الحمولة غير صالح" });
      }
      const actor = { id: req.user!.id, role: req.user!.role, name: req.user!.name };
      const result = await CustodyService.settleLoad(loadId, req.body?.actualItems || [], actor);
      res.json({ success: true, data: result });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "تعذر تسوية الحمولة" });
    }
  }
);

function sanitizePublicSaleProof(proof: any) {
  return {
    saleId: proof.saleId,
    repName: proof.repName,
    serverCreatedAt: proof.serverCreatedAt,
    total: proof.total,
    items: (proof.items || []).map((item: any) => ({
      productName: item.productName,
      category: item.category,
      warrantyMonths: item.warrantyMonths,
      quantity: item.quantity,
      executedPrice: item.executedPrice,
    })),
  };
}

// إثبات فاتورة بيع كاملة (QR عام آمن بتوكن موقّع) — JSON تحقق محدود
custodyRouter.get("/sale-proof/:token", proofLimiter, async (req: Request, res: Response) => {
  const token = String(req.params.token || "");
  const verified = verifyProofToken(token, "sale-invoice");
  if (!verified) {
    await logProofAccessAttempt({
      action: "CUSTODY_PROOF_INVALID_TOKEN",
      entityType: "sale-proof",
      entityId: 0,
      details: { kind: "sale-invoice", ip: req.ip, userAgent: req.get("user-agent") || "" },
    });
    return res.status(404).json({ error: "رابط إثبات الفاتورة غير صالح أو منتهي" });
  }
  try {
    const proof = await CustodyService.getSaleProof(verified.id);
    if (!proof) {
      await logProofAccessAttempt({
        action: "CUSTODY_PROOF_NOT_FOUND",
        entityType: "sale-proof",
        entityId: 0,
        details: { kind: "sale-invoice", saleId: verified.id, ip: req.ip },
      });
      return res.status(404).json({ error: "إثبات الفاتورة غير موجود" });
    }
    res.json({ success: true, data: sanitizePublicSaleProof(proof) });
  } catch (err: any) {
    res.status(500).json({ error: "تعذر جلب إثبات الفاتورة" });
  }
});

// فاتورة PDF حقيقية لعرضها/تحميلها عند مسح QR (توكن موقّع)
custodyRouter.get("/sale-proof/:token/invoice", proofLimiter, async (req: Request, res: Response) => {
  const token = String(req.params.token || "");
  const verified = verifyProofToken(token, "sale-invoice");
  if (!verified) {
    await logProofAccessAttempt({
      action: "CUSTODY_PROOF_INVALID_TOKEN",
      entityType: "sale-proof-invoice",
      entityId: 0,
      details: { kind: "sale-invoice", ip: req.ip, userAgent: req.get("user-agent") || "" },
    });
    return res.status(404).json({ error: "رابط إثبات الفاتورة غير صالح أو منتهي" });
  }
  try {
    const proof = await CustodyService.getSaleProof(verified.id);
    if (!proof) {
      await logProofAccessAttempt({
        action: "CUSTODY_PROOF_NOT_FOUND",
        entityType: "sale-proof-invoice",
        entityId: 0,
        details: { kind: "sale-invoice", saleId: verified.id, ip: req.ip },
      });
      return res.status(404).json({ error: "إثبات الفاتورة غير موجود" });
    }
    generateSaleInvoicePdf(sanitizePublicSaleProof(proof), res);
  } catch (err: any) {
    console.error("Sale invoice PDF error:", err);
    if (!res.headersSent) res.status(500).json({ error: "تعذر إنشاء الفاتورة" });
  }
});

// إثبات البيع العام للعميل عبر QR (توكن موقّع، بدون معرف تسلسلي)
custodyRouter.get("/proof/:token", proofLimiter, async (req: Request, res: Response) => {
  const token = String(req.params.token || "");
  const verified = verifyProofToken(token, "sale-ledger");
  if (!verified) {
    await logProofAccessAttempt({
      action: "CUSTODY_PROOF_INVALID_TOKEN",
      entityType: "custody-proof",
      entityId: 0,
      details: { kind: "sale-ledger", ip: req.ip, userAgent: req.get("user-agent") || "" },
    });
    return res.status(404).json({ error: "رابط إثبات البيع غير صالح أو منتهي" });
  }
  try {
    const ledgerId = Number(verified.id);
    if (!Number.isInteger(ledgerId) || ledgerId <= 0) {
      return res.status(404).json({ error: "إثبات البيع غير موجود" });
    }
    const proof = await CustodyService.getProofOfSale(ledgerId);
    if (!proof) {
      await logProofAccessAttempt({
        action: "CUSTODY_PROOF_NOT_FOUND",
        entityType: "custody-proof",
        entityId: ledgerId,
        details: { kind: "sale-ledger", ip: req.ip },
      });
      return res.status(404).json({ error: "إثبات البيع غير موجود" });
    }
    generateSaleInvoicePdf(
      {
        saleId: `SALE-${proof.proofId}`,
        repName: proof.repName,
        serverCreatedAt: proof.serverCreatedAt,
        total: Number(proof.executedPrice || 0) * Number(proof.quantity || 0),
        items: [
          {
            productName: proof.productName,
            quantity: proof.quantity,
            executedPrice: proof.executedPrice,
          },
        ],
      },
      res
    );
  } catch (err: any) {
    res.status(500).json({ error: "تعذر جلب إثبات البيع" });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// مسارات المندوب الميداني (/api/rep/...)
// ═══════════════════════════════════════════════════════════════════════════

// قراءة عهدة المندوب الحالية (الحمولات المؤكدة المفتوحة فقط + المعلقة للاستلام)
repRouter.get("/my-custody", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    // الأدمن فقط يمكنه معاينة عهدة مندوب آخر عبر ?repId=
    const requestedRepId = req.query.repId ? Number(req.query.repId) : req.user!.id;
    const targetRepId =
      req.user!.role === "ADMIN" && Number.isInteger(requestedRepId) && requestedRepId > 0
        ? requestedRepId
        : req.user!.id;

        // السائقون (DRIVER) ليسوا مندوبين ميدانيين ولا يملكون عهدة.
    const target = await prisma.staff.findUnique({
      where: { id: targetRepId },
      select: { role: true, staffType: true, isActive: true },
    });
    if (!target || !target.isActive || target.role !== "DELIVERY" || target.staffType !== "REP") {
      return res.status(404).json({ error: "المندوب غير موجود أو غير نشط" });
    }
    const data = await CustodyService.getRepMyCustody(targetRepId);
    res.json({ success: true, data });
  } catch (err: any) {
    console.error("getRepMyCustody error:", err);
    res.status(500).json({ error: "تعذر تحميل عهدة المندوب" });
  }
});

// تأكيد استلام المندوب للحمولة
repRouter.post(
  "/loads/:id/confirm",
  authMiddleware,
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const loadId = Number(req.params.id);
      if (!Number.isInteger(loadId) || loadId <= 0) {
        return res.status(400).json({ error: "معرف الحمولة غير صالح" });
      }
      const actor = { id: req.user!.id, role: req.user!.role, name: req.user!.name };
      const load = await CustodyService.confirmLoadByRep(loadId, req.user!.id, actor);
      res.json({ success: true, data: load });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "تعذر تأكيد استلام الحمولة" });
    }
  }
);

// تأكيد استلام السواق للحمولة المرتبطة برحلته
custodyRouter.post(
  "/loads/:id/confirm-driver",
  authMiddleware,
  requireRole(["ADMIN", "SUPERVISOR", "DRIVER", "DELIVERY"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const loadId = Number(req.params.id);
      if (!Number.isInteger(loadId) || loadId <= 0) {
        return res.status(400).json({ error: "معرف الحمولة غير صالح" });
      }
      const actor = { id: req.user!.id, role: req.user!.role, name: req.user!.name };
      const load = await CustodyService.confirmLoadByDriver(loadId, req.user!.id, actor);
      res.json({ success: true, data: load });
    } catch (err: any) {
      res.status(400).json({ error: err?.message || "تعذر تأكيد استلام السواق للحمولة" });
    }
  }
);

// تسجيل فاتورة بيع واحدة بعدة أصناف (إثبات/QR واحد للفاتورة كلها)
repRouter.post("/sale-invoice", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const actor = { id: req.user!.id, role: req.user!.role, name: req.user!.name };
    const result = await CustodyService.recordSaleInvoice(req.body, req.user!.id, actor);
    const proofUrl = buildProofUrl("sale-invoice", result.saleId);
    res.status(201).json({ success: true, data: { ...result, proofUrl } });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "تعذر تسجيل فاتورة البيع" });
  }
});

// تسجيل حركة بيع / مرتجع / تالف من المندوب
repRouter.post("/movements", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const actor = { id: req.user!.id, role: req.user!.role, name: req.user!.name };
    const result = await CustodyService.recordRepMovement(req.body, req.user!.id, actor);
    const entryId = (result as any)?.entry?.id;
    const proofUrl =
      (result as any)?.entry?.movementType === "sale" && entryId
        ? buildProofUrl("sale-ledger", entryId)
        : undefined;
    res.status(201).json({ success: true, data: { ...result, proofUrl } });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "تعذر تسجيل الحركة" });
  }
});

// رابط إثبات آمن لعملية بيع يملكها المندوب (بدلاً من كشف معرف تسلسلي عام)
repRouter.get("/proof-link", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const ledgerId = Number(req.query.ledgerId);
    if (!Number.isInteger(ledgerId) || ledgerId <= 0) {
      return res.status(400).json({ error: "معرف غير صالح" });
    }
    const entry = await prisma.custodyLedger.findUnique({
      where: { id: ledgerId },
      select: { id: true, repId: true, movementType: true, saleId: true },
    });
    if (!entry || entry.movementType !== "sale") {
      return res.status(404).json({ error: "إثبات البيع غير موجود" });
    }
    const isOwner = entry.repId === req.user!.id;
    const isPrivileged = ["ADMIN", "EMPLOYEE", "SUPERVISOR"].includes(String(req.user!.role));
    if (!isOwner && !isPrivileged) {
      await logProofAccessAttempt({
        action: "CUSTODY_PROOF_LINK_FORBIDDEN",
        entityType: "custody-proof",
        entityId: ledgerId,
        details: { actorId: req.user!.id, role: req.user!.role, ownerRepId: entry.repId },
      });
      return res.status(403).json({ error: "غير مصرح" });
    }
    const proofUrl = buildProofUrl("sale-ledger", entry.id);
    const invoiceUrl = entry.saleId ? buildProofUrl("sale-invoice", entry.saleId) : null;
    return res.json({ success: true, data: { proofUrl, invoiceUrl } });
  } catch (err: any) {
    return res.status(500).json({ error: "تعذر إنشاء رابط الإثبات" });
  }
});
