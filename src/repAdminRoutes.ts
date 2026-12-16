import { Router, Response } from "express";
import bcrypt from "bcryptjs";
import prisma from "./prisma";
import { authMiddleware, requireRole, AuthenticatedRequest } from "./authMiddleware";
import { resolveServedAreaFromCoords, resolveServedAreaFromText } from "./serviceAreas";
import {
  buildRepTodaySnapshot,
  currentCashInHand,
  loadRepConfigById,
  serializeRepIdentity,
  syncWhatsappLocationsToDb,
} from "./repFieldRoutes";

export const repAdminRouter: Router = Router();

/** تاريخ العمل حسب توقيت القاهرة (نفس منطق /api/field). */
function routeDayKey(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function isDateKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function routeInclude() {
  return {
    items: {
      orderBy: { orderIndex: "asc" as const },
      include: {
        merchant: {
          select: {
            id: true,
            businessName: true,
            phone: true,
            city: true,
            address: true,
            status: true,
            latitude: true,
            longitude: true,
            zone: { select: { name: true } },
            subZone: { select: { name: true } },
          },
        },
      },
    },
  };
}

function serializeRoute(route: any) {
  return {
    id: route.id,
    repId: route.repId,
    date: route.date,
    title: route.title || "",
    notes: route.notes || "",
    status: route.status,
    publishedAt: route.publishedAt ? route.publishedAt.toISOString() : null,
    createdAt: route.createdAt.toISOString(),
    updatedAt: route.updatedAt.toISOString(),
    items: route.items.map((item: any) => ({
      id: item.id,
      merchantId: item.merchantId,
      orderIndex: item.orderIndex,
      note: item.note || "",
      plannedFrom: item.plannedFrom ? item.plannedFrom.toISOString() : null,
      plannedTo: item.plannedTo ? item.plannedTo.toISOString() : null,
      businessName: item.merchant.businessName,
      phone: item.merchant.phone,
      city: item.merchant.city || "",
      address: item.merchant.address || "",
      status: item.merchant.status,
      latitude: item.merchant.latitude ?? null,
      longitude: item.merchant.longitude ?? null,
      zoneName: item.merchant.zone?.name || "",
      subZoneName: item.merchant.subZone?.name || "",
    })),
  };
}

// 1. جلب قائمة المناديب وتفاصيل الـ GPS والعهدة المفتوحة لكل مندوب (للأدمن فقط)
repAdminRouter.get("/reps", authMiddleware, requireRole(["ADMIN"]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const requestedType = String(req.query.staffType || "REP").toUpperCase();
    const staffTypeFilter = requestedType === "DRIVER" ? "DRIVER" : "REP";
    const reps = await prisma.staff.findMany({
      where: { role: "DELIVERY", staffType: staffTypeFilter },
      orderBy: { id: "asc" },
      select: {
        id: true,
        username: true,
        name: true,
        phone: true,
        role: true,
        staffType: true,
        maxCustodyLimit: true,
        allowedGpsRadiusMeters: true,
        lastGpsLat: true,
        lastGpsLng: true,
        lastGpsAccuracy: true,
        lastGpsTimestamp: true,
        assignedGovernorates: true,
        assignedZones: true,
        deliveryZones: true,
        baseSalary: true,
        commissionPerOrder: true,
        isActive: true,
        createdAt: true,
        repLoads: {
          where: { status: { in: ["open", "confirmed"] } },
          select: {
            id: true,
            totalValue: true,
            status: true,
            loadDate: true,
          },
        },
      },
    });

    const formattedReps = reps.map((r) => {
      const activeLoadsValue = r.repLoads.reduce((sum, l) => sum + l.totalValue, 0);
      return {
        ...r,
        activeLoadsCount: r.repLoads.length,
        currentCustodyValue: activeLoadsValue,
        isOnline: r.lastGpsTimestamp
          ? Date.now() - new Date(r.lastGpsTimestamp).getTime() < 15 * 60 * 1000 // نشط خلال آخر 15 دقيقة
          : false,
      };
    });

    res.json({ success: true, reps: formattedReps });
  } catch (error: any) {
    console.error("repAdminRouter get reps error:", error);
    res.status(500).json({ error: "فشل جلب قائمة المناديب" });
  }
});

// 2. إضافة مندوب جديد وتعيين نطاقه وسقف عهدته
repAdminRouter.post("/reps", authMiddleware, requireRole(["ADMIN"]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const {
      username,
      name,
      pin,
      phone,
      maxCustodyLimit = 50000,
      allowedGpsRadiusMeters = 300,
      assignedGovernorates = "",
      assignedZones = "",
      baseSalary = 0,
      commissionPerOrder = 0,
      staffType = "REP",
    } = req.body;

    if (!username || !name || !pin) {
      return res.status(400).json({ error: "اسم المستخدم، الاسم الكامل، ورمز الدخول (PIN) مطلوبة" });
    }

    const cleanPin = String(pin).trim();
    if (cleanPin.length < 4 || cleanPin.length > 128) {
      return res.status(400).json({ error: "رمز الدخول (PIN) يجب أن يكون 4 أحرف على الأقل" });
    }
    const cleanStaffType = String(staffType).toUpperCase();
    if (cleanStaffType !== "REP" && cleanStaffType !== "DRIVER") {
      return res.status(400).json({ error: "نوع الحساب يجب أن يكون مندوب (REP) أو سائق (DRIVER)" });
    }
    const numericFields = [maxCustodyLimit, allowedGpsRadiusMeters, baseSalary, commissionPerOrder];
    if (numericFields.some((value) => !Number.isFinite(Number(value)) || Number(value) < 0)) {
      return res.status(400).json({ error: "المبالغ والمسافات يجب أن تكون أرقاماً غير سالبة" });
    }

    const cleanUsername = String(username).trim().toLowerCase();
    const existing = await prisma.staff.findUnique({ where: { username: cleanUsername } });
    if (existing) {
      return res.status(409).json({ error: "اسم المستخدم مسجل مسبقاً لموظف آخر" });
    }

    const hashedPin = await bcrypt.hash(cleanPin, 12);

    const newRep = await prisma.staff.create({
      data: {
        username: cleanUsername,
        name: String(name).trim(),
        role: "DELIVERY",
        staffType: cleanStaffType,
        pin: hashedPin,
        phone: phone ? String(phone).trim() : null,
        maxCustodyLimit: Number(maxCustodyLimit) || 50000,
        allowedGpsRadiusMeters: Number(allowedGpsRadiusMeters) || 300,
        assignedGovernorates: String(assignedGovernorates).trim(),
        assignedZones: String(assignedZones).trim(),
        deliveryZones: String(assignedZones).trim(),
        baseSalary: Number(baseSalary) || 0,
        commissionPerOrder: Number(commissionPerOrder) || 0,
        isActive: true,
      },
      // لا نُعيد pin (حتى مشفّراً) في أي رد للواجهة.
      select: {
        id: true,
        username: true,
        name: true,
        phone: true,
        role: true,
        staffType: true,
        isActive: true,
        maxCustodyLimit: true,
        allowedGpsRadiusMeters: true,
        assignedGovernorates: true,
        assignedZones: true,
        baseSalary: true,
        commissionPerOrder: true,
        createdAt: true,
      },
    });

    res.json({ success: true, message: "تم إنشاء حساب المندوب بنجاح", rep: newRep });
  } catch (error: any) {
    console.error("repAdminRouter create rep error:", error);
    res.status(500).json({ error: "فشل إنشاء حساب المندوب" });
  }
});

