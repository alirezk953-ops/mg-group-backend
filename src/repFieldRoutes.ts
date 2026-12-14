import { Router, type Request, type Response, type NextFunction } from "express";
import { authMiddleware, requireRole, isFieldRep, type AuthenticatedRequest } from "./authMiddleware";
import prisma from "./prisma";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { getCapturedWhatsAppLocations } from "./whatsappService";
import { resolveServedAreaFromCoords, resolveServedAreaFromText } from "./serviceAreas";

/**
 * المرحلة الأولى من نظام المندوب الميداني.
 * كل البيانات هنا مملوكة للسيرفر: التاريخ/الوقت من الخادم، الإحداثيات
 * تُفحص مقابل نطاق المندوب المضبوط إدارياً، وClientId يمنع تكرار الإرسال.
 */

const router = Router();
router.use(authMiddleware, requireRole(["DELIVERY", "ADMIN"]));
// السائقون (DRIVER) لا يستخدمون صفحة المندوب الميداني — نمنع وصولهم مبكراً.
router.use((req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  if (req.user?.role === "DELIVERY" && req.user.staffType !== "REP") {
    return res.status(403).json({ error: "هذا الحساب مخصص للسواقين؛ صفحة المندوب الميداني للمندوبين فقط" });
  }
  return next();
});

const OUTCOMES = ["ORDER_PLACED", "INTERESTED", "SHOP_CLOSED", "NOT_INTERESTED", "FOLLOW_UP"] as const;
const UPLOADS_ROOT = path.resolve(process.env.UPLOADS_DIR || path.join(process.cwd(), "uploads"));
const VISIT_UPLOAD_DIR = path.join(UPLOADS_ROOT, "visits");
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export type RepConfig = {
  id: number;
  name: string;
  username: string;
  role: string;
  staffType: "REP" | "DRIVER";
  phone: string | null;
  isActive: boolean;
  allowedGpsRadiusMeters: number;
  maxCustodyLimit: number;
  assignedZones: string | null;
  assignedGovernorates: string | null;
  deliveryZones: string | null;
};

/** يوم العمل حسب توقيت القاهرة، وليس توقيت UTC أو جهاز المندوب. */
function dayKey(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

type GpsFix = { latitude: number; longitude: number; accuracy: number; capturedAt: Date };

/**
 * إحداثيات العميل لا تُوسم "موثقة" لمجرد أنها رقمين. لازم دقة مقبولة،
 * وطابع زمني حديث، وحدود مصر الجغرافية. أي نقص = غير موثق ويُرفض.
 */
type GpsCheck = { fix: GpsFix | null; reason?: string };

/**
 * نفس فحوصات GPS الأمنية، لكنها ترجّع سبب الرفض باللغة العربية عشان المندوب
 * يعرف يعمل إيه بدل ما يواجه رسالة عامة ويتخبط.
 */
function checkGps(payload: unknown): GpsCheck {
  const body = payload as Record<string, unknown> | null | undefined;
  const latitude = toNumber(body?.latitude ?? body?.lat);
  const longitude = toNumber(body?.longitude ?? body?.lng);
  const accuracy = toNumber(body?.accuracy);
  const rawTime = body?.timestamp ?? body?.capturedAt;
  if (latitude === null || longitude === null || accuracy === null || !rawTime) {
    return { fix: null, reason: "البيانات ناقصة — افتح السماحية للموقع وأعد المحاولة" };
  }
  const capturedAt = new Date(String(rawTime));
  if (!Number.isFinite(capturedAt.getTime())) {
    return { fix: null, reason: "طابع الوقت غير صالح — أعد المحاولة" };
  }
  const ageMs = Math.abs(Date.now() - capturedAt.getTime());
  if (ageMs > 10 * 60 * 1000) {
    return { fix: null, reason: `التوقيت قديم (${Math.round(ageMs / 60000)} دقيقة) — أعد فتح الصفحة` };
  }
  if (accuracy < 0 || accuracy > 150) {
    return { fix: null, reason: `دقة الموقع ${Math.round(accuracy)} متر — الحد 150 متر. تحرك لمكان مفتوح أو قرب نافذة` };
  }
  if (latitude < 21 || latitude > 32 || longitude < 24 || longitude > 37) {
    return { fix: null, reason: "الإحداثيات خارج النطاق الجغرافي المسموح" };
  }
  return { fix: { latitude, longitude, accuracy, capturedAt } };
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "visit-photo.jpg";
}

function persistVisitPhoto(raw: unknown, repId: number, clientId: string): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;
  if (/^\/uploads\/visits\/[a-zA-Z0-9._-]+$/.test(value)) return value;

  const match = value.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return null;
  const mime = match[1];
  const buffer = Buffer.from(match[2], "base64");
  if (!buffer.length || buffer.length > MAX_PHOTO_BYTES) {
    throw new Error("صورة الزيارة كبيرة جداً (الحد الأقصى 5MB)");
  }

  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  fs.mkdirSync(VISIT_UPLOAD_DIR, { recursive: true });
  const name = sanitizeFilename(`${Date.now()}-${repId}-${clientId}-${crypto.randomBytes(4).toString("hex")}.${ext}`);
  fs.writeFileSync(path.join(VISIT_UPLOAD_DIR, name), buffer);
  return `/uploads/visits/${name}`;
}

function invalidGps(res: Response, reason?: string) {
  return res.status(400).json({
    error: `موقع GPS غير صالح أو قديم — ${reason || "افتح السماحية وأعد المحاولة"}`,
  });
}

/** نطاق يوم القاهرة بالتوقيت العالمي (الفرق 2 أو 3 ساعات حسب التوقيت الصيفي). */
function cairoDayRange(date: string) {
  const midnightUtc = Date.parse(`${date}T00:00:00Z`);
  return {
    gte: new Date(midnightUtc - 3 * 3600_000),
    lt: new Date(midnightUtc + 22 * 3600_000),
  };
}

/**
 * المندوب يرى كل الوكيشنات لما تكون مناطقه غير مضبوطة (السوق والسواق في نفس العربية).
 * لو الإدارة ضبطت مناطق صريحة، هنا يُطبَّق فلتر المنطقة العادي.
 */
function isMerchantVisible(merchant: any, rep: RepConfig): boolean {
  if (merchant.status === "DELETED") return false;
  const zones = String(rep.assignedZones || rep.deliveryZones || "")
    .split(/[،,]/)
    .map((z) => z.trim())
    .filter(Boolean);
  // مفيش مناطق ثابتة = كل المعارض/اللوكيشنات ظاهرة للسوق والسواق
  if (zones.length === 0) return true;
  if (merchant.assignedRepId !== null && merchant.assignedRepId !== undefined) {
    return merchant.assignedRepId === rep.id;
  }
  const haystack = [merchant.city, merchant.address, merchant.zone?.name, merchant.subZone?.name]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return zones.some((zone) => haystack.includes(zone.toLowerCase()));
}

