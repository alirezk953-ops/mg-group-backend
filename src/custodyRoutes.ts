import { Router, Response, Request } from "express";
import prisma from "./prisma";
import { authMiddleware, requireRole, AuthenticatedRequest } from "./authMiddleware";
import { CustodyService } from "./custodyService";
import { generateSaleInvoicePdf } from "./invoiceService";

export const custodyRouter: Router = Router();
export const repRouter: Router = Router();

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

// إثبات فاتورة بيع كاملة (كل الأصناف في QR واحد) — JSON
custodyRouter.get("/sale-proof/:saleId", async (req: Request, res: Response) => {
  try {
    const proof = await CustodyService.getSaleProof(String(req.params.saleId || ""));
    if (!proof) return res.status(404).json({ error: "إثبات الفاتورة غير موجود" });
    res.json({ success: true, data: proof });
  } catch (err: any) {
    res.status(500).json({ error: "تعذر جلب إثبات الفاتورة" });
  }
});

// فاتورة PDF حقيقية لعرضها/تحميلها عند مسح QR
custodyRouter.get("/sale-proof/:saleId/invoice", async (req: Request, res: Response) => {
  try {
    const proof = await CustodyService.getSaleProof(String(req.params.saleId || ""));
    if (!proof) {
      return res.status(404).json({ error: "إثبات الفاتورة غير موجود" });
    }
    generateSaleInvoicePdf(proof, res);
  } catch (err: any) {
    console.error("Sale invoice PDF error:", err);
    if (!res.headersSent) res.status(500).json({ error: "تعذر إنشاء الفاتورة" });
  }
});

// إثبات البيع العام للعميل عبر QR (بدون واتساب)
custodyRouter.get("/proof/:ledgerId", async (req: Request, res: Response) => {
  try {
    const ledgerId = Number(req.params.ledgerId);
    if (!Number.isInteger(ledgerId) || ledgerId <= 0) {
      return res.status(400).json({ error: "رقم الإيصال غير صالح" });
    }
    const proof = await CustodyService.getProofOfSale(ledgerId);
    if (!proof) return res.status(404).json({ error: "إثبات البيع غير موجود" });
    generateSaleInvoicePdf(
      {
        saleId: `SALE-${proof.proofId}`,
        repName: proof.repName,
        serverCreatedAt: proof.serverCreatedAt,
        total: Number(proof.executedPrice || 0) * Number(proof.quantity || 0),
        items: [
          {
            productName:
              proof.productName +
              (proof.serialNumber ? ` (${proof.serialNumber})` : ""),
            quantity: proof.quantity,
            executedPrice: proof.executedPrice,
          },
        ],
      },
      res
    );
    return;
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
    res.status(201).json({ success: true, data: result });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "تعذر تسجيل فاتورة البيع" });
  }
});

// تسجيل حركة بيع / مرتجع / تالف من المندوب
repRouter.post("/movements", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const actor = { id: req.user!.id, role: req.user!.role, name: req.user!.name };
    const result = await CustodyService.recordRepMovement(req.body, req.user!.id, actor);
    res.status(201).json({ success: true, data: result });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || "تعذر تسجيل الحركة" });
  }
});