// 3. تعديل بيانات المندوب، نطاق الـ GPS، أو سقف العهدة
repAdminRouter.put("/reps/:id", authMiddleware, requireRole(["ADMIN"]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const repId = Number(req.params.id);
    if (!repId) return res.status(400).json({ error: "معرف المندوب غير صالح" });

    const {
      name,
      phone,
      pin,
      maxCustodyLimit,
      allowedGpsRadiusMeters,
      assignedGovernorates,
      assignedZones,
      baseSalary,
      commissionPerOrder,
      isActive,
      staffType,
    } = req.body;

    const numericFields = [maxCustodyLimit, allowedGpsRadiusMeters, baseSalary, commissionPerOrder].filter(
      (value) => value !== undefined
    );
    if (numericFields.some((value) => !Number.isFinite(Number(value)) || Number(value) < 0)) {
      return res.status(400).json({ error: "المبالغ والمسافات يجب أن تكون أرقاماً غير سالبة" });
    }
    const cleanPin = pin !== undefined ? String(pin).trim() : "";
    if (cleanPin && (cleanPin.length < 4 || cleanPin.length > 128)) {
      return res.status(400).json({ error: "رمز الدخول الجديد يجب أن يكون 4 أحرف على الأقل" });
    }

    const updateData: any = {};
    if (name !== undefined) updateData.name = String(name).trim();
    if (phone !== undefined) updateData.phone = String(phone).trim() || null;
    if (maxCustodyLimit !== undefined) updateData.maxCustodyLimit = Number(maxCustodyLimit);
    if (allowedGpsRadiusMeters !== undefined) updateData.allowedGpsRadiusMeters = Number(allowedGpsRadiusMeters);
    if (assignedGovernorates !== undefined) updateData.assignedGovernorates = String(assignedGovernorates);
    if (assignedZones !== undefined) {
      updateData.assignedZones = String(assignedZones);
      updateData.deliveryZones = String(assignedZones);
    }
    if (baseSalary !== undefined) updateData.baseSalary = Number(baseSalary);
    if (commissionPerOrder !== undefined) updateData.commissionPerOrder = Number(commissionPerOrder);
    if (isActive !== undefined) updateData.isActive = Boolean(isActive);
    if (staffType !== undefined) {
      const clean = String(staffType).toUpperCase();
      if (clean !== "REP" && clean !== "DRIVER") {
        return res.status(400).json({ error: "نوع الحساب يجب أن يكون مندوب (REP) أو سائق (DRIVER)".replace("يجب أن يكون مندوب (REP) أو سائق (DRIVER)", "يجب أن يكون مندوب (REP) أو سائق (DRIVER)") });
      }
      updateData.staffType = clean;
    }
    if (cleanPin) {
      updateData.pin = await bcrypt.hash(cleanPin, 12);
    }
    // تغيير PIN أو إيقاف الحساب يجب أن يبطل الجلسات المفتوحة فوراً.
    if (updateData.pin || updateData.isActive !== undefined) {
      updateData.tokenVersion = { increment: 1 };
    }

    const updated = await prisma.staff.update({
      where: { id: repId },
      data: updateData,
      select: {
        id: true,
        username: true,
        name: true,
        phone: true,
        role: true,
        staffType: true,
        isActive: true,
        maxCustodyLimit: true,
        allowedGpsRadiusMeters: true,
        assignedGovernorates: true,
        assignedZones: true,
        baseSalary: true,
        commissionPerOrder: true,
        createdAt: true,
      },
    });

    res.json({ success: true, message: "تم تحديث إعدادات المندوب بنجاح", rep: updated });
  } catch (error: any) {
    console.error("repAdminRouter update rep error:", error);
    res.status(500).json({ error: "فشل تحديث إعدادات المندوب" });
  }
});

// 3B. معاينة الأدمن "كما يرى المندوب": بيانات المندوب المحدد بصلاحية الأدمن،
// بدون انتحال توكن المندوب ولا كتابة أي بيانات. للقراءة فقط.
repAdminRouter.get("/reps/:id/preview", authMiddleware, requireRole(["ADMIN"]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const repId = Number(req.params.id);
    if (!Number.isInteger(repId) || repId <= 0) {
      return res.status(400).json({ error: "معرّف المندوب غير صالح" });
    }
    const rep = await loadRepConfigById(repId);
    if (!rep) return res.status(404).json({ error: "المندوب غير موجود أو غير نشط" });

    const [identity, today, cashInHand] = await Promise.all([
      Promise.resolve(serializeRepIdentity(rep)),
      buildRepTodaySnapshot(rep),
      currentCashInHand(rep.id),
    ]);

    return res.json({
      success: true,
      preview: true,
      readOnly: true,
      repId,
      identity,
      today,
      cash: { cashInHand, maxCashLimit: rep.maxCustodyLimit },
      generatedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error("repAdminRouter preview error:", error);
    return res.status(500).json({ error: "تعذّر تحميل معاينة المندوب" });
  }
});

// 4. مسار تحديث نبض الموقع الحي للـ GPS (يستدعيه تطبيق المندوب تلقائياً في الخلفية)
repAdminRouter.post("/live-ping", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const repId = req.user?.id;
    if (!repId) return res.status(401).json({ error: "غير مصرح" });

    if (req.user?.role !== "DELIVERY" || req.user?.staffType !== "REP") {
      return res.status(403).json({ error: "هذا المسار مخصص للمناديب فقط" });
    }

    const point = validEgyptPoint(req.body?.lat, req.body?.lng);
    if (!point) {
      return res.status(400).json({ error: "إحداثيات غير صالحة (0,0 أو خارج مصر مرفوض)" });
    }
    const { accuracy } = req.body;

    await prisma.staff.update({
      where: { id: repId },
      data: {
        lastGpsLat: point.lat,
        lastGpsLng: point.lng,
        lastGpsAccuracy: typeof accuracy === "number" && accuracy >= 0 ? accuracy : null,
        lastGpsTimestamp: new Date(),
      },
    });

    res.json({ success: true, timestamp: new Date().toISOString() });
  } catch (error: any) {
    res.status(500).json({ error: "فشل تحديث الإحداثيات الحية" });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// التوزيع الميداني والتتبع المباشر: الموقع، الإسناد، وماذا يفعل كل مندوب الآن.
// ═══════════════════════════════════════════════════════════════════════════

/** إحداثيات مصر فقط؛ `(0,0)` أو القيم خارج النطاق مرفوضة تماماً. */
function validEgyptPoint(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const latitude = Number(lat);
  const longitude = Number(lng);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude === 0 && longitude === 0) return null;
  if (latitude < 21 || latitude > 32 || longitude < 24 || longitude > 37) return null;
  return { lat: latitude, lng: longitude };
}

function parseRepId(value: unknown): number | null | "invalid" {
  if (value === null || value === undefined || value === "") return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : "invalid";
}

async function resolveAssignableRep(res: Response, repId: number | null) {
  if (repId === null) return true; // إلغاء الإسناد مسموح
  const rep = await prisma.staff.findFirst({
    where: { id: repId, role: "DELIVERY", staffType: "REP", isActive: true },
    select: { id: true },
  });
  if (!rep) {
    res.status(404).json({ error: "المندوب غير موجود أو غير نشط" });
    return false;
  }
  return true;
}

/** المناطق مع مركزها المحسوب من إحداثيات معارضها (بدون أي إحداثيات وهمية). */
repAdminRouter.get(
  "/zones",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const zones = await prisma.zone.findMany({
        orderBy: { name: "asc" },
        include: {
          subZones: { orderBy: { name: "asc" }, select: { id: true, name: true } },
          merchants: { select: { id: true, latitude: true, longitude: true, assignedRepId: true } },
        },
      });
      return res.json({
        success: true,
        zones: zones.map((z) => {
          const withGps = z.merchants.filter(
            (m) => m.latitude !== null && m.longitude !== null
          ) as Array<{ latitude: number; longitude: number }>;
          const center = withGps.length
            ? {
                lat: withGps.reduce((s, m) => s + m.latitude, 0) / withGps.length,
                lng: withGps.reduce((s, m) => s + m.longitude, 0) / withGps.length,
              }
            : null;
          const byRep: Record<string, number> = {};
          for (const m of z.merchants) {
            const key = m.assignedRepId === null ? "unassigned" : String(m.assignedRepId);
            byRep[key] = (byRep[key] || 0) + 1;
          }
          return {
            id: z.id,
            name: z.name,
            city: z.city,
            subZones: z.subZones,
            merchantCount: z.merchants.length,
            gpsCount: withGps.length,
            unassignedCount: z.merchants.filter((m) => m.assignedRepId === null).length,
            center,
            byRep,
          };
        }),
      });
    } catch (error: any) {
      console.error("repAdminRouter zones error:", error);
      return res.status(500).json({ error: "فشل جلب المناطق" });
    }
  }
);