function serializeMerchant(merchant: any, orderCount = 0) {
  const last = merchant.visits?.[0];
  return {
    id: String(merchant.id),
    serverId: merchant.id,
    businessName: merchant.businessName,
    ownerName: merchant.ownerName || "",
    phone: merchant.phone,
    whatsappPhone: merchant.whatsappPhone || undefined,
    city: merchant.city || "",
    zoneName: merchant.zone?.name || "",
    subZoneName: merchant.subZone?.name || "",
    address: merchant.address || "",
    latitude: merchant.latitude ?? null,
    longitude: merchant.longitude ?? null,
    geofenceRadiusM: merchant.geofenceRadiusM ?? 100,
    status: merchant.status,
    source: merchant.source,
    isWhatsAppLead: merchant.status === "WHATSAPP_LEAD" || merchant.source === "WHATSAPP",
    lastVisitDate: last?.visitedAt ? new Date(last.visitedAt).toISOString() : undefined,
    totalOrdersCount: orderCount,
    totalSpent: 0,
    customFieldValues: merchant.customFieldValues ?? {},
    visits: [],
    createdAt: merchant.createdAt.toISOString(),
  };
}

function serializeVisit(visit: any) {
  return {
    id: String(visit.id),
    clientId: visit.clientId,
    merchantId: String(visit.merchantId),
    merchantName: visit.merchant?.businessName,
    merchantServerId: visit.merchantId,
    repId: visit.repId,
    status: visit.status || "COMPLETED",
    outcome: visit.outcome,
    notes: visit.notes || "",
    orderAmount: visit.orderAmount ?? undefined,
    gpsVerified: visit.gpsVerified,
    checkInAt: visit.checkInAt ? visit.checkInAt.toISOString() : undefined,
    checkOutAt: visit.checkOutAt ? visit.checkOutAt.toISOString() : undefined,
    checkInAccuracyM: visit.checkInAccuracyM ?? undefined,
    checkOutAccuracyM: visit.checkOutAccuracyM ?? undefined,
    distanceM: visit.distanceM ?? undefined,
    nextVisitAt: visit.nextVisitAt ? visit.nextVisitAt.toISOString() : undefined,
    photoUrl: visit.photoUrl || undefined,
    signatureUrl: visit.signatureUrl || undefined,
    visitedAt: visit.visitedAt.toISOString(),
    timestamp: new Date(visit.visitedAt).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" }),
  };
}

export async function loadRepConfigById(id: number): Promise<RepConfig | null> {
  const rep = await prisma.staff.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      username: true,
      role: true,
      staffType: true,
      phone: true,
      isActive: true,
      allowedGpsRadiusMeters: true,
      maxCustodyLimit: true,
      assignedZones: true,
      assignedGovernorates: true,
      deliveryZones: true,
    },
  });
  return rep && rep.isActive && rep.staffType === "REP"
    ? ({ ...rep, staffType: rep.staffType as "REP" | "DRIVER" } as RepConfig)
    : null;
}

/**
 * معاينة الأدمن: يقرأ بيانات المندوب المحدد عبر ترويسة خاصة، ويمنع الكتابة تماماً.
 * الترويسة تُقبل من ADMIN فقط؛ المندوب العادي لا يستطيع تغيير هويته بها.
 */
export function previewRepIdFromRequest(req: AuthenticatedRequest): number | null {
  if (req.user?.role !== "ADMIN") return null;
  const raw = req.headers["x-preview-rep-id"];
  const value = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(value) && value > 0 ? value : null;
}

async function getRepConfig(req: AuthenticatedRequest): Promise<RepConfig | null> {
  const previewId = previewRepIdFromRequest(req);
  if (previewId !== null) {
    if (req.method !== "GET" && req.method !== "HEAD") return null;
    const previewRep = await loadRepConfigById(previewId);
    return previewRep?.role === "DELIVERY" ? previewRep : null;
  }
  if (!req.user?.id) return null;
  return loadRepConfigById(req.user.id);
}

/** هوية المندوب كما تظهر في تطبيق الميدان؛ تُستخدم أيضاً في معاينة الأدمن. */
export function serializeRepIdentity(rep: RepConfig) {
  return { user: rep, config: rep };
}

function denyInactive(res: Response) {
  return res.status(403).json({ error: "حساب المندوب غير نشط، راجع الإدارة" });
}

/** هوية المندوب وإعداداته من قاعدة البيانات وليس من JWT أو localStorage. */
router.get("/me", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);
  return res.json(serializeRepIdentity(rep));
});

/**
 * self-service: المندوب يغيّر اسمه / رمز الدخول (PIN) / телефон himself.
 * يجب تقديم رمز الدخول الحالي للتحقق. تغيير PIN/الاسم يُبطل الجلسات (tokenVersion++).
 */
router.put(
  "/profile",
  authMiddleware,
  requireRole(["DELIVERY", "ADMIN"]),
  async (req: AuthenticatedRequest, res: Response) => {
    try {
      const rep = await prisma.staff.findUnique({
        where: { id: req.user!.id },
        select: { id: true, pin: true, isActive: true, role: true },
      });
      if (!rep || !rep.isActive) return denyInactive(res);

      const currentPin = String(req.body?.currentPin ?? "").trim();
      if (!currentPin) return res.status(400).json({ error: "أدخل رمز الدخول الحالي للتحقق" });

      const isMatch = await bcrypt.compare(currentPin, rep.pin);
      if (!isMatch) return res.status(403).json({ error: "رمز الدخول الحالي غير صحيح" });

      const data: Record<string, unknown> = {};
      const newName = req.body?.name !== undefined ? String(req.body.name).trim() : undefined;
      if (newName !== undefined) {
        if (!newName) return res.status(400).json({ error: "الاسم لا يمكن أن يكون فارغاً" });
        data.name = newName;
      }

      const newPhone = req.body?.phone !== undefined ? String(req.body.phone).trim() : undefined;
      if (newPhone !== undefined) {
        data.phone = newPhone || null;
      }

      const newPin = req.body?.newPin !== undefined ? String(req.body.newPin).trim() : undefined;
      if (newPin !== undefined && newPin) {
        if (newPin.length < 4 || newPin.length > 128) {
          return res.status(400).json({ error: "رمز الدخول الجديد يجب أن يكون 4 أحرف على الأقل" });
        }
        data.pin = await bcrypt.hash(newPin, 12);
      }

      if (Object.keys(data).length === 0) {
        return res.status(400).json({ error: "لا توجد تغييرات" });
      }

      // invalidate sessions if pin or name changed
      if (data.pin || data.name) {
        data.tokenVersion = { increment: 1 };
      }

      const updated = await prisma.staff.update({
        where: { id: rep.id },
        data,
        select: { id: true, username: true, name: true, role: true, phone: true },
      });

      return res.json({ success: true, user: updated });
    } catch (err: any) {
      console.error("rep profile update error:", err);
      return res.status(500).json({ error: "فشل تحديث الملف الشخصي" });
    }
  }
);

/** بداية اليوم: مرة واحدة لكل يوم، وID ثابت للطلبات المتكررة. */
router.post("/attendance/start", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);

  const date = dayKey();
  const existing = await prisma.repAttendance.findUnique({ where: { repId_date: { repId: rep.id, date } } });
  if (existing?.startAt) return res.json(existing);

  const { fix, reason } = checkGps(req.body);
  if (!fix) return invalidGps(res, reason);

  const data = {
    startAt: new Date(),
    startLat: fix.latitude,
    startLng: fix.longitude,
    startAccuracy: fix.accuracy,
  };
  const attendance = existing
    ? await prisma.repAttendance.update({ where: { repId_date: { repId: rep.id, date } }, data })
    : await prisma.repAttendance.create({ data: { repId: rep.id, date, ...data } });
  return res.json(attendance);
});

router.post("/attendance/end", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);

  const date = dayKey();
  const attendance = await prisma.repAttendance.findUnique({ where: { repId_date: { repId: rep.id, date } } });
  if (!attendance?.startAt) {
    return res.status(400).json({ error: "لم تسجّل بداية اليوم بعد" });
  }
  if (attendance.endAt) return res.json(attendance);

  const { fix, reason } = checkGps(req.body);
  if (!fix) return invalidGps(res, reason);

  const updated = await prisma.repAttendance.update({
    where: { repId_date: { repId: rep.id, date } },
    data: {
      endAt: new Date(),
      endLat: fix.latitude,
      endLng: fix.longitude,
      status: "COMPLETED",
    },
  });
  return res.json(updated);
});

/** شاشة "يومي": أرقام حقيقية من السيرفر. تُستخدم أيضاً في معاينة الأدمن. */
export async function buildRepTodaySnapshot(rep: RepConfig) {
  const date = dayKey();

  const dayRange = cairoDayRange(date);
  const [attendance, visits, merchantRows, orderGroups, routeRow, custodySales, repOrdersAll] = await Promise.all([
    prisma.repAttendance.findUnique({ where: { repId_date: { repId: rep.id, date } } }),
    prisma.visit.findMany({
      where: { repId: rep.id, visitDate: date },
      orderBy: { visitedAt: "desc" },
      include: { merchant: { select: { businessName: true } } },
    }),
    prisma.merchant.findMany({
      where: { status: { not: "DELETED" }, OR: [{ assignedRepId: rep.id }, { assignedRepId: null }] },
      include: {
        zone: { select: { name: true, city: true } },
        subZone: { select: { name: true } },
        visits: { where: { repId: rep.id }, orderBy: { visitedAt: "desc" }, take: 1 },
      },
      take: 500,
    }),
    prisma.visit.groupBy({
      by: ["merchantId"],
      where: { repId: rep.id, outcome: "ORDER_PLACED" },
      _count: { _all: true },
    }),
    prisma.repRoute.findUnique({
      where: { repId_date: { repId: rep.id, date } },
      include: {
        items: {
          orderBy: { orderIndex: "asc" },
          include: {
            merchant: {
              include: {
                zone: { select: { name: true, city: true } },
                subZone: { select: { name: true } },
                visits: { where: { repId: rep.id }, orderBy: { visitedAt: "desc" }, take: 1 },
              },
            },
          },
        },
      },
    }),
    // التحصيل الحقيقي من دفتر العهدة فقط، مش من رقم كتبه المندوب في الزيارة.
    prisma.custodyLedger.findMany({
      where: { repId: rep.id, movementType: "sale", serverCreatedAt: dayRange },
      select: { quantity: true, executedPrice: true, priceAtIssue: true },
    }),
    prisma.repOrder.findMany({
      where: { repId: rep.id, orderDate: date },
      select: { status: true },
    }),
  ]);

  const visible = merchantRows.filter((m) => isMerchantVisible(m, rep));
  const publishedRoute = routeRow?.status === "PUBLISHED" ? routeRow : null;
  // الخط المنشور هو مصدر الحقيقة لترتيب زيارات اليوم، وإلا نرجع للمعارض المتاحة.
  const todayMerchants = publishedRoute ? publishedRoute.items.map((item) => item.merchant) : visible;
  const visitedIds = new Set(visits.map((v) => v.merchantId));
  const orders = visits.filter((v) => v.outcome === "ORDER_PLACED");
  const orderCounts = new Map(orderGroups.map((g) => [g.merchantId, g._count._all]));
  // الخط المنشور يُرسل كاملاً بترتيب الإدارة؛ تطبيق المندوب لا يخترع ترتيباً بديلاً.
  const routeMerchants = publishedRoute
    ? publishedRoute.items.map((item: any) =>
        serializeMerchant(item.merchant, orderCounts.get(item.merchantId) || 0)
      )
    : [];

  return {
    date,
    attendance: attendance ?? null,
    route: publishedRoute
      ? {
          id: publishedRoute.id,
          title: publishedRoute.title || "",
          status: publishedRoute.status,
          publishedAt: publishedRoute.publishedAt ? publishedRoute.publishedAt.toISOString() : null,
          total: publishedRoute.items.length,
        }
      : null,
    stats: {
      visits: visits.length,
      orders: orders.length,
      repOrdersTotal: repOrdersAll.length,
      repOrdersPending: repOrdersAll.filter((o) => o.status !== "COMPLETED").length,
      collection: custodySales.reduce(
        (sum, entry) => sum + (entry.executedPrice ?? entry.priceAtIssue ?? 0) * entry.quantity,
        0
      ),
      merchants: todayMerchants.length,
      pending: todayMerchants.filter((m) => !visitedIds.has(m.id)).length,
    },
    visits: visits.map(serializeVisit),
    routeMerchants,
    dueMerchants: todayMerchants
      .filter((m) => !visitedIds.has(m.id))
      .slice(0, 8)
      .map((m) => serializeMerchant(m, orderCounts.get(m.id) || 0)),
  };
}

router.get("/today", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);
  return res.json(await buildRepTodaySnapshot(rep));
});

router.get("/merchants", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);

  const search = String(req.query.search || "").trim().toLowerCase();
  const status = String(req.query.status || "").trim();
  const take = Math.min(Number(req.query.limit) || 300, 500);

  const rows = await prisma.merchant.findMany({
    where: { status: { not: "DELETED" }, OR: [{ assignedRepId: rep.id }, { assignedRepId: null }] },
    include: {
      zone: { select: { name: true, city: true } },
      subZone: { select: { name: true } },
      visits: { where: { repId: rep.id }, orderBy: { visitedAt: "desc" }, take: 1 },
    },
    orderBy: { createdAt: "desc" },
    take,
  });

  const orderGroups = await prisma.visit.groupBy({
    by: ["merchantId"],
    where: { repId: rep.id, outcome: "ORDER_PLACED" },
    _count: { _all: true },
  });
  const orderCounts = new Map(orderGroups.map((g) => [g.merchantId, g._count._all]));

  const merchants = rows
    .filter((m) => isMerchantVisible(m, rep))
    .filter((m) => !status || m.status === status)
    .filter((m) => {
      if (!search) return true;
      return [m.businessName, m.ownerName, m.phone, m.address, m.zone?.name]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(search);
    })
    .map((m) => serializeMerchant(m, orderCounts.get(m.id) || 0));

  return res.json({ merchants, zones: Array.from(new Set(merchants.map((m) => m.zoneName).filter(Boolean))) });
});

/** مناطق المعارض من الداتابيز — مش من localStorage بتاع جهاز المندوب. */
router.get("/zones", async (_req: AuthenticatedRequest, res: Response) => {
  const rows = await prisma.zone.findMany({
    include: { subZones: { orderBy: { name: "asc" } } },
    orderBy: { name: "asc" },
  });
  return res.json({
    zones: rows.map((z) => ({
      id: String(z.id),
      name: z.name,
      city: z.city,
      subZones: z.subZones.map((s) => ({ id: String(s.id), name: s.name, zoneId: String(z.id) })),
    })),
  });
});