/** إدخال/تعديل موقع نقطة النزول (المعرض) من الإدارة، مع منع الإحداثيات الوهمية. */
repAdminRouter.put(
  "/merchants/:id/gps",
  authMiddleware,
  requireRole(["ADMIN"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "معرّف المعرض غير صالح" });
      const merchant = await prisma.merchant.findUnique({ where: { id }, select: { id: true } });
      if (!merchant) return res.status(404).json({ error: "المعرض غير موجود" });

      const clear = req.body?.clear === true || (req.body?.latitude === null && req.body?.longitude === null);
      let data: { latitude: number | null; longitude: number | null };
      if (clear) {
        data = { latitude: null, longitude: null };
      } else {
        const point = validEgyptPoint(req.body?.latitude, req.body?.longitude);
        if (!point) {
          return res.status(400).json({ error: "أدخل خط عرض وخط طول صحيحين داخل مصر (وليس 0,0)" });
        }
        data = { latitude: point.lat, longitude: point.lng };
      }
      const updated = await prisma.merchant.update({
        where: { id },
        data,
        select: { id: true, businessName: true, latitude: true, longitude: true },
      });
      return res.json({ success: true, merchant: updated });
    } catch (error: any) {
      console.error("repAdminRouter set merchant gps error:", error);
      return res.status(500).json({ error: "فشل حفظ موقع المعرض" });
    }
  }
);

/** إسناد معارض بعينها إلى مندوب (أو إلغاء الإسناد بـ repId: null). */
repAdminRouter.post(
  "/merchants/assign",
  authMiddleware,
  requireRole(["ADMIN"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const idsRaw: unknown = req.body?.merchantIds;
      const merchantIds = Array.isArray(idsRaw)
        ? [...new Set(idsRaw.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
        : [];
      if (merchantIds.length === 0 || merchantIds.length > 1000) {
        return res.status(400).json({ error: "اختر معرضاً واحداً على الأقل (الحد الأقصى 1000)" });
      }
      if (req.body?.repId === undefined) {
        return res.status(400).json({ error: "حدد المندوب، أو أرسل repId: null صراحةً لإلغاء الإسناد" });
      }
      const repId = parseRepId(req.body?.repId);
      if (repId === "invalid") return res.status(400).json({ error: "معرّف المندوب غير صالح" });
      if (!(await resolveAssignableRep(res, repId))) return;

      const result = await prisma.merchant.updateMany({
        where: { id: { in: merchantIds } },
        data: { assignedRepId: repId },
      });
      return res.json({ success: true, updated: result.count, repId });
    } catch (error: any) {
      console.error("repAdminRouter assign merchants error:", error);
      return res.status(500).json({ error: "فشل إسناد المعارض" });
    }
  }
);

async function resolveZoneAndSubZoneIds(
  zoneNameRaw: unknown,
  subZoneNameRaw: unknown
): Promise<{ zoneId: number | null; subZoneId: number | null; city: string | null }> {
  const zoneName = typeof zoneNameRaw === "string" ? zoneNameRaw.trim() : "";
  const subZoneName = typeof subZoneNameRaw === "string" ? subZoneNameRaw.trim() : "";
  if (!zoneName) return { zoneId: null, subZoneId: null, city: null };

  const zone = await prisma.zone.findFirst({
    where: { name: zoneName },
    include: { subZones: true },
  });
  if (!zone) return { zoneId: null, subZoneId: null, city: null };

  let subZoneId: number | null = null;
  if (subZoneName) {
    const existingSub = zone.subZones.find((s) => s.name === subZoneName);
    if (existingSub) {
      subZoneId = existingSub.id;
    } else {
      const createdSub = await prisma.subZone.create({
        data: { name: subZoneName, zoneId: zone.id },
      });
      subZoneId = createdSub.id;
    }
  }
  return { zoneId: zone.id, subZoneId, city: zone.city };
}

function serializeAdminMerchant(m: any, orderCount = 0, totalSpent = 0) {
  const visits = Array.isArray(m.visits) ? m.visits : [];
  const lastVisit = visits[0];
  return {
    id: String(m.id),
    serverId: m.id,
    businessName: m.businessName,
    ownerName: m.ownerName || "",
    phone: m.phone,
    whatsappPhone: m.whatsappPhone || m.phone,
    city: m.city || m.zone?.city || "",
    zoneName: m.zone?.name || "",
    subZoneName: m.subZone?.name || "",
    address: m.address || "",
    latitude: m.latitude ?? null,
    longitude: m.longitude ?? null,
    assignedRepId: m.assignedRepId ?? null,
    assignedRepName: m.assignedRep?.name ?? null,
    status: m.status,
    isWhatsAppLead: m.status === "WHATSAPP_LEAD" || m.source === "WHATSAPP",
    leadNotes: m.notes || undefined,
    lastVisitDate: lastVisit?.visitedAt ? new Date(lastVisit.visitedAt).toISOString() : undefined,
    lastVisitRep: lastVisit?.rep?.name || undefined,
    totalOrdersCount: orderCount,
    totalSpent,
    visits: visits.map((v: any) => ({
      id: String(v.id),
      merchantId: String(m.id),
      repName: v.rep?.name || "مندوب",
      timestamp: new Date(v.visitedAt).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" }),
      outcome: v.outcome,
      notes: v.notes || "",
      orderAmount: v.orderAmount ?? undefined,
      photoUrl: v.photoUrl || undefined,
      signatureUrl: v.signatureUrl || undefined,
    })),
    createdAt: m.createdAt.toISOString(),
  };
}

/** قائمة التجار والمناطق والحقول المخصصة الكاملة من PostgreSQL لشاشة «التجار والمناطق». */
repAdminRouter.get(
  "/merchants",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const date = routeDayKey();
      const [merchants, zones, orderStats, todayVisitsCount] = await Promise.all([
        prisma.merchant.findMany({
          where: { status: { not: "DELETED" } },
          orderBy: { createdAt: "desc" },
          take: 1000,
          include: {
            zone: { select: { name: true, city: true } },
            subZone: { select: { name: true } },
            assignedRep: { select: { id: true, name: true } },
            visits: {
              orderBy: { visitedAt: "desc" },
              take: 10,
              include: { rep: { select: { name: true } } },
            },
          },
        }),
        prisma.zone.findMany({
          orderBy: { name: "asc" },
          include: { subZones: { orderBy: { name: "asc" } } },
        }),
        prisma.repOrder.groupBy({
          by: ["merchantId"],
          _count: { _all: true },
          _sum: { amount: true },
        }),
        prisma.visit.count({ where: { visitDate: date } }),
      ]);

      const statsByMerchant = new Map(
        orderStats.map((s) => [s.merchantId, { count: s._count._all, total: Number(s._sum.amount || 0) }])
      );

      return res.json({
        success: true,
        todayVisitsCount,
        merchants: merchants.map((m) => {
          const st = statsByMerchant.get(m.id);
          return serializeAdminMerchant(m, st?.count || 0, st?.total || 0);
        }),
        zones: zones.map((z) => ({
          id: String(z.id),
          name: z.name,
          city: z.city,
          subZones: z.subZones.map((s) => ({ id: String(s.id), name: s.name, zoneId: String(z.id) })),
        })),
      });
    } catch (error: any) {
      console.error("repAdminRouter list merchants error:", error);
      return res.status(500).json({ error: "فشل جلب التجار والمناطق" });
    }
  }
);