/** معرض جديد من المندوب يبقى Lead لحد مراجعة الإدارة. */
router.post("/merchants", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);

  const businessName = String(req.body?.businessName || "").trim();
  const phone = String(req.body?.phone || "").trim();
  if (!businessName || !phone) {
    return res.status(400).json({ error: "اسم المعرض ورقم الهاتف مطلوبان" });
  }

  const latitude = toNumber(req.body?.latitude);
  const longitude = toNumber(req.body?.longitude);

  const byPhone = await prisma.merchant.findUnique({ where: { phone } });
  if (byPhone) {
    return res.status(409).json({ error: "رقم الهاتف مسجّل بالفعل", merchant: serializeMerchant(byPhone) });
  }

  if ((latitude === null) !== (longitude === null)) {
    return res.status(400).json({ error: "أدخل خط العرض وخط الطول معاً، أو اتركهما فارغين" });
  }

  if (latitude !== null && longitude !== null) {
    if (
      (latitude === 0 && longitude === 0) ||
      latitude < 21 ||
      latitude > 32 ||
      longitude < 24 ||
      longitude > 37
    ) {
      return res.status(400).json({ error: "إحداثيات غير صالحة؛ الموقع الحقيقي داخل مصر فقط" });
    }
    const nearby = await prisma.merchant.findMany({
      where: { latitude: { not: null }, longitude: { not: null } },
      select: { id: true, businessName: true, latitude: true, longitude: true },
      take: 500,
    });
    const duplicate = nearby.find(
      (m) => m.latitude !== null && m.longitude !== null && haversineMeters(latitude, longitude, m.latitude, m.longitude) <= 75
    );
    if (duplicate) {
      return res.status(409).json({ error: `يوجد معرض قريب جداً بهذا الموقع: ${duplicate.businessName}` });
    }
  }

  try {
    const created = await prisma.merchant.create({
      data: {
        businessName,
        ownerName: req.body?.ownerName ? String(req.body.ownerName).trim() : null,
        phone,
        whatsappPhone: req.body?.whatsappPhone ? String(req.body.whatsappPhone).trim() : null,
        city: req.body?.city ? String(req.body.city).trim() : null,
        address: req.body?.address ? String(req.body.address).trim() : null,
        latitude,
        longitude,
        status: "LEAD_PENDING_REVIEW",
        source: req.body?.source === "WHATSAPP" ? "WHATSAPP" : "MANUAL",
        notes: req.body?.notes ? String(req.body.notes).trim() : null,
        customFieldValues: (req.body?.customFieldValues ?? {}) as any,
        assignedRepId: rep.id,
        createdByRepId: rep.id,
      },
      include: { zone: true, subZone: true },
    });
    return res.status(201).json(serializeMerchant(created));
  } catch (error: any) {
    if (error?.code === "P2002") {
      return res.status(409).json({ error: "رقم الهاتف مسجّل بالفعل" });
    }
    throw error;
  }
});

/** تنظيف قيم الحقول المخصصة للمعرض قبل الحفظ في JSON بالـ DB. */
export function sanitizeCustomFieldValues(raw: unknown): Record<string, string | number | boolean> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const clean: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = String(k || "").trim().slice(0, 64);
    if (!key) continue;
    if (typeof v === "string") {
      const val = v.trim().slice(0, 300);
      if (val !== "") clean[key] = val;
    } else if (typeof v === "number" && Number.isFinite(v)) {
      clean[key] = v;
    } else if (typeof v === "boolean") {
      clean[key] = v;
    }
  }
  return clean;
}

/** تحويل لوكيشنات واتساب إلى Leads في الداتابيز (مشتركة بين المندوب والإدارة). */
export async function syncWhatsappLocationsToDb(createdByRepId: number | null = null) {
  const locations = getCapturedWhatsAppLocations();
  let created = 0;
  let skipped = 0;

  for (const loc of locations) {
    const rawPhone = String((loc as any).senderPhone || "").trim();
    const digits = rawPhone.replace(/\D/g, "");
    // رقم مصري صحيح فقط: 01xxxxxxxxx أو 201xxxxxxxxx. أي LID/Group ID يتجاهل.
    const phone = /^01\d{9}$/.test(digits)
      ? digits
      : /^201\d{9}$/.test(digits)
        ? `0${digits.slice(2)}`
        : "";
    const latitude = toNumber((loc as any).latitude);
    const longitude = toNumber((loc as any).longitude);

    // رقم وهمي أو موقع وهمي/خارج مصر = Lead غير قابل للتحقق؛ لا نستوردهم.
    if (
      !phone ||
      phone === "01000000000" ||
      latitude === null ||
      longitude === null ||
      (latitude === 0 && longitude === 0) ||
      latitude < 21 ||
      latitude > 32 ||
      longitude < 24 ||
      longitude > 37
    ) {
      skipped++;
      continue;
    }

    if (await prisma.merchant.findUnique({ where: { phone } })) {
      skipped++;
      continue;
    }

    // المحافظة تُكتشف من الإحداثيات أولاً (النص احتياطي)، ثم تُربط بسجل Zone حقيقي
    const area =
      resolveServedAreaFromCoords(latitude, longitude) ||
      resolveServedAreaFromText(`${(loc as any).name || ""} ${(loc as any).address || ""}`);
    const areaZone = area
      ? await prisma.zone.findFirst({ where: { name: area.name, city: area.name } })
      : null;
    const city =
      area?.name ||
      ((loc as any).city && (loc as any).city !== "غير محدد" ? String((loc as any).city) : null);

    const nearby = await prisma.merchant.findMany({
      where: { latitude: { not: null }, longitude: { not: null } },
      select: { latitude: true, longitude: true },
      take: 500,
    });
    if (
      nearby.some(
        (m) =>
          m.latitude !== null &&
          m.longitude !== null &&
          haversineMeters(latitude, longitude, m.latitude, m.longitude) <= 75
      )
    ) {
      skipped++;
      continue;
    }

    try {
      await prisma.merchant.create({
        data: {
          businessName:
            String((loc as any).name || "").trim() || `معرض وارد واتساب #${created + 1}`,
          ownerName: (loc as any).senderName ? String((loc as any).senderName).trim() : null,
          phone,
          whatsappPhone: phone,
          city,
          zoneId: areaZone?.id ?? null,
          address:
            (loc as any).address ||
            `موقع GPS: ${latitude.toFixed(5)}, ${longitude.toFixed(5)}`,
          latitude,
          longitude,
          status: "WHATSAPP_LEAD",
          source: "WHATSAPP",
          notes: (loc as any).comment ? String((loc as any).comment).trim() : null,
          createdByRepId,
        },
      });
      created++;
    } catch (error: any) {
      if (error?.code === "P2002") skipped++;
      else throw error;
    }
  }

  return { created, skipped, total: locations.length };
}

/** تحويل لوكيشنات واتساب إلى Leads في الداتابيز (بدل localStorage في المتصفح). */
router.post("/merchants/sync-whatsapp", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);
  return res.json(await syncWhatsappLocationsToDb(rep.id));
});

function visitDistanceLimit(merchant: any, rep: RepConfig): number {
  const configured = Number(merchant.geofenceRadiusM);
  return Number.isFinite(configured) && configured >= 25 && configured <= 2000 ? configured : rep.allowedGpsRadiusMeters;
}

function checkMerchantDistance(merchant: any, fix: GpsFix, rep: RepConfig) {
  if (merchant.latitude === null || merchant.longitude === null) return null;
  const distance = haversineMeters(fix.latitude, fix.longitude, merchant.latitude, merchant.longitude);
  return { distance, limit: visitDistanceLimit(merchant, rep) };
}