/** مزامنة لوكيشنات واتساب إلى قاعدة البيانات من لوحة الإدارة. */
repAdminRouter.post(
  "/merchants/sync-whatsapp",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await syncWhatsappLocationsToDb(null);
      return res.json({ success: true, ...result });
    } catch (error: any) {
      console.error("repAdminRouter sync-whatsapp error:", error);
      return res.status(500).json({ error: "فشل مزامنة لوكيشنات واتساب" });
    }
  }
);

/** إضافة معرض/لوكيشن جديد من الإدارة مباشرةً في قاعدة البيانات. */
repAdminRouter.post(
  "/merchants",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const businessName = String(req.body?.businessName || "").trim();
      const phone = String(req.body?.phone || "").trim();
      const city = req.body?.city ? String(req.body.city).trim() : null;
      const address = req.body?.address ? String(req.body.address).trim() : null;
      const ownerName = req.body?.ownerName ? String(req.body.ownerName).trim() : null;
      const whatsappPhone = req.body?.whatsappPhone ? String(req.body.whatsappPhone).trim() : null;
      const notes = req.body?.notes ? String(req.body.notes).trim() : null;
      const allowedStatuses = ["LEAD_PENDING_REVIEW", "ACTIVE", "FOLLOW_UP", "WHATSAPP_LEAD", "CLOSED"];
      const requestedStatus = req.body?.status ? String(req.body.status).trim().toUpperCase() : "ACTIVE";
      const status = allowedStatuses.includes(requestedStatus) ? requestedStatus : "ACTIVE";

      if (!businessName || !phone) {
        return res.status(400).json({ error: "اسم المعرض ورقم الهاتف مطلوبان" });
      }

      const existing = await prisma.merchant.findUnique({
        where: { phone },
        include: { zone: { select: { name: true } }, subZone: { select: { name: true } } },
      });
      if (existing) {
        return res.status(409).json({
          error: `رقم الهاتف مسجل مسبقاً باسم «${existing.businessName}»`,
          merchant: {
            id: existing.id,
            businessName: existing.businessName,
            phone: existing.phone,
            city: existing.city,
            address: existing.address,
            status: existing.status,
            latitude: existing.latitude ?? null,
            longitude: existing.longitude ?? null,
            zoneName: existing.zone?.name || "",
            subZoneName: existing.subZone?.name || "",
          },
        });
      }

      let latitude: number | null = null;
      let longitude: number | null = null;
      const hasLat = req.body?.latitude !== undefined && req.body?.latitude !== null && req.body?.latitude !== "";
      const hasLng = req.body?.longitude !== undefined && req.body?.longitude !== null && req.body?.longitude !== "";
      if (hasLat !== hasLng) {
        return res.status(400).json({ error: "أدخل خط العرض وخط الطول معاً أو اتركهما فارغين" });
      }
      if (hasLat && hasLng) {
        const point = validEgyptPoint(req.body.latitude, req.body.longitude);
        if (!point) {
          return res.status(400).json({ error: "الإحداثيات غير صالحة أو خارج مصر" });
        }
        latitude = point.lat;
        longitude = point.lng;
      }

      let assignedRepId: number | null = null;
      if (req.body?.assignedRepId !== undefined && req.body?.assignedRepId !== null && req.body?.assignedRepId !== "") {
        const parsedRep = parseRepId(req.body.assignedRepId);
        if (parsedRep === "invalid") return res.status(400).json({ error: "معرّف المندوب غير صالح" });
        if (!(await resolveAssignableRep(res, parsedRep))) return;
        assignedRepId = parsedRep;
      }

      const resolvedZones = await resolveZoneAndSubZoneIds(req.body?.zoneName, req.body?.subZoneName);
      const area =
        (latitude !== null && longitude !== null ? resolveServedAreaFromCoords(latitude, longitude) : null) ||
        resolveServedAreaFromText(`${city || ""} ${address || ""} ${businessName}`);
      const fallbackZone = !resolvedZones.zoneId && area
        ? await prisma.zone.findFirst({ where: { name: area.name, city: area.name } })
        : null;

      const created = await prisma.merchant.create({
        data: {
          businessName,
          ownerName,
          phone,
          whatsappPhone: whatsappPhone || phone,
          city: city || resolvedZones.city || area?.name || null,
          address: address || (city ? city : null),
          latitude,
          longitude,
          zoneId: resolvedZones.zoneId ?? fallbackZone?.id ?? null,
          subZoneId: resolvedZones.subZoneId,
          assignedRepId,
          notes,
          status,
          source: "MANUAL",
        },
        include: {
          zone: { select: { name: true, city: true } },
          subZone: { select: { name: true } },
          assignedRep: { select: { id: true, name: true } },
          visits: { orderBy: { visitedAt: "desc" }, take: 10, include: { rep: { select: { name: true } } } },
        },
      });

      return res.status(201).json({
        success: true,
        merchant: {
          id: created.id,
          businessName: created.businessName,
          phone: created.phone,
          city: created.city,
          address: created.address,
          status: created.status,
          latitude: created.latitude ?? null,
          longitude: created.longitude ?? null,
          zoneName: created.zone?.name || "",
          subZoneName: created.subZone?.name || "",
        },
        adminMerchant: serializeAdminMerchant(created),
      });
    } catch (error: any) {
      if (error?.code === "P2002") {
        return res.status(409).json({ error: "رقم الهاتف مسجل مسبقاً" });
      }
      console.error("repAdminRouter create merchant error:", error);
      return res.status(500).json({ error: "فشل إضافة المعرض" });
    }
  }
);

/** تعديل بيانات معرض (اسم، هاتف، مالك، مدينة، عنوان، حالة، موقع، حقول مخصصة) — Admin only. */
repAdminRouter.put(
  "/merchants/:id",
  authMiddleware,
  requireRole(["ADMIN"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "معرّف المعرض غير صالح" });
      const merchant = await prisma.merchant.findUnique({ where: { id } });
      if (!merchant) return res.status(404).json({ error: "المعرض غير موجود" });

      const data: Record<string, unknown> = {};
      if (req.body?.businessName !== undefined) {
        const v = String(req.body.businessName).trim();
        if (!v) return res.status(400).json({ error: "اسم المعرض مطلوب" });
        data.businessName = v;
      }
      if (req.body?.ownerName !== undefined) data.ownerName = String(req.body.ownerName).trim() || null;
      if (req.body?.phone !== undefined) {
        const v = String(req.body.phone).trim();
        if (!v) return res.status(400).json({ error: "رقم الهاتف مطلوب" });
        data.phone = v;
      }
      if (req.body?.whatsappPhone !== undefined) data.whatsappPhone = String(req.body.whatsappPhone).trim() || null;
      if (req.body?.city !== undefined) data.city = String(req.body.city).trim() || null;
      if (req.body?.address !== undefined) data.address = String(req.body.address).trim() || null;
      if (req.body?.notes !== undefined) data.notes = String(req.body.notes).trim() || null;
      if (req.body?.status !== undefined) {
        const allowed = ["LEAD_PENDING_REVIEW", "ACTIVE", "FOLLOW_UP", "WHATSAPP_LEAD", "CLOSED"];
        const v = String(req.body.status).trim().toUpperCase();
        if (!allowed.includes(v)) return res.status(400).json({ error: "حالة غير صالحة" });
        data.status = v;
      }
      if (req.body?.assignedRepId !== undefined) {
        const repId = parseRepId(req.body.assignedRepId);
        if (repId === "invalid") return res.status(400).json({ error: "معرّف المندوب غير صالح" });
        if (!(await resolveAssignableRep(res, repId))) return;
        data.assignedRepId = repId;
      }
      if (req.body?.latitude !== undefined || req.body?.longitude !== undefined) {
        const clearCoords = req.body?.latitude === null && req.body?.longitude === null;
        if (clearCoords) {
          data.latitude = null;
          data.longitude = null;
        } else {
          const point = validEgyptPoint(req.body?.latitude, req.body?.longitude);
          if (!point) return res.status(400).json({ error: "الإحداثيات غير صالحة أو خارج مصر" });
          data.latitude = point.lat;
          data.longitude = point.lng;
        }
      }
      if (req.body?.zoneName !== undefined || req.body?.subZoneName !== undefined) {
        const resolvedZones = await resolveZoneAndSubZoneIds(req.body?.zoneName, req.body?.subZoneName);
        if (resolvedZones.zoneId !== null) data.zoneId = resolvedZones.zoneId;
        if (resolvedZones.subZoneId !== null) data.subZoneId = resolvedZones.subZoneId;
      }
      if (Object.keys(data).length === 0) return res.status(400).json({ error: "لا توجد تغييرات" });

      const updated = await prisma.merchant.update({
        where: { id },
        data: data as any,
        include: {
          zone: { select: { name: true, city: true } },
          subZone: { select: { name: true } },
          assignedRep: { select: { id: true, name: true } },
          visits: { orderBy: { visitedAt: "desc" }, take: 10, include: { rep: { select: { name: true } } } },
        },
      });
      return res.json({ success: true, merchant: updated, adminMerchant: serializeAdminMerchant(updated) });
    } catch (error: any) {
      if (error?.code === "P2002") return res.status(400).json({ error: "رقم الهاتف مسجل مسبقاً" });
      console.error("repAdminRouter update merchant error:", error);
      return res.status(500).json({ error: "فشل تحديث المعرض" });
    }
  }
);

/** أرشفة المعرض من CRM بحالة DELETED مع الحفاظ على الزيارات والطلبات التاريخية. */
repAdminRouter.delete(
  "/merchants/:id",
  authMiddleware,
  requireRole(["ADMIN"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "معرّف المعرض غير صالح" });
      const merchant = await prisma.merchant.findUnique({ where: { id }, select: { id: true } });
      if (!merchant) return res.status(404).json({ error: "المعرض غير موجود" });
      await prisma.merchant.update({ where: { id }, data: { status: "DELETED" } });
      return res.json({ success: true, id });
    } catch (error: any) {
      console.error("repAdminRouter delete merchant error:", error);
      return res.status(500).json({ error: "فشل حذف المعرض" });
    }
  }
);

/** توزيع كل معارض منطقة (أو منطقة فرعية) على مندوب واحد في مرة. */
repAdminRouter.post(
  "/zones/assign",
  authMiddleware,
  requireRole(["ADMIN"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const zoneId = Number(req.body?.zoneId);
      if (!Number.isInteger(zoneId) || zoneId <= 0) return res.status(400).json({ error: "المنطقة مطلوبة" });
      const subZoneId = req.body?.subZoneId ? Number(req.body.subZoneId) : null;
      if (subZoneId !== null && (!Number.isInteger(subZoneId) || subZoneId <= 0)) {
        return res.status(400).json({ error: "معرّف المنطقة الفرعية غير صالح" });
      }
      if (req.body?.repId === undefined) {
        return res.status(400).json({ error: "حدد المندوب، أو أرسل repId: null صراحةً لإلغاء الإسناد" });
      }
      const repId = parseRepId(req.body?.repId);
      if (repId === "invalid") return res.status(400).json({ error: "معرّف المندوب غير صالح" });
      if (!(await resolveAssignableRep(res, repId))) return;

      const where = {
        zoneId,
        ...(subZoneId !== null ? { subZoneId } : {}),
        ...(req.body?.onlyUnassigned === true ? { assignedRepId: null } : {}),
      };
      const result = await prisma.merchant.updateMany({ where, data: { assignedRepId: repId } });
      return res.json({ success: true, updated: result.count, repId, zoneId, subZoneId });
    } catch (error: any) {
      console.error("repAdminRouter assign zone error:", error);
      return res.status(500).json({ error: "فشل توزيع المنطقة" });
    }
  }
);

/** لوحة التتبع: أين كل مندوب الآن، وماذا فعل اليوم، وآخر زيارة موثّقة. */
repAdminRouter.get(
  "/tracking",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const date = routeDayKey();
      const midnightUtc = Date.parse(`${date}T00:00:00Z`);
      const dayRange = {
        gte: new Date(midnightUtc - 3 * 3600_000),
        lt: new Date(midnightUtc + 22 * 3600_000),
      };
      const [reps, visits, routes, sales, allSales, handovers] = await Promise.all([
        prisma.staff.findMany({
          where: { role: "DELIVERY" },
          orderBy: { id: "asc" },
          select: {
            id: true,
            username: true,
            name: true,
            phone: true,
            isActive: true,
            lastGpsLat: true,
            lastGpsLng: true,
            lastGpsAccuracy: true,
            lastGpsTimestamp: true,
            allowedGpsRadiusMeters: true,
            assignedZones: true,
            assignedGovernorates: true,
            maxCustodyLimit: true,
            repLoads: {
              where: { status: { in: ["open", "confirmed", "pending_approval"] } },
              orderBy: { loadDate: "desc" },
              take: 1,
              select: { id: true, status: true, totalValue: true, loadDate: true },
            },
          },
        }),
        prisma.visit.findMany({
          where: { visitDate: date },
          orderBy: { visitedAt: "desc" },
          select: {
            id: true,
            repId: true,
            outcome: true,
            visitedAt: true,
            gpsVerified: true,
            distanceM: true,
            merchant: { select: { businessName: true } },
          },
          take: 1000,
        }),
        prisma.repRoute.findMany({
          where: { date, status: "PUBLISHED" },
          select: { repId: true, title: true, publishedAt: true, items: { select: { merchantId: true } } },
        }),
        prisma.custodyLedger.findMany({
          where: { movementType: "sale", serverCreatedAt: dayRange },
          select: { repId: true, quantity: true, executedPrice: true, priceAtIssue: true },
        }),
        prisma.custodyLedger.findMany({
          where: { movementType: "sale" },
          select: { repId: true, quantity: true, executedPrice: true, priceAtIssue: true },
        }),
        prisma.cashHandover.groupBy({
          by: ["repId"],
          where: { status: "APPROVED" },
          _sum: { amount: true },
        }),
      ]);

      const lastVisit = new Map<number, (typeof visits)[number]>();
      const visitCount = new Map<number, number>();
      const orderCount = new Map<number, number>();
      for (const v of visits) {
        visitCount.set(v.repId, (visitCount.get(v.repId) || 0) + 1);
        if (v.outcome === "ORDER_PLACED") orderCount.set(v.repId, (orderCount.get(v.repId) || 0) + 1);
        if (!lastVisit.has(v.repId)) lastVisit.set(v.repId, v);
      }
      const salesByRep = new Map<number, number>();
      for (const s of sales) {
        const value = s.quantity * Number(s.executedPrice ?? s.priceAtIssue ?? 0);
        salesByRep.set(s.repId, (salesByRep.get(s.repId) || 0) + value);
      }
      const allSalesByRep = new Map<number, number>();
      for (const s of allSales) {
        const value = s.quantity * Number(s.executedPrice ?? s.priceAtIssue ?? 0);
        allSalesByRep.set(s.repId, (allSalesByRep.get(s.repId) || 0) + value);
      }
      const handoverByRep = new Map(handovers.map((h) => [h.repId, Number(h._sum.amount || 0)]));
      const routeByRep = new Map(routes.map((r) => [r.repId, r]));

      const tracked = reps.map((r) => {
        const gpsAge = r.lastGpsTimestamp ? Date.now() - new Date(r.lastGpsTimestamp).getTime() : null;
        const isOnline = gpsAge !== null && gpsAge >= 0 && gpsAge < 15 * 60 * 1000;
        const route = routeByRep.get(r.id);
        const lv = lastVisit.get(r.id);
        const collection = salesByRep.get(r.id) || 0;
        const totalSoldAll = allSalesByRep.get(r.id) || 0;
        const load = r.repLoads[0] ?? null;
        return {
          id: r.id,
          username: r.username,
          name: r.name,
          phone: r.phone,
          isActive: r.isActive,
          assignedZones: r.assignedZones,
          assignedGovernorates: r.assignedGovernorates,
          allowedGpsRadiusMeters: r.allowedGpsRadiusMeters,
          gps:
            r.lastGpsLat !== null && r.lastGpsLng !== null
              ? {
                  lat: r.lastGpsLat,
                  lng: r.lastGpsLng,
                  accuracy: r.lastGpsAccuracy,
                  timestamp: r.lastGpsTimestamp ? new Date(r.lastGpsTimestamp).toISOString() : null,
                  isOnline,
                }
              : null,
          today: {
            visits: visitCount.get(r.id) || 0,
            orders: orderCount.get(r.id) || 0,
            collection,
            cashInHand: Math.max(0, totalSoldAll - (handoverByRep.get(r.id) || 0)),
            pending: route ? Math.max(0, route.items.length - (visitCount.get(r.id) || 0)) : null,
          },
          route: route
            ? {
                title: route.title,
                total: route.items.length,
                publishedAt: route.publishedAt ? route.publishedAt.toISOString() : null,
              }
            : null,
          custody: load
            ? { id: load.id, status: load.status, totalValue: load.totalValue, loadDate: load.loadDate.toISOString() }
            : null,
          lastVisit: lv
            ? {
                merchantName: lv.merchant.businessName,
                outcome: lv.outcome,
                gpsVerified: lv.gpsVerified,
                visitedAt: new Date(lv.visitedAt).toISOString(),
              }
            : null,
        };
      });

      return res.json({
        success: true,
        date,
        serverTime: new Date().toISOString(),
        reps: tracked,
        totals: {
          online: tracked.filter((r) => r.gps?.isOnline).length,
          visits: visits.length,
          orders: visits.filter((v) => v.outcome === "ORDER_PLACED").length,
          collection: [...salesByRep.values()].reduce((sum, v) => sum + v, 0),
        },
      });
    } catch (error: any) {
      console.error("repAdminRouter tracking error:", error);
      return res.status(500).json({ error: "فشل جلب بيانات التتبع" });
    }
  }
);