router.post("/visits/check-in", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);
  const clientId = String(req.body?.clientId || "").trim();
  const merchantId = Number(req.body?.merchantId);
  if (!clientId || !Number.isInteger(merchantId) || merchantId <= 0) return res.status(400).json({ error: "معرّف العملية والمعرض مطلوبان" });
  const existing = await prisma.visit.findFirst({ where: { clientId, repId: rep.id } });
  if (existing) return res.json(serializeVisit(existing));
  const merchant = await prisma.merchant.findUnique({ where: { id: merchantId }, include: { zone: true, subZone: true } });
  if (!merchant) return res.status(404).json({ error: "المعرض غير موجود" });
  if (!isMerchantVisible(merchant, rep)) return res.status(403).json({ error: "هذا المعرض خارج نطاقك" });
  const active = await prisma.visit.findFirst({ where: { repId: rep.id, status: "IN_PROGRESS" } });
  if (active) return res.status(409).json({ error: "لديك زيارة مفتوحة بالفعل — أغلقها أولاً", visit: serializeVisit(active) });
  const { fix, reason } = checkGps(req.body?.gps ?? req.body);
  if (!fix) return invalidGps(res, reason);
  const check = checkMerchantDistance(merchant, fix, rep);
  if (check && check.distance > check.limit) return res.status(403).json({ error: `أنت على بُعد ${Math.round(check.distance)} متر — الحد المسموح ${Math.round(check.limit)} متر` });
  try {
    const visit = await prisma.$transaction(async (tx) => {
      const created = await tx.visit.create({ data: {
        clientId, merchantId, repId: rep.id, visitDate: dayKey(), status: "IN_PROGRESS", outcome: "IN_PROGRESS",
        latitude: fix.latitude, longitude: fix.longitude, accuracyM: fix.accuracy, distanceM: check?.distance ?? null, gpsVerified: true,
        checkInAt: new Date(), checkInLat: fix.latitude, checkInLng: fix.longitude, checkInAccuracyM: fix.accuracy,
      }, include: { merchant: { select: { businessName: true } } } });
      await tx.staff.update({ where: { id: rep.id }, data: { lastGpsLat: fix.latitude, lastGpsLng: fix.longitude, lastGpsAccuracy: fix.accuracy, lastGpsTimestamp: fix.capturedAt } });
      return created;
    });
    return res.status(201).json(serializeVisit(visit));
  } catch (error: any) {
    if (error?.code === "P2002") {
      const duplicate = await prisma.visit.findFirst({ where: { clientId, repId: rep.id } });
      if (duplicate) return res.json(serializeVisit(duplicate));
    }
    if (error instanceof Error && error.message.includes("زيارة لهذا المعرض")) return res.status(409).json({ error: error.message });
    throw error;
  }
});

router.post("/visits/check-out", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);
  const clientId = String(req.body?.clientId || "").trim();
  const outcome = String(req.body?.outcome || "");
  if (!clientId || !OUTCOMES.includes(outcome as (typeof OUTCOMES)[number])) return res.status(400).json({ error: "نتيجة الزيارة ومعرّف العملية مطلوبان" });
  const visit = await prisma.visit.findFirst({ where: { clientId, repId: rep.id }, include: { merchant: { include: { zone: true, subZone: true } } } });
  if (!visit) return res.status(404).json({ error: "ابدأ الزيارة أولاً" });
  if (visit.status === "COMPLETED") return res.json(serializeVisit(visit));
  if (visit.status !== "IN_PROGRESS") return res.status(409).json({ error: "حالة الزيارة لا تسمح بالإغلاق" });
  const { fix, reason } = checkGps(req.body?.gps ?? req.body);
  if (!fix) return invalidGps(res, reason);
  const check = checkMerchantDistance(visit.merchant, fix, rep);
  if (check && check.distance > check.limit) return res.status(403).json({ error: `أنت على بُعد ${Math.round(check.distance)} متر — الحد المسموح ${Math.round(check.limit)} متر` });
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const current = await tx.visit.findUnique({ where: { id: visit.id } });
      if (!current || current.status === "COMPLETED") return current;
      const earlierVisit = await tx.visit.findFirst({
        where: { merchantId: current.merchantId, repId: rep.id, visitDate: current.visitDate, id: { not: current.id } },
        orderBy: { visitedAt: "desc" },
      });
      if (earlierVisit && earlierVisit.outcome === "FOLLOW_UP") throw new Error("تم تسجيل متابعة لهذا المعرض اليوم بالفعل");
      if (earlierVisit && outcome !== "FOLLOW_UP") throw new Error("الزيارة الثانية في نفس اليوم يجب أن تكون متابعة");
      const result = await tx.visit.update({ where: { id: visit.id }, data: {
        status: "COMPLETED", outcome, notes: req.body?.notes ? String(req.body.notes).trim() : current.notes,
        latitude: fix.latitude, longitude: fix.longitude, accuracyM: fix.accuracy, distanceM: check?.distance ?? current.distanceM,
        gpsVerified: true, checkOutAt: new Date(), checkOutLat: fix.latitude, checkOutLng: fix.longitude, checkOutAccuracyM: fix.accuracy,
        photoUrl: persistVisitPhoto(req.body?.photoUrl, rep.id, clientId) || current.photoUrl,
        signatureUrl: persistVisitPhoto(req.body?.signatureUrl, rep.id, `${clientId}-sig`) || current.signatureUrl,
        nextVisitAt: req.body?.nextVisitAt ? new Date(req.body.nextVisitAt) : current.nextVisitAt,
      }, include: { merchant: { select: { businessName: true } } } });
      await tx.staff.update({ where: { id: rep.id }, data: { lastGpsLat: fix.latitude, lastGpsLng: fix.longitude, lastGpsAccuracy: fix.accuracy, lastGpsTimestamp: fix.capturedAt } });
      return result;
    });
    return res.json(serializeVisit(updated));
  } catch (error: any) {
    if (error instanceof Error && error.message.includes("صورة الزيارة")) return res.status(400).json({ error: error.message });
    if (error instanceof Error && (error.message.includes("متابعة لهذا المعرض") || error.message.includes("الزيارة الثانية"))) {
      return res.status(409).json({ error: error.message });
    }
    throw error;
  }
});