// ═══════════════════════════════════════════════════════════════════════════
// المرحلة 2A: إعدادات خط السير اليومي المستقل لكل مندوب.
// ═══════════════════════════════════════════════════════════════════════════

function previousDay(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** توحيد الكتابة العربية للبحث: إزالة التشكيل وتوحيد الألف/الیاء/التاء. */
function normalizeArabic(value: string): string {
  return String(value || "")
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .toLowerCase()
    .trim();
}

async function replaceRouteItems(routeId: number, items: Array<{ merchantId: number; note?: string }>) {
  const merchantIds = [...new Set(items.map((i) => Number(i.merchantId)).filter((id) => Number.isFinite(id) && id > 0))];
  if (merchantIds.length > 0) {
    const found = await prisma.merchant.count({ where: { id: { in: merchantIds } } });
    if (found !== merchantIds.length) {
      throw new Error("أحد المعارض المختارة غير موجود");
    }
  }
  await prisma.$transaction([
    prisma.repRouteItem.deleteMany({ where: { routeId } }),
    prisma.repRouteItem.createMany({
      data: merchantIds.map((merchantId, index) => ({
        routeId,
        merchantId,
        orderIndex: index,
        note: items.find((i) => Number(i.merchantId) === merchantId)?.note || null,
      })),
    }),
  ]);
}

// معارض متاحة للاختيار في خط السير (للإدارة فقط).
repAdminRouter.get(
  "/route-merchants",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const search = String(req.query.search || "").trim();
      const take = Math.min(Number(req.query.limit) || 200, 500);
      const query = normalizeArabic(search);
      // نجلب كل المعارض ثم نفلتر في الذاكرة بالعربية الموحّدة، عشان البحث بالمنطقة
      // يشتغل حتى لو كانت الـ zone مسجّلة بصيغة مختلفة (ألف/تاء مربوطة/تشكيل).
      const all = await prisma.merchant.findMany({
        where: { status: { not: "DELETED" } },
        orderBy: { businessName: "asc" },
        take: 1000,
        select: {
          id: true,
          businessName: true,
          phone: true,
          city: true,
          address: true,
          status: true,
          latitude: true,
          longitude: true,
          assignedRepId: true,
          assignedRep: { select: { name: true } },
          zone: { select: { name: true, city: true } },
          subZone: { select: { name: true } },
        },
      });
      // لو المستخدم كتب حي/منطقة فرعية (زي فيصل)، نجيب معارض محافظتها كمان.
      const zoneRows = await prisma.zone.findMany({ select: { name: true, city: true } });
      const aliasCities = zoneRows
        .filter((z) => normalizeArabic(z.name).includes(query) || normalizeArabic(query).includes(normalizeArabic(z.name)))
        .map((z) => normalizeArabic(z.city))
        .filter(Boolean);
      const matches = (m: (typeof all)[number]) => {
        if (!query) return true;
        const hay = [m.businessName, m.phone, m.city, m.address, m.zone?.name, m.zone?.city, m.subZone?.name]
          .filter(Boolean)
          .map((v) => normalizeArabic(String(v)));
        if (hay.some((v) => v.includes(query))) return true;
        const merchantCity = normalizeArabic(`${m.city || ""} ${m.zone?.city || ""}`);
        return aliasCities.some((c) => merchantCity.includes(c));
      };
      const merchants = all.filter(matches).slice(0, take);
      // الاسم للعرض فقط؛ مصدر الحقيقة هو assignedRepId.
      return res.json({
        success: true,
        merchants: merchants.map((m: any) => ({
          id: m.id,
          businessName: m.businessName,
          phone: m.phone,
          city: m.city,
          address: m.address,
          status: m.status,
          latitude: m.latitude ?? null,
          longitude: m.longitude ?? null,
          assignedRepId: m.assignedRepId ?? null,
          assignedRepName: m.assignedRep?.name ?? null,
          zoneName: m.zone?.name || "",
          subZoneName: m.subZone?.name || "",
        })),
      });
    } catch (error: any) {
      console.error("repAdminRouter route-merchants error:", error);
      return res.status(500).json({ error: "فشل جلب المعارض" });
    }
  }
);

// خط مندوب واحد في يوم واحد (صف مستقل تماماً عن باقي المناديب).
repAdminRouter.get(
  "/routes",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const repId = Number(req.query.repId);
      if (!repId) return res.status(400).json({ error: "معرف المندوب مطلوب" });
      const date = isDateKey(req.query.date) ? req.query.date : routeDayKey();
      const route = await prisma.repRoute.findUnique({
        where: { repId_date: { repId, date } },
        include: routeInclude() as any,
      });
      return res.json({ success: true, date, route: route ? serializeRoute(route) : null });
    } catch (error: any) {
      console.error("repAdminRouter get route error:", error);
      return res.status(500).json({ error: "فشل جلب خط السير" });
    }
  }
);

// إنشاء/تحديث مسودة الخط. بعد النشر لازم إلغاء النشر أولاً.
repAdminRouter.post(
  "/routes",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const actorId = req.user?.id;
      if (!actorId) return res.status(401).json({ error: "غير مصرح" });
      const repId = Number(req.body?.repId);
      const date = isDateKey(req.body?.date) ? req.body.date : routeDayKey();
      if (!repId) return res.status(400).json({ error: "معرف المندوب مطلوب" });

      const rep = await prisma.staff.findUnique({ where: { id: repId }, select: { id: true, isActive: true } });
      if (!rep) return res.status(404).json({ error: "المندوب غير موجود" });

      const existing = await prisma.repRoute.findUnique({ where: { repId_date: { repId, date } } });
      if (existing && existing.status !== "DRAFT") {
        return res.status(409).json({ error: "الخط منشور حالياً؛ ألغِ النشر قبل التعديل" });
      }

      const title = req.body?.title != null ? String(req.body.title).trim() : null;
      const notes = req.body?.notes != null ? String(req.body.notes).trim() : null;
      const merchantIds: number[] = Array.isArray(req.body?.merchantIds) ? req.body.merchantIds : [];

      const route = existing
        ? await prisma.repRoute.update({
            where: { id: existing.id },
            data: { title, notes, updatedAt: new Date() },
          })
        : await prisma.repRoute.create({
            data: { repId, date, title, notes, createdById: actorId, status: "DRAFT" },
          });

      await replaceRouteItems(route.id, merchantIds.map((merchantId) => ({ merchantId })));
      const fresh = await prisma.repRoute.findUnique({
        where: { id: route.id },
        include: routeInclude() as any,
      });
      return res.json({ success: true, route: serializeRoute(fresh) });
    } catch (error: any) {
      console.error("repAdminRouter save route error:", error);
      return res.status(400).json({ error: error?.message || "فشل حفظ خط السير" });
    }
  }
);

// ترتيب/ملاحظات المسودة. الدفتر المنشور لا يُعدّل مباشرة.
repAdminRouter.put(
  "/routes/:id",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const route = await prisma.repRoute.findUnique({ where: { id } });
      if (!route) return res.status(404).json({ error: "خط السير غير موجود" });
      if (route.status !== "DRAFT") {
        return res.status(409).json({ error: "الخط منشور؛ ألغِ النشر قبل التعديل" });
      }

      const updateData: any = {};
      if (req.body?.title !== undefined) updateData.title = String(req.body.title).trim() || null;
      if (req.body?.notes !== undefined) updateData.notes = String(req.body.notes).trim() || null;
      await prisma.repRoute.update({ where: { id }, data: updateData });

      if (Array.isArray(req.body?.items)) {
        await replaceRouteItems(
          id,
          req.body.items.map((item: any) => ({
            merchantId: Number(item.merchantId),
            note: item.note != null ? String(item.note) : undefined,
          }))
        );
      }

      const fresh = await prisma.repRoute.findUnique({ where: { id }, include: routeInclude() as any });
      return res.json({ success: true, route: serializeRoute(fresh) });
    } catch (error: any) {
      console.error("repAdminRouter update route error:", error);
      return res.status(400).json({ error: error?.message || "فشل تعديل خط السير" });
    }
  }
);

// حذف المسودة فقط.
repAdminRouter.delete(
  "/routes/:id",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const route = await prisma.repRoute.findUnique({ where: { id } });
      if (!route) return res.status(404).json({ error: "خط السير غير موجود" });
      if (route.status !== "DRAFT") {
        return res.status(409).json({ error: "لا يمكن حذف خط منشور؛ ألغِ النشر أولاً" });
      }
      await prisma.repRoute.delete({ where: { id } });
      return res.json({ success: true, message: "تم حذف المسودة" });
    } catch (error: any) {
      console.error("repAdminRouter delete route error:", error);
      return res.status(500).json({ error: "فشل حذف خط السير" });
    }
  }
);

repAdminRouter.post(
  "/routes/:id/publish",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const route = await prisma.repRoute.findUnique({ where: { id }, include: { items: true } });
      if (!route) return res.status(404).json({ error: "خط السير غير موجود" });
      if (route.items.length === 0) {
        return res.status(400).json({ error: "لا يمكن نشر خط فارغ؛ أضف معارض أولاً" });
      }
      const updated = await prisma.repRoute.update({
        where: { id },
        data: { status: "PUBLISHED", publishedAt: new Date() },
      });
      return res.json({ success: true, route: updated });
    } catch (error: any) {
      console.error("repAdminRouter publish route error:", error);
      return res.status(500).json({ error: "فشل نشر خط السير" });
    }
  }
);

repAdminRouter.post(
  "/routes/:id/unpublish",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const updated = await prisma.repRoute.update({
        where: { id },
        data: { status: "DRAFT", publishedAt: null },
      });
      return res.json({ success: true, route: updated });
    } catch (error: any) {
      console.error("repAdminRouter unpublish route error:", error);
      return res.status(500).json({ error: "فشل إلغاء نشر خط السير" });
    }
  }
);

// نسخ خط يوم/مندوب آخر إلى المسودة الحالية.
repAdminRouter.post(
  "/routes/:id/clone",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const target = await prisma.repRoute.findUnique({ where: { id } });
      if (!target) return res.status(404).json({ error: "خط السير غير موجود" });
      if (target.status !== "DRAFT") {
        return res.status(409).json({ error: "الخط منشور؛ ألغِ النشر قبل النسخ" });
      }

      const sourceRepId = Number(req.body?.sourceRepId) || target.repId;
      const sourceDate = isDateKey(req.body?.sourceDate)
        ? req.body.sourceDate
        : previousDay(target.date);
      const source = await prisma.repRoute.findUnique({
        where: { repId_date: { repId: sourceRepId, date: sourceDate } },
        include: { items: { orderBy: { orderIndex: "asc" } } },
      });
      if (!source) {
        return res.status(404).json({ error: "لا يوجد خط سير مصدر في هذا اليوم للمندوب المحدد" });
      }

      await replaceRouteItems(
        id,
        source.items.map((item) => ({ merchantId: item.merchantId, note: item.note || undefined }))
      );
      const fresh = await prisma.repRoute.findUnique({ where: { id }, include: routeInclude() as any });
      return res.json({ success: true, route: serializeRoute(fresh) });
    } catch (error: any) {
      console.error("repAdminRouter clone route error:", error);
      return res.status(400).json({ error: error?.message || "فشل نسخ خط السير" });
    }
  }
);

// ═══════════════════════════════════════════════════════════════════════════
// مراجعة توريدات الكاش (CashHandover) وأوردرات الميدان (RepOrder) للإدارة
// ═══════════════════════════════════════════════════════════════════════════

repAdminRouter.get(
  "/cash-handovers",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const statusFilter = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : "";
      const where =
        statusFilter && ["PENDING_REVIEW", "APPROVED", "REJECTED"].includes(statusFilter)
          ? { status: statusFilter }
          : {};

      const [handovers, pendingCount] = await Promise.all([
        prisma.cashHandover.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take: 100,
          include: {
            rep: { select: { id: true, name: true, username: true, phone: true } },
            reviewedBy: { select: { id: true, name: true } },
          },
        }),
        prisma.cashHandover.count({ where: { status: "PENDING_REVIEW" } }),
      ]);

      return res.json({
        success: true,
        pendingCount,
        handovers: handovers.map((h) => ({
          id: h.id,
          repId: h.repId,
          rep: h.rep,
          amount: Number(h.amount),
          method: h.method,
          reference: h.reference,
          status: h.status,
          reviewNote: h.reviewNote || null,
          reviewedBy: h.reviewedBy || null,
          reviewedAt: h.reviewedAt ? h.reviewedAt.toISOString() : null,
          createdAt: h.createdAt.toISOString(),
        })),
      });
    } catch (error: any) {
      console.error("repAdminRouter get cash-handovers error:", error);
      return res.status(500).json({ error: "فشل جلب توريدات الكاش" });
    }
  }
);