/** تسجيل زيارة: فحص نطاق + منع تكرار + وقت وإحداثيات من السيرفر. */
router.post("/visits", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);

  const clientId = String(req.body?.clientId || "").trim();
  const merchantId = Number(req.body?.merchantId);
  const outcome = String(req.body?.outcome || "");
  if (!clientId || !merchantId || !OUTCOMES.includes(outcome as (typeof OUTCOMES)[number])) {
    return res.status(400).json({ error: "بيانات الزيارة غير مكتملة" });
  }

  // clientId مملوك للمندوب: ما ينفعش مندوب يقرأ أو يعيد إرسال زيارة تانية.
  const existing = await prisma.visit.findFirst({ where: { clientId, repId: rep.id } });
  if (existing) return res.json(serializeVisit(existing));

  const merchant = await prisma.merchant.findUnique({
    where: { id: merchantId },
    include: { zone: true, subZone: true },
  });
  if (!merchant) return res.status(404).json({ error: "المعرض غير موجود" });
  if (!isMerchantVisible(merchant, rep)) {
    return res.status(403).json({ error: "هذا المعرض خارج نطاقك" });
  }

  const date = dayKey();
  const duplicate = await prisma.visit.findFirst({
    where: { merchantId, repId: rep.id, visitDate: date },
    orderBy: { visitedAt: "desc" },
  });
  // زيارة واحدة في اليوم، ومتابعة ثانية فقط إذا كانت أول زيارة لم تكن متابعة.
  if (duplicate && (outcome !== "FOLLOW_UP" || duplicate.outcome === "FOLLOW_UP")) {
    return res.status(409).json({
      error: "تم تسجيل زيارة لهذا المعرض اليوم بالفعل — اختر متابعة فقط إذا لزم الأمر",
      visit: serializeVisit(duplicate),
    });
  }

  const { fix, reason } = checkGps(req.body?.gps ?? req.body);
  if (!fix) return invalidGps(res, reason);
  const { latitude, longitude, accuracy } = fix;
  let distance: number | null = null;

  if (merchant.latitude !== null && merchant.longitude !== null) {
    distance = haversineMeters(latitude, longitude, merchant.latitude, merchant.longitude);
    const limit = visitDistanceLimit(merchant, rep);
    if (distance > limit) {
      return res.status(403).json({
        error: `أنت على بُعد ${Math.round(distance)} متر من المعرض — الحد المسموح ${Math.round(limit)} متر`,
      });
    }
  }

  try {
    const visit = await prisma.visit.create({
      data: {
        clientId,
        merchantId,
        repId: rep.id,
        visitDate: date,
        status: "COMPLETED",
        outcome,
        notes: req.body?.notes ? String(req.body.notes).trim() : null,
        // مبلغ التحصيل مش قيمته من العميل؛ بيتحسب من دفتر العهدة في /today.
        orderAmount: null,
        latitude,
        longitude,
        accuracyM: accuracy,
        distanceM: distance,
        gpsVerified: true,
        photoUrl: persistVisitPhoto(req.body?.photoUrl, rep.id, clientId),
        signatureUrl: persistVisitPhoto(req.body?.signatureUrl, rep.id, `${clientId}-sig`),
        nextVisitAt: req.body?.nextVisitAt ? new Date(req.body.nextVisitAt) : null,
      },
      include: { merchant: { select: { businessName: true } } },
    });

    const incomingFields = sanitizeCustomFieldValues(req.body?.customFieldValues);
    if (incomingFields && Object.keys(incomingFields).length > 0) {
      const prevFields =
        merchant.customFieldValues && typeof merchant.customFieldValues === "object" && !Array.isArray(merchant.customFieldValues)
          ? (merchant.customFieldValues as Record<string, unknown>)
          : {};
      await prisma.merchant.update({
        where: { id: merchantId },
        data: { customFieldValues: { ...prevFields, ...incomingFields } as any },
      });
    }

    await prisma.staff.update({
      where: { id: rep.id },
      data: {
        lastGpsLat: latitude,
        lastGpsLng: longitude,
        lastGpsAccuracy: accuracy,
        lastGpsTimestamp: fix.capturedAt,
      },
    });

    return res.status(201).json(serializeVisit(visit));
  } catch (error: any) {
    if (error instanceof Error && error.message.includes("صورة الزيارة")) {
      return res.status(400).json({ error: error.message });
    }
    if (error?.code === "P2002") {
      const existingVisit = await prisma.visit.findFirst({ where: { merchantId, repId: rep.id, visitDate: date } });
      if (existingVisit) return res.status(409).json({ error: "تم تسجيل زيارة لهذا المعرض اليوم بالفعل" });
      if (existing) return res.json(serializeVisit(existing));
    }
    throw error;
  }
});

/** سجل سريع للعميل: آخر زيارات وأوردرات هذا المندوب فقط، دون كشف بيانات مندوبين آخرين. */
router.get("/merchant-history/:merchantId", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);

  const merchantId = Number(req.params.merchantId);
  if (!Number.isInteger(merchantId) || merchantId <= 0) {
    return res.status(400).json({ error: "معرّف المعرض غير صالح" });
  }

  const merchant = await prisma.merchant.findUnique({
    where: { id: merchantId },
    include: { zone: true, subZone: true },
  });
  if (!merchant) return res.status(404).json({ error: "المعرض غير موجود" });
  if (!isMerchantVisible(merchant, rep)) {
    return res.status(403).json({ error: "هذا المعرض خارج نطاقك" });
  }

  const [visits, orders] = await Promise.all([
    prisma.visit.findMany({
      where: { merchantId, repId: rep.id },
      orderBy: { visitedAt: "desc" },
      take: 10,
      include: { merchant: { select: { businessName: true } } },
    }),
    prisma.repOrder.findMany({
      where: { merchantId, repId: rep.id },
      orderBy: { createdAt: "desc" },
      take: 10,
      include: { merchant: { select: { businessName: true, phone: true } } },
    }),
  ]);

  const nextVisit = visits.find((v) => v.nextVisitAt && v.nextVisitAt.getTime() > Date.now());

  return res.json({
    merchant: {
      id: merchant.id,
      businessName: merchant.businessName,
      phone: merchant.phone,
      status: merchant.status,
      notes: merchant.notes || "",
    },
    visits: visits.map(serializeVisit),
    orders: orders.map(serializeRepOrder),
    summary: {
      totalVisits: visits.length,
      totalOrders: orders.length,
      totalOrderValue: orders.reduce((sum, o) => sum + Number(o.amount || 0), 0),
      lastVisitAt: visits[0]?.visitedAt.toISOString() || null,
      nextVisitAt: nextVisit?.nextVisitAt?.toISOString() || null,
    },
  });
});

/** تحديث إحداثيات المعرض من الميدان: GPS حي + داخل نطاق معقول من الموقع الحالي. */
router.post("/merchant-location", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);

  const merchantId = Number(req.body?.merchantId);
  if (!Number.isInteger(merchantId) || merchantId <= 0) {
    return res.status(400).json({ error: "معرّف المعرض غير صالح" });
  }
  const { fix, reason } = checkGps(req.body?.gps ?? req.body);
  if (!fix) return invalidGps(res, reason);

  const merchant = await prisma.merchant.findUnique({
    where: { id: merchantId },
    include: { zone: true, subZone: true },
  });
  if (!merchant) return res.status(404).json({ error: "المعرض غير موجود" });
  if (!isMerchantVisible(merchant, rep)) {
    return res.status(403).json({ error: "هذا المعرض خارج نطاقك" });
  }

  if (merchant.latitude !== null && merchant.longitude !== null) {
    const distance = haversineMeters(fix.latitude, fix.longitude, merchant.latitude, merchant.longitude);
    const maxCorrection = Math.max(rep.allowedGpsRadiusMeters, 1000);
    if (distance > maxCorrection) {
      return res.status(403).json({
        error: `الموقع الحالي بعيد ${Math.round(distance)} متر عن الموقع المسجّل — الحد ${maxCorrection} متر`,
      });
    }
  }

  await prisma.$transaction([
    prisma.merchant.update({
      where: { id: merchantId },
      data: { latitude: fix.latitude, longitude: fix.longitude },
    }),
    prisma.staff.update({
      where: { id: rep.id },
      data: {
        lastGpsLat: fix.latitude,
        lastGpsLng: fix.longitude,
        lastGpsAccuracy: fix.accuracy,
        lastGpsTimestamp: fix.capturedAt,
      },
    }),
  ]);

  return res.json({
    ok: true,
    merchantId,
    latitude: fix.latitude,
    longitude: fix.longitude,
    accuracy: fix.accuracy,
  });
});