repAdminRouter.post(
  "/cash-handovers/:id/review",
  authMiddleware,
  requireRole(["ADMIN"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "معرّف التوريد غير صالح" });
      }
      const decision = String(req.body?.decision || "").trim().toUpperCase();
      if (decision !== "APPROVE" && decision !== "REJECT") {
        return res.status(400).json({ error: "القرار يجب أن يكون APPROVE أو REJECT" });
      }
      const reviewNote = req.body?.note ? String(req.body.note).trim().slice(0, 300) : null;
      const nextStatus = decision === "APPROVE" ? "APPROVED" : "REJECTED";
      const actorId = req.user!.id;

      const updated = await prisma.$transaction(async (tx) => {
        const rows: any[] = await tx.$queryRaw`
          SELECT * FROM "cash_handovers" WHERE "id" = ${id} FOR UPDATE
        `;
        const current = rows[0];
        if (!current) throw new Error("طلب التوريد غير موجود");
        if (current.status !== "PENDING_REVIEW") {
          throw new Error("تمت مراجعة هذا التوريد مسبقاً");
        }

        const now = new Date();
        const saved = await tx.cashHandover.update({
          where: { id },
          data: {
            status: nextStatus,
            reviewedById: actorId,
            reviewedAt: now,
            reviewNote,
          },
          include: {
            rep: { select: { id: true, name: true, username: true, phone: true } },
            reviewedBy: { select: { id: true, name: true } },
          },
        });

        await tx.custodyAuditLog.create({
          data: {
            actorId,
            actorRole: req.user!.role,
            action: decision === "APPROVE" ? "CASH_HANDOVER_APPROVED" : "CASH_HANDOVER_REJECTED",
            entityType: "cash_handovers",
            entityId: id,
            beforeData: { status: current.status, amount: Number(current.amount) },
            afterData: { status: nextStatus, reviewNote, reviewedAt: now.toISOString() },
          },
        });

        return saved;
      });

      return res.json({
        success: true,
        handover: {
          id: updated.id,
          repId: updated.repId,
          rep: updated.rep,
          amount: Number(updated.amount),
          method: updated.method,
          reference: updated.reference,
          status: updated.status,
          reviewNote: updated.reviewNote || null,
          reviewedBy: updated.reviewedBy || null,
          reviewedAt: updated.reviewedAt ? updated.reviewedAt.toISOString() : null,
          createdAt: updated.createdAt.toISOString(),
        },
      });
    } catch (error: any) {
      return res.status(400).json({ error: error?.message || "تعذر مراجعة طلب التوريد" });
    }
  }
);

repAdminRouter.get(
  "/rep-orders",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const statusFilter = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : "";
      const where =
        statusFilter && ["PENDING", "COMPLETED"].includes(statusFilter)
          ? { status: statusFilter }
          : {};

      const orders = await prisma.repOrder.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take: 150,
        include: {
          rep: { select: { id: true, name: true, phone: true } },
          merchant: { select: { id: true, businessName: true, phone: true, subZone: { select: { name: true } } } },
        },
      });

      return res.json({
        success: true,
        orders: orders.map((o) => ({
          id: o.id,
          clientId: o.clientId,
          orderDate: o.orderDate,
          amount: Number(o.amount),
          itemsText: o.itemsText || "",
          status: o.status,
          gpsVerified: o.gpsVerified,
          createdAt: o.createdAt.toISOString(),
          rep: o.rep,
          merchant: {
            id: o.merchant.id,
            businessName: o.merchant.businessName,
            phone: o.merchant.phone,
            subZoneName: o.merchant.subZone?.name || "",
          },
        })),
      });
    } catch (error: any) {
      console.error("repAdminRouter get rep-orders error:", error);
      return res.status(500).json({ error: "فشل جلب أوردرات المناديب" });
    }
  }
);

repAdminRouter.patch(
  "/rep-orders/:id/status",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: "معرّف الأوردر غير صالح" });
      }
      const status = String(req.body?.status || "").trim().toUpperCase();
      if (status !== "PENDING" && status !== "COMPLETED") {
        return res.status(400).json({ error: "الحالة يجب أن تكون PENDING أو COMPLETED" });
      }

      const existing = await prisma.repOrder.findUnique({ where: { id } });
      if (!existing) return res.status(404).json({ error: "الأوردر غير موجود" });

      const updated = await prisma.repOrder.update({
        where: { id },
        data: { status },
      });

      return res.json({ success: true, order: updated });
    } catch (error: any) {
      console.error("repAdminRouter update rep-order status error:", error);
      return res.status(500).json({ error: "تعذر تحديث حالة الأوردر" });
    }
  }
);


// ADMIN-only: delete a visit (for test/erroneous records). Does not touch stock/custody.
repAdminRouter.delete(
  "/visits/:id",
  authMiddleware,
  requireRole(["ADMIN"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "معرّف الزيارة غير صالح" });
      const existing = await prisma.visit.findUnique({ where: { id }, include: { merchant: { select: { businessName: true } }, rep: { select: { name: true } } } });
      if (!existing) return res.status(404).json({ error: "الزيارة غير موجودة" });
      await prisma.visit.delete({ where: { id } });
      try {
        await prisma.auditLog.create({ data: { action: "DELETE_VISIT", entityType: "visit", entityId: id, performedById: req.user?.id ?? null, details: { clientId: existing.clientId, merchant: existing.merchant?.businessName, rep: existing.rep?.name } } });
      } catch {}
      return res.json({ success: true });
    } catch (error: any) {
      console.error("repAdminRouter delete visit error:", error);
      return res.status(500).json({ error: "تعذر حذف الزيارة" });
    }
  }
);

// ADMIN-only: safe cleanup for test/experimental data. Requires explicit confirm.
repAdminRouter.post(
  "/maintenance/cleanup",
  authMiddleware,
  requireRole(["ADMIN"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const confirm = String(req.body?.confirm || "");
      if (confirm !== "CLEANUP_TEST_DATA") {
        return res.status(400).json({ error: "أرسل confirm=CLEANUP_TEST_DATA للتأكيد" });
      }
      const targets = req.body?.targets && typeof req.body.targets === "object" ? req.body.targets : {};
      const result: Record<string, any> = {};

      if (targets.expiredBotSessions === true) {
        const r = await (prisma as any).botSessionState.deleteMany({ where: { expiresAt: { lte: new Date() } } });
        result.expiredBotSessions = r.count;
      }

      if (targets.testVisits === true) {
        // only clearly marked test visits
        const testVisits = await prisma.visit.findMany({
          where: { OR: [
            { clientId: { startsWith: "__" } },
            { merchant: { is: { businessName: { startsWith: "__" } } } },
            { rep: { is: { name: { startsWith: "__" } } } },
          ] },
          select: { id: true },
        });
        const ids = testVisits.map(v => v.id);
        if (ids.length) await prisma.visit.deleteMany({ where: { id: { in: ids } } });
        result.testVisits = ids.length;
      }

      if (targets.testCustodyLoads === true) {
        // SAFE ONLY: pending/unconfirmed loads with NO ledger movements and test-marked rep name
        const candidates = await prisma.repLoad.findMany({
          where: { rep: { is: { name: { startsWith: "__" } } } },
          select: { id: true, status: true },
        });
        const deletable: any[] = [];
        for (const c of candidates) {
          const moves = await prisma.custodyLedger.count({ where: { loadId: c.id } });
          if (moves === 0 && String(c.status || "").toLowerCase() !== "confirmed") deletable.push(c);
        }
        let deleted = 0;
        let skipped = 0;
        for (const load of deletable) {
          try {
            await prisma.repLoad.delete({ where: { id: load.id } });
            deleted++;
          } catch (e) {
            skipped++;
          }
        }
        result.testCustodyLoads = { deleted, skipped: (candidates.length - deletable.length) + skipped, candidates: candidates.length };
      }

      try {
        await prisma.auditLog.create({ data: { action: "ADMIN_MAINTENANCE_CLEANUP", entityType: "maintenance", entityId: 0, performedById: req.user?.id ?? null, details: { targets, result } } });
      } catch {}

      return res.json({ success: true, result });
    } catch (error: any) {
      console.error("repAdminRouter maintenance cleanup error:", error);
      return res.status(500).json({ error: "تعذر تنفيذ التنظيف" });
    }
  }
);