/* ─────────────────────────────────────────────────────────────────────────────
 * أوردرات الميدان / توريد الكاش / الحقول المخصصة
 * كلها مكتوبة في السيرفر؛ الفرونتند ما يملكش رقم ولا حالة يعدّلها محلياً.
 * ───────────────────────────────────────────────────────────────────────────── */

function serializeRepOrder(order: any) {
  return {
    id: String(order.id),
    serverId: order.id,
    clientId: order.clientId,
    merchantId: String(order.merchantId),
    merchantServerId: order.merchantId,
    merchantName: order.merchant?.businessName || "",
    merchantPhone: order.merchant?.phone || "",
    subZone: order.merchant?.subZone?.name || "",
    amount: Number(order.amount),
    totalAmount: Number(order.amount),
    itemsText: order.itemsText || "",
    status: order.status === "COMPLETED" ? "COLLECTED" : "PENDING_DELIVERY",
    time: new Date(order.createdAt).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" }),
    createdAt: order.createdAt.toISOString(),
    gpsVerified: order.gpsVerified,
  };
}

function serializeCustomField(field: any) {
  return {
    id: String(field.id),
    label: field.label,
    key: field.key,
    type: field.type,
    options: Array.isArray(field.options) ? field.options : [],
    showToRep: field.showToRep,
    required: field.required,
    placeholder: field.placeholder || undefined,
    order: field.order,
  };
}

/** الكاش الفعلي في حوزة المندوب = مبيعات العهدة - التوريدات المعتمدة من الإدارة فقط. */
export async function currentCashInHand(repId: number): Promise<number> {
  const [sales, handovers] = await Promise.all([
    prisma.custodyLedger.findMany({
      where: { repId, movementType: "sale" },
      select: { quantity: true, executedPrice: true, priceAtIssue: true },
    }),
    prisma.cashHandover.aggregate({
      where: { repId, status: "APPROVED" },
      _sum: { amount: true },
    }),
  ]);
  const sold = sales.reduce(
    (sum, entry) => sum + entry.quantity * Number(entry.executedPrice ?? entry.priceAtIssue ?? 0),
    0
  );
  return Math.max(0, sold - Number(handovers._sum.amount || 0));
}

async function pendingHandoverSum(repId: number): Promise<number> {
  const agg = await prisma.cashHandover.aggregate({
    where: { repId, status: "PENDING_REVIEW" },
    _sum: { amount: true },
  });
  return Number(agg._sum.amount || 0);
}

function cashSum(entries: Array<{ quantity: number; executedPrice: number | null; priceAtIssue: number | null }>) {
  return entries.reduce(
    (sum, entry) => sum + entry.quantity * Number(entry.executedPrice ?? entry.priceAtIssue ?? 0),
    0
  );
}

router.get("/orders", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);

  const date = dayKey();
  const [orders, daySales, cashInHand] = await Promise.all([
    prisma.repOrder.findMany({
      where: { repId: rep.id, orderDate: date },
      orderBy: { createdAt: "desc" },
      include: {
        merchant: { select: { businessName: true, phone: true, subZone: { select: { name: true } } } },
      },
    }),
    prisma.custodyLedger.findMany({
      where: { repId: rep.id, movementType: "sale", serverCreatedAt: cairoDayRange(date) },
      select: { quantity: true, executedPrice: true, priceAtIssue: true },
    }),
    currentCashInHand(rep.id),
  ]);

  return res.json({
    date,
    orders: orders.map(serializeRepOrder),
    stats: {
      pending: orders.filter((o) => o.status !== "COMPLETED").length,
      collected: orders.filter((o) => o.status === "COMPLETED").reduce((s, o) => s + Number(o.amount), 0),
      collection: cashSum(daySales),
      cashInHand,
      maxCashLimit: rep.maxCustodyLimit,
    },
  });
});

router.post("/orders", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);

  const clientId = String(req.body?.clientId || "").trim();
  const merchantId = Number(req.body?.merchantId);
  const visitId = Number(req.body?.visitId);
  const amount = Number(req.body?.amount);

  if (
    !clientId ||
    !Number.isInteger(merchantId) ||
    merchantId <= 0 ||
    !Number.isInteger(visitId) ||
    visitId <= 0 ||
    !Number.isFinite(amount) ||
    amount <= 0
  ) {
    return res.status(400).json({ error: "بيانات الأوردر غير مكتملة" });
  }

  // إعادة المحاولة بنفس clientId تُرجع الأوردر الأصلي بدل إنشاء نسخة جديدة.
  const existing = await prisma.repOrder.findFirst({ where: { clientId, repId: rep.id } });
  if (existing) return res.json(serializeRepOrder(existing));

  const merchant = await prisma.merchant.findUnique({
    where: { id: merchantId },
    include: { zone: true, subZone: true },
  });
  if (!merchant) return res.status(404).json({ error: "المعرض غير موجود" });
  if (!isMerchantVisible(merchant, rep)) {
    return res.status(403).json({ error: "هذا المعرض خارج نطاقك" });
  }

  const date = dayKey();
  const visit = await prisma.visit.findFirst({
    where: { id: visitId, merchantId, repId: rep.id, visitDate: date, gpsVerified: true },
  });
  if (!visit) {
    return res.status(400).json({ error: "لازم تسجّل زيارة موثّقة للمعرض اليوم قبل إنشاء أوردر" });
  }

  const { fix, reason } = checkGps(req.body?.gps);
  if (!fix) return invalidGps(res, reason);
  if (merchant.latitude !== null && merchant.longitude !== null) {
    const distance = haversineMeters(fix.latitude, fix.longitude, merchant.latitude, merchant.longitude);
    if (distance > rep.allowedGpsRadiusMeters) {
      return res.status(403).json({
        error: `أنت على بُعد ${Math.round(distance)} متر من المعرض — الحد المسموح ${rep.allowedGpsRadiusMeters} متر`,
      });
    }
  }

  const cashInHand = await currentCashInHand(rep.id);
  if (cashInHand + amount > rep.maxCustodyLimit) {
    return res.status(403).json({
      error: `سقف الكاش المسموح ${rep.maxCustodyLimit.toLocaleString("ar-EG")} ج.م — الكاش الحالي ${cashInHand.toLocaleString("ar-EG")} ج.م. وردّ الكاش أولاً.`,
    });
  }

  try {
    const order = await prisma.repOrder.create({
      data: {
        clientId,
        repId: rep.id,
        merchantId,
        visitId,
        orderDate: date,
        amount,
        itemsText: req.body?.itemsText ? String(req.body.itemsText).trim().slice(0, 1000) : null,
        latitude: fix.latitude,
        longitude: fix.longitude,
        accuracyM: fix.accuracy,
        gpsVerified: true,
      },
      include: {
        merchant: { select: { businessName: true, phone: true, subZone: { select: { name: true } } } },
      },
    });
    return res.status(201).json(serializeRepOrder(order));
  } catch (error: any) {
    if (error?.code === "P2002") {
      const duplicate = await prisma.repOrder.findFirst({ where: { clientId, repId: rep.id } });
      if (duplicate) return res.json(serializeRepOrder(duplicate));
    }
    throw error;
  }
});

router.get("/custom-fields", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);

  const includeAll = req.user!.role === "ADMIN" && String(req.query.all || "") === "true";
  const fields = await prisma.customFieldDefinition.findMany({
    where: includeAll ? {} : { showToRep: true },
    orderBy: [{ order: "asc" }, { id: "asc" }],
  });
  return res.json({ fields: fields.map(serializeCustomField) });
});

function requireAdmin(res: Response) {
  return res.status(403).json({ error: "هذه الإعدادات متاحة للمدير العام فقط" });
}

router.post("/custom-fields", async (req: AuthenticatedRequest, res: Response) => {
  if (req.user!.role !== "ADMIN") return requireAdmin(res);

  const label = String(req.body?.label || "").trim();
  const key = String(req.body?.key || "").trim().toLowerCase();
  const type = String(req.body?.type || "text");
  const allowedTypes = ["text", "number", "select", "date"];
  if (!label || !/^[a-z0-9_]+$/.test(key) || !allowedTypes.includes(type)) {
    return res.status(400).json({ error: "اسم الحقل أو المعرف البرمجي أو النوع غير صالح" });
  }
  if (await prisma.customFieldDefinition.findUnique({ where: { key } })) {
    return res.status(409).json({ error: "المعرف البرمجي موجود مسبقاً" });
  }

  const options = type === "select"
    ? (Array.isArray(req.body?.options) ? req.body.options.map((v: unknown) => String(v).trim()).filter(Boolean) : [])
    : [];
  if (type === "select" && options.length === 0) {
    return res.status(400).json({ error: "يرجى كتابة خيار واحد على الأقل" });
  }

  const maxOrder = await prisma.customFieldDefinition.aggregate({ _max: { order: true } });
  const field = await prisma.customFieldDefinition.create({
    data: {
      label,
      key,
      type,
      options: options.length ? options : null,
      showToRep: req.body?.showToRep !== false,
      required: req.body?.required === true,
      placeholder: req.body?.placeholder ? String(req.body.placeholder).trim().slice(0, 200) : null,
      order: (maxOrder._max.order ?? 0) + 1,
    },
  });
  return res.status(201).json({ field: serializeCustomField(field) });
});

router.patch("/custom-fields/:id", async (req: AuthenticatedRequest, res: Response) => {
  if (req.user!.role !== "ADMIN") return requireAdmin(res);

  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "معرّف الحقل غير صالح" });

  const data: Record<string, unknown> = {};
  if (req.body?.label !== undefined) data.label = String(req.body.label).trim();
  if (req.body?.showToRep !== undefined) data.showToRep = Boolean(req.body.showToRep);
  if (req.body?.required !== undefined) data.required = Boolean(req.body.required);
  if (req.body?.placeholder !== undefined) data.placeholder = req.body.placeholder ? String(req.body.placeholder).trim().slice(0, 200) : null;
  if (req.body?.order !== undefined) data.order = Math.max(0, Number(req.body.order) || 0);
  if (req.body?.options !== undefined && Array.isArray(req.body.options)) {
    data.options = req.body.options.map((v: unknown) => String(v).trim()).filter(Boolean);
  }
  if (Object.keys(data).length === 0) return res.status(400).json({ error: "لا توجد بيانات للتحديث" });

  const field = await prisma.customFieldDefinition.update({ where: { id }, data: data as any });
  return res.json({ field: serializeCustomField(field) });
});

router.delete("/custom-fields/:id", async (req: AuthenticatedRequest, res: Response) => {
  if (req.user!.role !== "ADMIN") return requireAdmin(res);

  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "معرّف الحقل غير صالح" });
  await prisma.customFieldDefinition.delete({ where: { id } });
  return res.json({ ok: true });
});

router.get("/cash-handovers", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);

  const [handovers, cashInHand, pendingHandoverAmount] = await Promise.all([
    prisma.cashHandover.findMany({ where: { repId: rep.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    currentCashInHand(rep.id),
    pendingHandoverSum(rep.id),
  ]);
  return res.json({
    handovers: handovers.map((h) => ({
      id: h.id,
      amount: h.amount,
      method: h.method,
      reference: h.reference,
      status: h.status,
      reviewNote: h.reviewNote || null,
      reviewedAt: h.reviewedAt ? h.reviewedAt.toISOString() : null,
      createdAt: h.createdAt.toISOString(),
    })),
    cashInHand,
    pendingHandoverAmount,
    maxCashLimit: rep.maxCustodyLimit,
  });
});

router.post("/cash-handovers", async (req: AuthenticatedRequest, res: Response) => {
  const rep = await getRepConfig(req);
  if (!rep) return denyInactive(res);

  const amount = Number(req.body?.amount);
  const method = String(req.body?.method || "");
  const clientId = String(req.body?.clientId || "").trim();
  const reference = String(req.body?.reference || "").trim();
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000 || !["INSTAPAY", "VODAFONE_CASH", "TREASURY"].includes(method) || !reference) {
    return res.status(400).json({ error: "بيانات توريد الكاش غير مكتملة أو غير صالحة" });
  }
  // clientId يُلصق بالمرجع حتى تعمل إعادة المحاولة بدون جدول جديد أو تكرار توريد.
  // نقصّ المرجع أولاً حتى يفضل الجزء المميّز (clientId) داخل حد 200 حرف.
  const storedReference = (
    clientId ? `${clientId.slice(0, 80)}:${reference.slice(0, 110)}` : reference
  ).slice(0, 200);
  const existing = await prisma.cashHandover.findFirst({
    where: { repId: rep.id, reference: storedReference },
    orderBy: { createdAt: "desc" },
  });
  if (existing) {
    const [cashInHand, pendingHandoverAmount] = await Promise.all([
      currentCashInHand(rep.id),
      pendingHandoverSum(rep.id),
    ]);
    return res.json({
      handover: {
        id: existing.id,
        amount: Number(existing.amount),
        method: existing.method,
        reference: existing.reference,
        status: existing.status,
        reviewNote: existing.reviewNote || null,
        reviewedAt: existing.reviewedAt ? existing.reviewedAt.toISOString() : null,
        createdAt: existing.createdAt.toISOString(),
      },
      cashInHand,
      pendingHandoverAmount,
      maxCashLimit: rep.maxCustodyLimit,
      duplicate: true,
    });
  }
  // إثبات التوريد لا يُقبل بدون GPS حي وطابع زمني حديث.
  const { fix: handoverGps, reason: handoverGpsReason } = checkGps(req.body?.gps);
  if (!handoverGps) return invalidGps(res, handoverGpsReason);

  const handover = await prisma.cashHandover.create({
    data: { repId: rep.id, amount, method, reference: storedReference },
  });
  const [cashInHand, pendingHandoverAmount] = await Promise.all([
    currentCashInHand(rep.id),
    pendingHandoverSum(rep.id),
  ]);
  return res.status(201).json({
    handover: {
      id: handover.id,
      amount: handover.amount,
      method: handover.method,
      reference: handover.reference,
      status: handover.status,
      reviewNote: handover.reviewNote || null,
      reviewedAt: handover.reviewedAt ? handover.reviewedAt.toISOString() : null,
      createdAt: handover.createdAt.toISOString(),
    },
    cashInHand,
    pendingHandoverAmount,
    maxCashLimit: rep.maxCustodyLimit,
  });
});

export const repFieldRouter: Router = router;
