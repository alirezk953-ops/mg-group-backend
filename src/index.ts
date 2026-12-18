import "./env";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import express, { Request, Response } from "express";
import cors from "cors";
import fs from "fs";
import path from "path";
import { Server } from "http";

let httpServer: Server | null = null;
let telegramBot: ReturnType<typeof initTelegramBot> = null;
let shuttingDown = false;

async function gracefulShutdown(exitCode: number): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.error(`Graceful shutdown started (exit ${exitCode})`);
  try {
    if (httpServer) await new Promise<void>((resolve) => httpServer!.close(() => resolve()));
    stopTelegramBot(telegramBot, "shutdown");
    await closeWhatsAppSocket();
    await prisma.$disconnect();
  } finally {
    process.exit(exitCode);
  }
}

process.on("uncaughtException", (err) => {
  console.error("Uncaught Exception:", err);
  void gracefulShutdown(1);
});

process.on("unhandledRejection", (reason) => {
  // لا نُسقط العملية بسبب رفض Promise غير محتوى؛ نُسجّله ونترك طلبات HTTP تفشل بشكل طبيعي.
  console.error("Unhandled Rejection (contained):", reason);
});
import rateLimit from "express-rate-limit";
import prisma from "./prisma";
import { OrderService } from "./orderService";
import { generateInvoicePdf } from "./invoiceService";
import { renderInvoiceHtml, escapeHtml, PRINT_HTML_CSP } from "./invoiceHtmlService";
import { initTelegramBot, getTelegramStatus, stopTelegramBot } from "./telegramBot";
import { closeWhatsAppSocket, connectToWhatsApp, getWhatsAppStatus, requestPairingCode, setCustomerHumanHandover, sendWhatsAppTextMessage, getCapturedWhatsAppLocations, clearCapturedWhatsAppLocations, reclassifyCapturedLocations } from "./whatsappService";
import { ensureServiceAreaZones } from "./serviceAreas";
import { sendAdminDirectAlert, escapeMarkdown } from "./adminNotifier";
import { isMessagingBotsEnabled } from "./env";
import {
  generateToken,
  authMiddleware,
  optionalAuth,
  requireRole,
  assertJwtSecret,
  AuthenticatedRequest,
} from "./authMiddleware";
import { CustomerService } from "./customerService";
import { QuotationService } from "./quotationService";
import { WarrantyService } from "./warrantyService";
import { facebookWebhookRouter } from "./api/webhook/facebook";
import { custodyRouter, repRouter } from "./custodyRoutes";
import { repAdminRouter } from "./repAdminRoutes";
import { verifyVisitToken, buildVisitMediaUrl, isVisitMediaFilename } from "./visitReceiptToken";
import { repFieldRouter } from "./repFieldRoutes";
import { tripRouter } from "./tripRoutes";
import { crmRouter } from "./crmRoutes";

// Fail fast on a missing/placeholder JWT secret instead of silently using a
// public fallback secret that would allow token forgery.
assertJwtSecret();

const ah = (fn: any) => (req: any, res: any, next: any) => Promise.resolve(fn(req, res, next)).catch(next);

async function safeAudit(entry: { action: string; entityType: string; entityId?: number | null; performedById?: number | null; details?: any }) {
  try {
    await prisma.auditLog.create({
      data: {
        action: entry.action,
        entityType: entry.entityType,
        entityId: Number(entry.entityId || 0),
        performedById: entry.performedById ?? null,
        details: entry.details ?? {},
      },
    });
  } catch (e) {
    console.error("[audit] failed", entry.action, e);
  }
}

const app = express();

function getBotsHealthSummary() {
  const wa = getWhatsAppStatus();
  const tg = getTelegramStatus();
  return {
    botsEnabled: isMessagingBotsEnabled(),
    whatsapp: {
      enabled: wa.enabled,
      isConnected: wa.isConnected,
      status: wa.status,
      ...(wa.error ? { error: wa.error } : {}),
    },
    telegram: tg,
  };
}

// Health check (public)
app.get("/api/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", time: new Date().toISOString(), ...getBotsHealthSummary() });
});
const PORT = process.env.PORT || 3000;
const VERCEL_STORE_URL = "https://workspace-five-wine-93.vercel.app";

// Only the React dashboard (same origin) and the known storefront may call the API.
const allowedOrigins = new Set(
  [
    VERCEL_STORE_URL,
    ...(process.env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  ]
);

/**
 * Never leak ORM/driver internals (table names, SQL fragments, stack traces)
 * to API clients. Details are logged server-side only.
 */
function sendServerError(res: Response, error: unknown): void {
  console.error("API error:", error);
  res.status(500).json({ error: "حدث خطأ داخلي في الخادم، يرجى المحاولة لاحقاً" });
}

/**
 * 400 responses carry business-validation messages (Arabic, short). ORM and
 * driver errors contain table/column names, so they are logged and replaced
 * with a generic message instead of being echoed to the client.
 */
const INTERNAL_ERROR_PATTERN =
  /prisma|invalid `|sql|column|constraint|postgres|relation|syntax/i;

function sendClientError(res: Response, error: unknown): void {
  const message = error instanceof Error ? error.message : "";
  if (
    message &&
    message.length <= 200 &&
    !INTERNAL_ERROR_PATTERN.test(message)
  ) {
    return void res.status(400).json({ error: message });
  }
  console.error("Client error (details hidden):", error);
  res.status(400).json({ error: "تعذر تنفيذ العملية، يرجى التحقق من البيانات والمحاولة مرة أخرى" });
}

function isBcryptHash(value: string): boolean {
  return /^\$2[aby]\$\d{2}\$/.test(value);
}

function safeCompare(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function nonNegativeFinite(value: unknown, field: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error(`${field} يجب أن يكون رقماً غير سالب`);
  return parsed;
}

function nonNegativeInteger(value: unknown, field: string): number {
  const parsed = nonNegativeFinite(value, field);
  if (!Number.isInteger(parsed)) throw new Error(`${field} يجب أن يكون رقماً صحيحاً`);
  return parsed;
}

// لا نثق في X-Forwarded-For إلا إذا تم ضبط عدد الـ proxies صراحة في البيئة.
const trustProxyHops = Number(process.env.TRUST_PROXY_HOPS);
app.set("trust proxy", Number.isInteger(trustProxyHops) && trustProxyHops >= 0 ? trustProxyHops : false);
app.disable("x-powered-by");

// حماية الـ API من الـ Spam والتكرار المفرط (Rate Limiter)
// الطلبات الخفيفة (GET) لا تستهلك الحصة: لوحات التتبع والخرائط تعمل polling
// دوري من أكثر من تاب في نفس الوقت، وحسابها كـ "spam" بيوقف تسجيل المندوبين.
const limiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 300,
  message: { error: "طلبات كثيرة جداً من هذا العنوان، يرجى المحاولة بعد دقيقة." },
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  skip: (req) => req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS",
});

app.use(limiter);
// حماية مسار تسجيل الدخول من التخمين السريع لكود الـ PIN (Brute Force Protection)
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: { error: "محاولات كثيرة لتسجيل الدخول، يرجى المحاولة بعد 15 دقيقة." },
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
});

// The storefront order endpoint stays public by design, so it gets its own
// tighter quota to limit stock-depletion and order-spam abuse.
const orderCreateLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 20,
  message: { error: "تم إنشاء طلبات كثيرة من هذا العنوان، يرجى المحاولة بعد قليل." },
  standardHeaders: true,
  legacyHeaders: false,
});

const pairingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  message: { error: "محاولات اقتران كثيرة، يرجى المحاولة لاحقاً." },
  standardHeaders: true,
  legacyHeaders: false,
});

app.use(
  cors({
    origin(origin, callback) {
      // Requests without an Origin header (server-to-server, curl) are allowed;
      // authentication still applies. Browser origins must be explicitly listed.
      if (!origin || allowedOrigins.has(origin)) return callback(null, true);
      return callback(null, false);
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    credentials: false,
    maxAge: 86400,
  })
);

// Baseline security headers. HTML invoice/quotation responses add a stricter
// Content-Security-Policy of their own.
app.use((_req: Request, res: Response, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  // Send origin-only Referer on cross-origin requests (needed by map tile providers; never leaks paths/tokens).
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  // Camera, microphone, and geolocation are needed for the rep field app
  // (GPS attendance and photo capture). Mobile browsers require HTTPS (not plain HTTP over LAN).
  res.setHeader("Permissions-Policy", "camera=(self), geolocation=(self), microphone=(self)");
  next();
});

// Mount before express.json() so the Facebook controller can verify Meta's
// X-Hub-Signature-256 against the exact raw request bytes.
app.use("/api/webhook/facebook", facebookWebhookRouter);

const uploadsRoot = path.resolve(process.env.UPLOADS_DIR || path.join(process.cwd(), "uploads"));
fs.mkdirSync(path.join(uploadsRoot, "visits"), { recursive: true });

app.use(express.json({ limit: "8mb" }));
app.use("/api/crm", crmRouter);
// Block direct public access to sensitive visit media; serve via tokenized endpoint below.
app.use("/uploads/visits", (_req: Request, res: Response) => {
  res.status(403).json({ error: "Access denied" });
});
app.use("/uploads", express.static(uploadsRoot, {
  setHeaders: (res) => {
    // avoid stale sensitive leakage from other upload types
    res.setHeader("X-Content-Type-Options", "nosniff");
  },
}));

// Tokenized visit media (photo/signature) — no public directory listing or guessable path access.
app.get("/api/field/visit-media/:token", ah(async (req: Request, res: Response) => {
  const verified = verifyVisitToken(String(req.params.token || ""), "visit-media");
  if (!verified || !isVisitMediaFilename(verified.id)) {
    return res.status(404).json({ error: "Not found" });
  }
  const filePath = path.join(uploadsRoot, "visits", verified.id);
  const visitsDir = path.join(uploadsRoot, "visits");
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(path.resolve(visitsDir) + path.sep)) {
    return res.status(404).json({ error: "Not found" });
  }
  if (!fs.existsSync(resolved)) {
    return res.status(404).json({ error: "Not found" });
  }
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, max-age=300");
  return res.sendFile(resolved);
}));

function safeReceiptImageSrc(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (/^\/uploads\/visits\/[a-zA-Z0-9._-]+$/.test(v)) return v;
  if (/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) return v;
  return null;
}

// نظام عهدة وحمولات المندوبين (مسارات جديدة معزولة تماماً)
app.use("/api/custody", custodyRouter);
app.use("/api/rep", repRouter);
app.use("/api/rep-admin", repAdminRouter);
app.use("/api/trips", tripRouter);
// إيصال زيارة (HTML قابل للطباعة/PDF) عند مسح QR — عام (بدون تسجيل دخول)
app.get("/api/field/visit-receipt/:token", async (req: Request, res: Response) => {
  try {
    const token = String(req.params.token || "").trim();
    const verified = verifyVisitToken(token, "visit-receipt");
    if (!verified) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Content-Security-Policy", PRINT_HTML_CSP);
      return res.status(404).send("<h1 style='font-family:sans-serif;text-align:center;margin-top:40px'>رابط إيصال الزيارة غير صالح أو منتهي</h1>");
    }
    const clientId = verified.id;
    const visit = await prisma.visit.findFirst({
      where: { clientId },
      include: { merchant: true, rep: true },
      orderBy: { id: "desc" },
    });
    if (!visit) {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Content-Security-Policy", PRINT_HTML_CSP);
      res.status(404).send("<h1 style='font-family:sans-serif;text-align:center;margin-top:40px'>إيصال الزيارة غير موجود</h1>");
      return;
    }
    const toMediaSrc = (raw: unknown): string | null => {
      const safe = safeReceiptImageSrc(raw);
      if (!safe) return null;
      if (safe.startsWith("data:image/")) return safe;
      const m = safe.match(/^\/uploads\/visits\/([a-zA-Z0-9._-]+)$/);
      if (!m) return null;
      return buildVisitMediaUrl(m[1]);
    };
    const safePhoto = toMediaSrc(visit.photoUrl);
    const safeSignature = toMediaSrc((visit as any).signatureUrl);
    const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>إيصال زيارة - ${escapeHtml(visit.clientId)}</title>
  <style>
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } .no-print { display:none !important; } @page { margin: 12mm; size: A4; } }
    body { font-family: system-ui, -apple-system, 'Segoe UI', Tahoma, sans-serif; background:#f1f5f9; margin:0; padding:24px 12px; color:#334155; }
    .card { max-width:720px; margin:0 auto; background:#fff; border-radius:20px; box-shadow:0 10px 25px rgba(0,0,0,.06); padding:32px; border:1px solid #e2e8f0; }
  </style>
</head>
<body>
  <div class="no-print" style="max-width:720px;margin:0 auto 12px;text-align:center;color:#64748b;font-size:12px;">
    للحفظ أو الطباعة كملف PDF استخدم قائمة المتصفح (طباعة / Ctrl+P)
  </div>
  <div class="card">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #f1f5f9;padding-bottom:18px;">
      <div style="display:flex;align-items:center;gap:10px;">
        <div style="width:46px;height:46px;border-radius:12px;background:#4f46e5;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:18px;">MG</div>
        <div>
          <h1 style="margin:0;color:#1e1b4b;font-size:22px;font-weight:900;">شركة المصطفى | MG Group</h1>
          <p style="margin:2px 0 0;color:#64748b;font-size:12px;">تجهيزات منزلية وتجارية بمعايير الشركات الكبرى</p>
        </div>
      </div>
      <div style="text-align:left;">
        <div style="font-size:12px;font-weight:800;color:#4338ca;background:#e0e7ff;padding:6px 12px;border-radius:10px;font-family:monospace;">VISIT-${escapeHtml(String(visit.clientId).slice(0, 12).toUpperCase())}</div>
      </div>
    </div>
    <p style="margin:12px 0 0;color:#94a3b8;font-size:11px;">🌐 https://elmostafagroup.com/ | 📍 13 جسر السويس، مصر الجديدة | 📞 +20 12 21584153</p>

    <div style="margin:20px 0;background:#f8fafc;padding:16px;border-radius:14px;border:1px solid #f1f5f9;">
      <div style="font-size:12px;color:#64748b;font-weight:700;">المعرض:</div>
      <div style="font-size:15px;color:#0f172a;font-weight:800;margin-top:4px;">${escapeHtml(visit.merchant.businessName)}</div>
      <div style="font-size:12px;color:#475569;margin-top:2px;">📍 ${escapeHtml(visit.merchant.address || "-")}</div>
      <div style="font-size:12px;color:#475569;margin-top:2px;">📞 ${escapeHtml(visit.merchant.phone)}</div>
    </div>

    <div style="margin:12px 0;background:#f8fafc;padding:16px;border-radius:14px;border:1px solid #f1f5f9;">
      <div style="font-size:12px;color:#64748b;font-weight:700;">المندوب:</div>
      <div style="font-size:14px;color:#0f172a;font-weight:800;margin-top:4px;">${escapeHtml(visit.rep.name)}</div>
      <div style="font-size:12px;color:#475569;margin-top:4px;">تاريخ الزيارة: ${escapeHtml(new Date(visit.visitedAt).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" }))}</div>
      <div style="font-size:12px;color:#475569;margin-top:2px;">النتيجة: ${escapeHtml(visit.outcome)}</div>
      ${visit.notes ? `<div style="font-size:12px;color:#475569;margin-top:2px;">ملاحظات: ${escapeHtml(visit.notes)}</div>` : ""}
      ${visit.nextVisitAt ? `<div style="font-size:12px;color:#475569;margin-top:2px;">الزيارة القادمة: ${escapeHtml(new Date(visit.nextVisitAt).toLocaleDateString("ar-EG", { timeZone: "Africa/Cairo" }))}</div>` : ""}
    </div>

    ${safePhoto ? `<div style="margin-top:16px;text-align:center;"><img src="${escapeHtml(safePhoto)}" alt="إثبات الزيارة" style="max-width:100%;border-radius:12px;border:1px solid #e2e8f0;" /></div>` : ""}
    ${safeSignature ? `<div style="margin-top:16px;text-align:center;"><div style="font-size:11px;color:#64748b;margin-bottom:6px;">توقيع العميل</div><img src="${escapeHtml(safeSignature)}" alt="توقيع العميل" style="max-width:320px;border-radius:12px;border:1px solid #e2e8f0;background:#fff;" /></div>` : ""}

    <div style="margin-top:28px;padding-top:16px;border-top:1px solid #f1f5f9;text-align:center;color:#94a3b8;font-size:11px;">
      شكراً لثقتكم! للاستفسار تواصلوا عبر الواتساب.
    </div>
  </div>
</body>
</html>`;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Content-Security-Policy", PRINT_HTML_CSP);
    res.setHeader("Cache-Control", "no-store");
    res.send(html);
  } catch (error: any) {
    res.status(500).send("تعذر عرض إيصال الزيارة");
  }
});


app.use("/api/field", repFieldRouter);

const messagingBotsEnabled = isMessagingBotsEnabled();
if (messagingBotsEnabled) {
  telegramBot = initTelegramBot();
  connectToWhatsApp();
} else {
  telegramBot = initTelegramBot();
  console.info("WhatsApp and Telegram bots are disabled by ENABLE_MESSAGING_BOTS.");
}

// المناطق التي نصل إليها + تصنيف لوكيشنات واتساب حسب إحداثياتها الحقيقية
void (async () => {
  try {
    const reclassified = reclassifyCapturedLocations();
    const zones = await ensureServiceAreaZones();
    console.log(
      `🗺️ مناطق الخدمة جاهزة (${zones.total}) — أُضيفت ${zones.created} ووحّدت ${zones.renamed}، وصُنّفت ${reclassified} لوكيشن واتساب`
    );
  } catch (err: any) {
    console.error("⚠️ فشل تجهيز مناطق الخدمة:", err?.message || err);
  }
})();

// فحص الاتصال والسيرفر
app.get("/live", (_req: Request, res: Response) => {
  res.status(200).json({ status: "alive" });
});

app.get("/ready", async (_req: Request, res: Response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({ status: "ready" });
  } catch (error) {
    console.error("Readiness check failed:", error);
    res.status(503).json({ status: "not_ready" });
  }
});

app.get("/health", (_req: Request, res: Response) => {
  // Never expose the WhatsApp QR / pairing code on a public endpoint: anyone
  // could scan it and take over the business WhatsApp session.
  res.json({
    status: "ok",
    message: "Server is running smoothly with Rate Limiter and Service Layer active",
    ...getBotsHealthSummary(),
  });
});

// --- مسار تسجيل الدخول وإصدار التوكن (Auth / Login API) ---
app.post("/api/auth/login", loginLimiter, async (req: Request, res: Response) => {
  try {
    const username =
      typeof req.body?.username === "string" ? req.body.username.trim().toLowerCase() : "";
    const pin = typeof req.body?.pin === "string" ? req.body.pin.trim() : "";

    if (!username || !pin) {
      return res.status(400).json({ error: "اسم المستخدم والرمز السري (PIN) مطلوبان" });
    }
    if (username.length > 64 || pin.length > 128) {
      return res.status(400).json({ error: "اسم المستخدم أو رمز الدخول غير صحيح" });
    }

    const staff = await prisma.staff.findUnique({
      where: { username },
    });

    if (!staff) {
      return res.status(401).json({ error: "اسم المستخدم أو رمز الدخول غير صحيح" });
    }

    let isPinMatch = false;

    if (isBcryptHash(staff.pin)) {
      isPinMatch = await bcrypt.compare(pin, staff.pin);
    } else {
      // Backwards compatibility for legacy plaintext rows: verify once with a
      // timing-safe comparison, then immediately upgrade the row to bcrypt.
      isPinMatch = safeCompare(staff.pin, pin);
      if (isPinMatch) {
        try {
          const upgradedHash = await bcrypt.hash(pin, 12);
          await prisma.staff.update({
            where: { id: staff.id },
            data: { pin: upgradedHash },
          });
        } catch (migrationError) {
          console.error("Failed to upgrade legacy PIN to bcrypt:", migrationError);
        }
      }
    }

    if (!isPinMatch) {
      return res.status(401).json({ error: "اسم المستخدم أو رمز الدخول غير صحيح" });
    }

    const token = generateToken({
      id: staff.id,
      username: staff.username,
      name: staff.name,
      role: staff.role as any,
      tokenVersion: staff.tokenVersion ?? 0,
    });

    res.json({
      success: true,
      token,
      user: {
        id: staff.id,
        username: staff.username,
        name: staff.name,
        role: staff.role,
        staffType: staff.staffType || "REP",
      },
    });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// التحقق من صلاحية التوكن الحالي: الهوية تُقرأ من DB في authMiddleware،
// لا من حمولة التوكن، فالموظف المعطّل/المُخفَّض يُرفض فوراً.
app.get("/api/auth/me", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  try {
    const staff = await prisma.staff.findUnique({
      where: { id: req.user!.id },
      select: {
        id: true, username: true, name: true, role: true, staffType: true, isActive: true,
        allowedGpsRadiusMeters: true, maxCustodyLimit: true,
        assignedZones: true, assignedGovernorates: true, deliveryZones: true,
      },
    });
    if (!staff || !staff.isActive) {
      return res.status(401).json({ error: "الحساب غير نشط" });
    }
    return res.json({ user: staff, config: staff });
  } catch (error) {
    return sendServerError(res, error);
  }
});

// --- 1. العملاء (Users) ---
app.get("/api/users", authMiddleware, requireRole(["ADMIN"]), async (_req: Request, res: Response) => {
  try {
    const users = await prisma.user.findMany({
      include: { orders: true },
      orderBy: { id: "desc" },
    });
    res.json(users);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// --- 2. المنتجات (Products CRUD) ---
app.get("/api/products", optionalAuth, async (req: AuthenticatedRequest, res: Response) => {
  try {
    // Anonymous storefront callers get public catalog fields only. Cost prices,
    // wholesale tiers and stock split are internal commercial data.
    if (!req.user) {
      const publicProducts = await prisma.product.findMany({
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          category: true,
          price: true,
          stock: true,
          warrantyMonths: true,
          imageUrl: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { id: "desc" },
      });
      return res.json(publicProducts);
    }

    if (req.user.role !== "ADMIN") {
      const staffVisibleProducts = await prisma.product.findMany({
        where: { isActive: true },
        select: {
          id: true,
          name: true,
          category: true,
          price: true,
          wholesalePrice: true,
          stock: true,
          warrantyMonths: true,
          imageUrl: true,
          createdAt: true,
          updatedAt: true,
        },
        orderBy: { id: "desc" },
      });
      return res.json(staffVisibleProducts);
    }

    const products = await prisma.product.findMany({
      where: req.query.includeArchived === "true" ? undefined : { isActive: true },
      orderBy: { id: "desc" },
    });
    res.json(products);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.post("/api/products", authMiddleware, requireRole(["ADMIN"]), async (req: Request, res: Response) => {
  try {
    const {
      name,
      price,
      wholesalePrice,
      costPrice,
      category,
      stock,
      showroomStock,
      warehouseStock,
      minStockThreshold,
      warrantyMonths,
      imageUrl,
    } = req.body;

    if (!name || price === undefined || stock === undefined) {
      return res.status(400).json({ error: "اسم المنتج والسعر والمخزون مطلوبين" });
    }

    const safeStock = nonNegativeInteger(stock, "المخزون");
    const hasShowroom = showroomStock !== undefined && showroomStock !== null && showroomStock !== "";
    const hasWarehouse = warehouseStock !== undefined && warehouseStock !== null && warehouseStock !== "";
    let safeShowroom = hasShowroom ? nonNegativeInteger(showroomStock, "مخزون المعرض") : undefined;
    let safeWarehouse = hasWarehouse ? nonNegativeInteger(warehouseStock, "مخزون المخزن") : undefined;
    if (safeShowroom === undefined) {
      safeShowroom = safeWarehouse === undefined ? 0 : safeStock - safeWarehouse;
    }
    if (safeWarehouse === undefined) {
      safeWarehouse = safeStock - safeShowroom;
    }
    if (safeShowroom < 0) {
      return res.status(400).json({ error: "مخزون المخزن لا يمكن أن يتجاوز المخزون الإجمالي" });
    }
    if (safeWarehouse < 0) {
      return res.status(400).json({ error: "مخزون المعرض لا يمكن أن يتجاوز المخزون الإجمالي" });
    }
    if (safeStock !== safeShowroom + safeWarehouse) {
      return res.status(400).json({
        error: `يجب أن يساوي المخزون الإجمالي مجموع مخزون المعرض والمخزن (الإجمالي ${safeStock}، المعرض ${safeShowroom}، المخزن ${safeWarehouse})`,
      });
    }

    const product = await prisma.product.create({
      data: {
        name: String(name).trim(),
        price: nonNegativeFinite(price, "السعر"),
        wholesalePrice: wholesalePrice !== undefined && wholesalePrice !== null ? nonNegativeFinite(wholesalePrice, "سعر الجملة") : null,
        costPrice: costPrice !== undefined && costPrice !== null ? nonNegativeFinite(costPrice, "سعر التكلفة") : null,
        category: category ? String(category).trim() : "أجهزة منزلية",
        stock: safeStock,
        showroomStock: safeShowroom,
        warehouseStock: safeWarehouse,
        minStockThreshold: minStockThreshold !== undefined ? nonNegativeInteger(minStockThreshold, "حد المخزون") : 3,
        warrantyMonths: warrantyMonths !== undefined ? nonNegativeInteger(warrantyMonths, "مدة الضمان") : 12,
        imageUrl: imageUrl ? String(imageUrl).trim() : null,
      },
    });
    res.status(201).json(product);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.put("/api/products/:id", authMiddleware, requireRole(["ADMIN"]), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const productId = Number(id);
    if (!productId || isNaN(productId)) {
      return res.status(400).json({ error: "معرّف الجهاز غير صالح" });
    }

    const {
      name,
      price,
      wholesalePrice,
      costPrice,
      category,
      stock,
      showroomStock,
      warehouseStock,
      minStockThreshold,
      warrantyMonths,
      imageUrl,
    } = req.body;

    if (price !== undefined) nonNegativeFinite(price, "السعر");
    if (wholesalePrice !== undefined && wholesalePrice !== null && wholesalePrice !== "") nonNegativeFinite(wholesalePrice, "سعر الجملة");
    if (costPrice !== undefined && costPrice !== null && costPrice !== "") nonNegativeFinite(costPrice, "سعر التكلفة");
    for (const [value, label] of [[stock, "المخزون"], [showroomStock, "مخزون المعرض"], [warehouseStock, "مخزون المخزن"], [minStockThreshold, "حد المخزون"], [warrantyMonths, "مدة الضمان"]] as const) {
      if (value !== undefined && value !== null && value !== "") nonNegativeInteger(value, label);
    }

    const existing = await prisma.product.findUnique({ where: { id: productId } });
    if (!existing) return res.status(404).json({ error: "المنتج غير موجود" });
    // Derive the missing stock bucket so partial updates (e.g. only total stock,
    // or only showroom) stay consistent: stock === showroomStock + warehouseStock.
    const stockFieldsTouched =
      (stock !== undefined && stock !== null && stock !== "") ||
      (showroomStock !== undefined && showroomStock !== null && showroomStock !== "") ||
      (warehouseStock !== undefined && warehouseStock !== null && warehouseStock !== "");
    const pStock = stock !== undefined && stock !== null && stock !== "" ? Number(stock) : undefined;
    const pShowroom = showroomStock !== undefined && showroomStock !== null && showroomStock !== "" ? Number(showroomStock) : undefined;
    const pWarehouse = warehouseStock !== undefined && warehouseStock !== null && warehouseStock !== "" ? Number(warehouseStock) : undefined;
    let nextStock = pStock ?? existing.stock;
    let nextShowroom = pShowroom ?? existing.showroomStock;
    let nextWarehouse = pWarehouse ?? existing.warehouseStock;
    if (stockFieldsTouched) {
      if (pStock !== undefined && pShowroom === undefined && pWarehouse === undefined) {
        // Total changed only: keep showroom when possible, put the rest in warehouse.
        if (nextShowroom > nextStock) {
          nextShowroom = nextStock;
          nextWarehouse = 0;
        } else {
          nextWarehouse = nextStock - nextShowroom;
        }
      } else if (pShowroom !== undefined && pWarehouse !== undefined && pStock === undefined) {
        nextStock = nextShowroom + nextWarehouse;
      } else if (pStock !== undefined && pShowroom !== undefined && pWarehouse === undefined) {
        if (nextShowroom > nextStock) {
          return res.status(400).json({ error: "مخزون المعرض لا يمكن أن يتجاوز المخزون الإجمالي" });
        }
        nextWarehouse = nextStock - nextShowroom;
      } else if (pStock !== undefined && pWarehouse !== undefined && pShowroom === undefined) {
        if (nextWarehouse > nextStock) {
          return res.status(400).json({ error: "مخزون المخزن لا يمكن أن يتجاوز المخزون الإجمالي" });
        }
        nextShowroom = nextStock - nextWarehouse;
      } else if (pStock === undefined && pShowroom !== undefined && pWarehouse === undefined) {
        if (nextShowroom > nextStock) {
          return res.status(400).json({ error: "مخزون المعرض لا يمكن أن يتجاوز المخزون الإجمالي" });
        }
        nextWarehouse = nextStock - nextShowroom;
      } else if (pStock === undefined && pWarehouse !== undefined && pShowroom === undefined) {
        if (nextWarehouse > nextStock) {
          return res.status(400).json({ error: "مخزون المخزن لا يمكن أن يتجاوز المخزون الإجمالي" });
        }
        nextShowroom = nextStock - nextWarehouse;
      }
      if (nextStock !== nextShowroom + nextWarehouse) {
        return res.status(400).json({
          error: `يجب أن يساوي المخزون الإجمالي مجموع مخزون المعرض والمخزن (الإجمالي ${nextStock}، المعرض ${nextShowroom}، المخزن ${nextWarehouse})`,
        });
      }
    }

    const product = await prisma.product.update({
      where: { id: productId },
      data: {
        ...(name && { name: String(name).trim() }),
        ...(price !== undefined && !isNaN(Number(price)) && { price: Number(price) }),
        ...(wholesalePrice !== undefined && { wholesalePrice: (wholesalePrice === null || wholesalePrice === "" || isNaN(Number(wholesalePrice))) ? null : Number(wholesalePrice) }),
        ...(costPrice !== undefined && { costPrice: (costPrice === null || costPrice === "" || isNaN(Number(costPrice))) ? null : Number(costPrice) }),
        ...(category && { category: String(category).trim() }),
        ...(stockFieldsTouched && { stock: nextStock, showroomStock: nextShowroom, warehouseStock: nextWarehouse }),
        ...(minStockThreshold !== undefined && !isNaN(Number(minStockThreshold)) && { minStockThreshold: Number(minStockThreshold) }),
        ...(warrantyMonths !== undefined && !isNaN(Number(warrantyMonths)) && { warrantyMonths: Number(warrantyMonths) }),
        ...(imageUrl !== undefined && { imageUrl: imageUrl ? String(imageUrl).trim() : null }),
      },
    });
    res.json(product);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.delete("/api/products/:id", authMiddleware, requireRole(["ADMIN"]), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const productId = Number(id);
    if (!productId || isNaN(productId)) {
      return res.status(400).json({ error: "معرّف الجهاز غير صالح" });
    }

    const orderItemsCount = await prisma.orderItem.count({ where: { productId } });
    const quotationItemsCount = await prisma.quotationItem.count({ where: { productId } });

    if (orderItemsCount > 0 || quotationItemsCount > 0) {
      const archived = await prisma.product.update({
        where: { id: productId },
        data: { isActive: false, archivedAt: new Date(), stock: 0, showroomStock: 0, warehouseStock: 0 },
      });
      return res.json({ success: true, archived: true, product: archived, message: "تمت أرشفة المنتج للحفاظ على السجل المالي" });
    }

    await prisma.product.update({
      where: { id: productId },
      data: { isActive: false, archivedAt: new Date(), stock: 0, showroomStock: 0, warehouseStock: 0 },
    });
    res.json({ success: true, archived: true, message: "تمت أرشفة المنتج بنجاح" });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// --- 3. الطلبات عبر الـ OrderService الموحدة (Orders API) ---
app.get("/api/orders", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT", "DELIVERY"]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const orders = await OrderService.getAllOrders();
    // Delivery staff may only see orders explicitly assigned to them. The
    // frontend also filters, but authorization must be enforced server-side.
    if (req.user?.role === "DELIVERY") {
      // Also strip commercial internals (cost price, wholesale price, profit)
      // that couriers do not need to see.
      const courierOrders = orders
        .filter((order) => order.assignedStaffId === req.user!.id)
        .map((order) => {
          const { profitMargin, items, ...rest } = order as any;
          return {
            ...rest,
            items: (items || []).map((item: any) => {
              const { product, ...itemRest } = item;
              return {
                ...itemRest,
                product: product
                  ? {
                      id: product.id,
                      name: product.name,
                      category: product.category,
                      price: product.price,
                      stock: product.stock,
                      warrantyMonths: product.warrantyMonths,
                      imageUrl: product.imageUrl,
                    }
                  : null,
              };
            }),
          };
        });
      return res.json(courierOrders);
    }
    if (req.user?.role !== "ADMIN") {
      const sanitizedOrders = orders.map((order: any) => {
        const { profitMargin, assignedStaff, ...safeOrder } = order;
        return {
          ...safeOrder,
          assignedStaff: assignedStaff
            ? {
                id: assignedStaff.id,
                username: assignedStaff.username,
                name: assignedStaff.name,
                role: assignedStaff.role,
                phone: assignedStaff.phone,
                deliveryZones: assignedStaff.deliveryZones,
              }
            : null,
          items: (safeOrder.items || []).map((item: any) => {
            if (!item.product) return item;
            const { costPrice, wholesalePrice, ...safeProduct } = item.product;
            return { ...item, product: safeProduct };
          }),
        };
      });
      return res.json(sanitizedOrders);
    }
    res.json(orders);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.post("/api/orders", orderCreateLimiter, async (req: Request, res: Response) => {
  try {
    const customer = req.body.customer || {};
    let customerName = req.body.name || customer.name;
    let customerPhone = req.body.phone || customer.phone;
    let customerAddress = req.body.address || customer.address || "غير محدد";
    const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
    // لا نقبل customerType/mode من الطلب العام لمنع انتحال صفة الجملة بدون اعتماد.
    const customerType = "RETAIL";
    const fulfillmentSource = req.body.fulfillmentSource || "SHOWROOM";
    const source = req.body.channel === "web" ? "MG Group Web Store" : (req.body.source || "Dashboard");
    // تحديد قناة الطلب (WhatsApp | Telegram | Facebook | Website | Dashboard)
    let orderChannel: string = "Dashboard";
    if (req.body.orderChannel && ["WhatsApp", "Telegram", "Facebook", "Website", "Dashboard"].includes(req.body.orderChannel)) {
      orderChannel = req.body.orderChannel;
    } else if (req.body.channel === "web") {
      orderChannel = "Website";
    } else if (req.body.channel === "whatsapp") {
      orderChannel = "WhatsApp";
    } else if (req.body.channel === "telegram") {
      orderChannel = "Telegram";
    } else if (req.body.channel === "facebook") {
      orderChannel = "Facebook";
    }

    // Resolve a returning customer, but only when the caller already knows the
    // matching phone number. Blindly trusting `userId` would let anyone create
    // orders in another customer's name (identity impersonation).
    if (req.body.userId) {
      const userId = Number(req.body.userId);
      if (Number.isInteger(userId) && userId > 0) {
        const existingUser = await prisma.user.findUnique({ where: { id: userId } });
        const suppliedPhone = String(customerPhone ?? "").trim();
        if (existingUser && suppliedPhone && suppliedPhone === existingUser.phone) {
          customerName = customerName || existingUser.name;
          customerAddress = customerAddress || existingUser.address;
        }
      }
    }

    if (!customerName || !customerPhone || !rawItems || rawItems.length === 0) {
      return res.status(400).json({ error: "بيانات العميل وقائمة المنتجات مطلوبة لإتمام الأوردر" });
    }

    // تجهيز عناصر الطلب ودعم أسماء أو أكواد أو معرّفات المنتجات من المتجر الإلكتروني
    const items: { productId: number; quantity: number }[] = [];
    for (const raw of rawItems) {
      const qty = Number(raw?.quantity ?? raw?.qty ?? 1);
      // Reject zero, negative, fractional and absurd quantities. Without this,
      // a negative quantity increases stock and produces a negative total.
      if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
        return res.status(400).json({ error: "كمية المنتج يجب أن تكون رقماً صحيحاً بين 1 و 1000" });
      }

      let pId = Number(raw?.productId);

      if (!Number.isInteger(pId) || pId <= 0) {
        const itemKey = String(raw?.id || raw?.productId || raw?.name || "").trim().slice(0, 120);
        if (!itemKey) {
          return res.status(400).json({ error: "بيانات أحد المنتجات غير صالحة" });
        }

        const found = await prisma.product.findFirst({
          where: { name: { contains: itemKey }, isActive: true },
        });

        if (!found) {
          return res.status(400).json({ error: `لم يتم العثور على المنتج المطلوب: ${itemKey}` });
        }
        pId = found.id;
      }

      items.push({ productId: pId, quantity: qty });
    }

    if (items.length === 0) {
      return res.status(400).json({ error: "لم يتم العثور على أجهزة مطابقة للمنتجات المطلوبة" });
    }

    const order = await OrderService.createOrder({
      name: customerName,
      phone: customerPhone,
      address: customerAddress,
      // الطلب العام لا يحدد نوع العميل/تسعير الجملة بنفسه؛ التصنيف الافتراضي قطاعي.
      customerType: "RETAIL",
      fulfillmentSource: fulfillmentSource || "SHOWROOM",
      source: source as any,
      orderChannel: orderChannel as any,
      items,
      publicCheckout: true,
    });

    // Return a minimal, allow-listed payload. Spreading the raw Prisma order
    // leaked internal fields (profitMargin, cost prices, stock split) to an
    // unauthenticated storefront caller.
    const publicOrder = {
      id: order.id,
      orderCode: order.orderCode,
      status: order.status,
      total: order.total,
      createdAt: order.createdAt,
      customerName: order.user?.name,
      customerPhone: order.user?.phone,
      customerAddress: order.user?.address,
    };

    res.status(201).json({
      success: true,
      order: {
        ...publicOrder,
        items: (order.items || []).map((it) => ({
          id: it.productId,
          name: it.product?.name || `جهاز #${it.productId}`,
          qty: it.quantity,
          price: it.unitPrice,
          total: it.unitPrice * it.quantity,
        })),
      },
      ...publicOrder,
    });
  } catch (error: any) {
    sendClientError(res, error);
  }
});

app.patch("/api/orders/:id/status", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "DELIVERY"]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { status, notifyCustomer = true } = req.body;
    const orderId = Number(id);

    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ error: "معرّف الطلب غير صالح" });
    }
    if (!["Pending", "Shipping", "Completed"].includes(status)) {
      return res.status(400).json({ error: "حالة الطلب غير صالحة" });
    }

    const existing = await prisma.order.findUnique({
      where: { id: orderId },
      select: { assignedStaffId: true },
    });
    if (!existing) {
      return res.status(404).json({ error: "الطلب غير موجود" });
    }
    if (req.user?.role === "DELIVERY" && existing.assignedStaffId !== req.user.id) {
      return res.status(403).json({ error: "لا يمكنك تحديث طلب غير مسند إليك" });
    }

    const order = await OrderService.updateOrderStatus(orderId, status);

    // إذا تم تسليم الطلب ومطلوب إشعار العميل على الواتساب
    if (notifyCustomer && (status === "Completed" || status === "Delivered") && order.user?.phone) {
      const thankYouMsg =
        `🎉 *شكراً لتعاملك معنا يا أستاذ/ة ${order.user.name}!* ✨\n\n` +
        `📦 تم تسليم طلبك بنجاح وبكود: \`#${order.orderCode.slice(0, 8)}\`\n` +
        `💵 إجمالي المبلغ المحصل: *${order.total.toLocaleString()} ج.م*\n\n` +
        `سعداء جداً بخدمتك ونتمنى أن ينال المنتج إعجابك ورضاك! 🌹`;

      sendWhatsAppTextMessage(order.user.phone, thankYouMsg).catch((e) =>
        console.error("فشل إرسال إشعار شكر العميل على الواتساب:", e.message)
      );
    }

    res.json(order);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// تعيين مندوب توصيل للأوردر
app.post("/api/orders/:id/assign", authMiddleware, requireRole(["ADMIN"]), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { staffId } = req.body;
    const targetStaffId = staffId ? Number(staffId) : null;
    const order = await OrderService.assignDeliveryStaff(Number(id), targetStaffId);
    res.json({ success: true, order });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// تقرير المندوب عند تعذر أو تأجيل التسليم
app.post("/api/orders/:id/delivery-report", authMiddleware, requireRole(["ADMIN", "DELIVERY"]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const { reason, note } = req.body;
    const orderId = Number(id);

    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ error: "معرّف الطلب غير صالح" });
    }

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { user: true },
    });

    if (!order) {
      return res.status(404).json({ error: "الطلب غير موجود" });
    }
    if (req.user?.role === "DELIVERY" && order.assignedStaffId !== req.user.id) {
      return res.status(403).json({ error: "لا يمكنك إرسال تقرير عن طلب غير مسند إليك" });
    }

    const alertMsg =
      `🛑 *تقرير مندوب التوصيل (تعذر/تأجيل التسليم):*\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `🏷️ *الطلب:* \`#${escapeMarkdown(order.orderCode.slice(0, 8))}\`\n` +
      `👤 *العميل:* ${escapeMarkdown(order.user.name)}\n` +
      `📞 *الهاتف:* \`${escapeMarkdown(order.user.phone)}\`\n` +
      `🛑 *سبب التعذر:* ${escapeMarkdown(reason || "غير محدد")}\n` +
      (note ? `📝 *ملاحظة إضافية:* "${escapeMarkdown(note)}"\n` : "") +
      `━━━━━━━━━━━━━━━━━━━━━━\n` +
      `⏱️ ${new Date().toLocaleString("ar-EG", { timeZone: "Africa/Cairo" })}`;

    if (!isMessagingBotsEnabled()) {
      console.info(
        `📋 [Delivery Report - Bots Disabled] Order #${order.orderCode.slice(0, 8)} | Reason: ${reason || "غير محدد"}${note ? ` | Note: ${note}` : ""}`
      );
      return res.json({
        success: true,
        notified: false,
        notificationStatus: "disabled",
        message: "تم تسجيل تقرير التوصيل في السجل، ولم يُرسل تنبيه تيليجرام لأن البوتات معطلة حالياً",
      });
    }

    const notified = await sendAdminDirectAlert(alertMsg);
    if (!notified) {
      console.error(`فشل إرسال تقرير المندوب لتليجرام للطلب #${order.orderCode.slice(0, 8)}`);
      return res.status(502).json({
        success: false,
        notified: false,
        notificationStatus: "failed",
        error: "تعذر إرسال تقرير التوصيل إلى تيليجرام الإدارة، يرجى المحاولة لاحقاً",
      });
    }

    res.json({
      success: true,
      notified: true,
      notificationStatus: "sent",
      message: "تم تسجيل تقرير التوصيل وإخطار الإدارة بنجاح",
    });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// تعديل بيانات الطلب والعميل وتفاصيل الشحن والصرف
app.put("/api/orders/:id", authMiddleware, requireRole(["ADMIN"]), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { name, phone, address, status, orderType, fulfillmentSource } = req.body;

    const order = await OrderService.updateOrderDetails(Number(id), {
      name,
      phone,
      address,
      status,
      orderType,
      fulfillmentSource,
    });
    res.json(order);
  } catch (error: any) {
    sendClientError(res, error);
  }
});

// حذف الطلب وإرجاع المخزون تلقائياً
app.delete("/api/orders/:id", authMiddleware, requireRole(["ADMIN"]), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const orderId = Number(id);
    const result = await OrderService.deleteOrder(orderId);
    await safeAudit({ action: "DELETE_ORDER", entityType: "order", entityId: orderId, performedById: (req as any).user?.id ?? null });
    res.json(result);
  } catch (error: any) {
    sendClientError(res, error);
  }
});

// مسار توليد وتحميل فاتورة الـ PDF الرسمية بتشكيل ودعم عربي
app.get("/api/orders/:id/invoice", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (req: Request, res: Response) => {
  try {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).json({ error: "معرّف الطلب غير صالح" });
    }
    await generateInvoicePdf(orderId, res);
  } catch (error: any) {
    console.error("Invoice PDF error:", error);
    if (!res.headersSent) {
      sendServerError(res, error);
    } else {
      res.end();
    }
  }
});

// مسار الفاتورة العربية الفاخرة (HTML/Print/PDF جاهزة للطباعة فوراً بخط Cairo)
app.get("/api/orders/:id/invoice-html", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (req: Request, res: Response) => {
  try {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return res.status(400).send("معرّف الطلب غير صالح");
    }
    await renderInvoiceHtml(orderId, res);
  } catch (error: any) {
    console.error("Invoice render error:", error);
    res.status(500).send("فشل عرض الفاتورة، يرجى المحاولة لاحقاً");
  }
});

// ══════════════════════════════════════════════════════════════
// 3.5. محرك المقايسات وعروض الأسعار لتجهيز الكافيهات والمنازل (Quotations API)
// ══════════════════════════════════════════════════════════════
app.get("/api/quotations", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (_req: Request, res: Response) => {
  try {
    const quotations = await QuotationService.getAllQuotations();
    res.json(quotations);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.get("/api/quotations/:id", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (req: Request, res: Response) => {
  try {
    const quotationId = Number(req.params.id);
    if (!Number.isInteger(quotationId) || quotationId <= 0) {
      return res.status(400).json({ error: "معرّف المقايسة غير صالح" });
    }
    const quotation = await QuotationService.getQuotationById(quotationId);
    if (!quotation) return res.status(404).json({ error: "المقايسة غير موجودة" });
    res.json(quotation);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.post("/api/quotations", authMiddleware, requireRole(["ADMIN", "EMPLOYEE"]), async (req: Request, res: Response) => {
  try {
    const quotation = await QuotationService.createQuotation(req.body);
    res.status(201).json(quotation);
  } catch (error: any) {
    sendClientError(res, error);
  }
});

app.post("/api/quotations/:id/convert", authMiddleware, requireRole(["ADMIN", "EMPLOYEE"]), async (req: Request, res: Response) => {
  try {
    const quotationId = Number(req.params.id);
    if (!Number.isInteger(quotationId) || quotationId <= 0) {
      return res.status(400).json({ error: "معرّف المقايسة غير صالح" });
    }
    const { address, fulfillmentSource } = req.body;
    const result = await QuotationService.convertQuotationToOrder(
      quotationId,
      address,
      fulfillmentSource
    );
    res.json(result);
  } catch (error: any) {
    sendClientError(res, error);
  }
});

app.get("/api/quotations/:id/html", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (req: Request, res: Response) => {
  try {
    const quotationId = Number(req.params.id);
    if (!Number.isInteger(quotationId) || quotationId <= 0) {
      return res.status(400).send("معرّف المقايسة غير صالح");
    }
    await QuotationService.renderQuotationHtml(quotationId, res);
  } catch (error: any) {
    console.error("Quotation render error:", error);
    res.status(500).send("فشل عرض المقايسة، يرجى المحاولة لاحقاً");
  }
});

// ══════════════════════════════════════════════════════════════
// 3.6. تتبع الضمان والصيانة للأجهزة (Warranty & Maintenance API)
// ══════════════════════════════════════════════════════════════
app.get("/api/warranties", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (_req: Request, res: Response) => {
  try {
    const warranties = await WarrantyService.getAllWarranties();
    res.json(warranties);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.post("/api/warranties", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (req: Request, res: Response) => {
  try {
    const { customerName, customerPhone, productName, serialNumber, warrantyMonths } = req.body;
    if (!customerName || !customerPhone || !productName) {
      return res.status(400).json({ error: "اسم العميل، الهاتف، واسم الجهاز مطلوبة لإصدار الضمان" });
    }
    const safeWarrantyMonths = warrantyMonths === undefined || warrantyMonths === null || warrantyMonths === ""
      ? 12
      : Number(warrantyMonths);
    if (!Number.isInteger(safeWarrantyMonths) || safeWarrantyMonths < 0) {
      return res.status(400).json({ error: "مدة الضمان يجب أن تكون رقماً صحيحاً غير سالب" });
    }
    const warranty = await WarrantyService.registerWarranty({
      customerName,
      customerPhone,
      productName,
      serialNumber,
      warrantyMonths: safeWarrantyMonths,
    });
    res.status(201).json(warranty);
  } catch (error: any) {
    sendClientError(res, error);
  }
});

app.put("/api/warranties/:id", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const updated = await WarrantyService.updateWarranty(Number(id), req.body);
    res.json(updated);
  } catch (error: any) {
    sendClientError(res, error);
  }
});

app.delete("/api/warranties/:id", authMiddleware, requireRole(["ADMIN"]), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await WarrantyService.deleteWarranty(Number(id));
    res.json({ success: true, message: "تم حذف بطاقة الضمان بنجاح" });
  } catch (error: any) {
    sendClientError(res, error);
  }
});

app.get("/api/warranties/search", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (req: Request, res: Response) => {
  try {
    const q = req.query.q as string;
    if (!q) return res.status(400).json({ error: "معيار البحث مطلوب" });
    const results = await WarrantyService.searchWarranty(q);
    res.json(results);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.post("/api/warranties/tickets", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (req: Request, res: Response) => {
  try {
    const { warrantyId, issueDescription } = req.body;
    if (!warrantyId || !issueDescription) {
      return res.status(400).json({ error: "معرف الضمان ووصف العطل مطلوبان" });
    }
    const ticket = await WarrantyService.createMaintenanceTicket({
      warrantyId: Number(warrantyId),
      issueDescription: String(issueDescription),
    });
    res.status(201).json(ticket);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.patch("/api/warranties/tickets/:id", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { status, actionTaken } = req.body;
    const updated = await WarrantyService.updateTicketStatus(Number(id), { status, actionTaken });
    res.json(updated);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// --- 4. إدارة طاقم العمل والصلاحيات (Staff / RBAC APIs) ---
app.get("/api/staff", authMiddleware, requireRole(["ADMIN"]), async (_req: Request, res: Response) => {
  try {
    const staff = await prisma.staff.findMany({
      orderBy: { id: "asc" },
      select: {
        id: true,
        username: true,
        name: true,
        role: true,
        staffType: true,
        phone: true,
        deliveryZones: true,
        baseSalary: true,
        commissionPerOrder: true,
        isActive: true,
        createdAt: true,
      },
    });
    res.json(staff);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.post("/api/staff", authMiddleware, requireRole(["ADMIN"]), async (req: Request, res: Response) => {
  try {
    const { username, name, role, pin, phone, deliveryZones, baseSalary, commissionPerOrder } = req.body;
    if (!username || !name || !role) {
      return res.status(400).json({ error: "اسم المستخدم والاسم الكامل والصلاحية مطلوبة" });
    }

    const normalizedRole = String(role).toUpperCase();
    if (!["ADMIN", "SUPPORT", "EMPLOYEE", "DELIVERY"].includes(normalizedRole)) {
      return res.status(400).json({ error: "الصلاحية المطلوبة غير صالحة" });
    }
    const rawPin = String(pin ?? "").trim();
    if (rawPin.length < 4 || rawPin.length > 128) {
      return res.status(400).json({ error: "رمز الدخول (PIN) مطلوب ويجب أن يكون 4 أحرف على الأقل" });
    }

    const newStaff = await prisma.staff.create({
      data: {
        username: String(username).trim().toLowerCase(),
        name: String(name).trim(),
        role: normalizedRole,
        pin: await bcrypt.hash(rawPin, 12),
        phone: phone ? String(phone).trim() : null,
        deliveryZones: deliveryZones ? String(deliveryZones).trim() : null,
        baseSalary: baseSalary ? Number(baseSalary) : 0,
        commissionPerOrder: commissionPerOrder ? Number(commissionPerOrder) : 0,
      },
      select: {
        id: true,
        username: true,
        name: true,
        role: true,
        staffType: true,
        phone: true,
        deliveryZones: true,
        baseSalary: true,
        commissionPerOrder: true,
        createdAt: true,
      },
    });
    res.status(201).json(newStaff);
  } catch (error: any) {
    res.status(400).json({ error: "اسم المستخدم مسجل مسبقاً أو بيانات غير صحيحة" });
  }
});

app.put("/api/staff/:id", authMiddleware, requireRole(["ADMIN"]), async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const staffId = Number(id);
    if (!Number.isInteger(staffId) || staffId <= 0) {
      return res.status(400).json({ error: "معرّف المستخدم غير صالح" });
    }
    const { name, role, pin, phone, deliveryZones, baseSalary, commissionPerOrder, isActive } = req.body;

    const normalizedRole = role ? String(role).toUpperCase() : undefined;
    if (normalizedRole && !["ADMIN", "SUPPORT", "EMPLOYEE", "DELIVERY"].includes(normalizedRole)) {
      return res.status(400).json({ error: "الصلاحية المطلوبة غير صالحة" });
    }
    const rawPin = pin !== undefined ? String(pin).trim() : "";
    if (pin !== undefined && (rawPin.length < 4 || rawPin.length > 128)) {
      return res.status(400).json({ error: "رمز الدخول (PIN) يجب أن يكون 4 أحرف على الأقل" });
    }

    // Prevent locking the organisation out by demoting the last remaining admin.
    if (normalizedRole && normalizedRole !== "ADMIN") {
      const target = await prisma.staff.findUnique({
        where: { id: staffId },
        select: { role: true },
      });
      if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });
      if (target.role === "ADMIN") {
        const adminCount = await prisma.staff.count({ where: { role: "ADMIN" } });
        if (adminCount <= 1) {
          return res.status(400).json({ error: "لا يمكن تغيير صلاحية آخر حساب مدير في النظام" });
        }
      }
    }

    // منع تعطيل آخر مدير نشط (بديل الحذف الآمن للمستخدمين المرتبطين ببيانات).
    if (isActive === false) {
      const target = await prisma.staff.findUnique({
        where: { id: staffId },
        select: { role: true, isActive: true },
      });
      if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });
      if (target.role === "ADMIN" && target.isActive) {
        const activeAdmins = await prisma.staff.count({ where: { role: "ADMIN", isActive: true } });
        if (activeAdmins <= 1) {
          return res.status(400).json({ error: "لا يمكن تعطيل آخر حساب مدير نشط في النظام" });
        }
      }
    }

    const updated = await prisma.staff.update({
      where: { id: staffId },
      data: {
        ...(name && { name: String(name).trim() }),
        ...(normalizedRole && { role: normalizedRole }),
        ...(rawPin && { pin: await bcrypt.hash(rawPin, 12) }),
        ...(phone !== undefined && { phone: phone ? String(phone).trim() : null }),
        ...(deliveryZones !== undefined && { deliveryZones: deliveryZones ? String(deliveryZones).trim() : null }),
        ...(baseSalary !== undefined && { baseSalary: Number(baseSalary) }),
        ...(commissionPerOrder !== undefined && { commissionPerOrder: Number(commissionPerOrder) }),
        ...(isActive !== undefined && { isActive: Boolean(isActive) }),
        // أي تغيير في الدور/الحالة/PIN يبطل كل الجلسات القديمة فوراً.
        ...((normalizedRole || rawPin || isActive !== undefined) && { tokenVersion: { increment: 1 } }),
      },
      select: {
        id: true,
        username: true,
        name: true,
        role: true,
        staffType: true,
        phone: true,
        deliveryZones: true,
        baseSalary: true,
        commissionPerOrder: true,
        createdAt: true,
      },
    });
    res.json(updated);
  } catch (error: any) {
    sendClientError(res, error);
  }
});

// الحقول المرتبطة بجدول Staff والتي تمنع الحذف النهائي (Foreign Keys).
// نعرضها بالعربي بدل رسالة Prisma العامة (P2003) عشان الأدمن يعرف يعمل إيه.
const STAFF_DELETE_LINKED_FIELDS: ReadonlyArray<readonly [string, string]> = [
  ["assignedOrders", "أوردرات توصيل مسندة"],
  ["repLoads", "تحميلات/عهد مناديب"],
  ["issuedLoads", "تحميلات/عهد أصدرها"],
  ["driverConfirmedLoads", "تحميلات أكدها كسائق"],
  ["custodyLedgers", "قيود عهدة"],
  ["createdCustodyLogs", "قيود عهدة أنشأها"],
  ["productUnits", "وحدات منتجات (سيريالات)"],
  ["assignedMerchants", "معارض/تجار مسندة"],
  ["createdMerchants", "معارض/تجار أضافها"],
  ["visits", "زيارات ميدانية"],
  ["tripLocationUpdates", "تحديثات مواقع رحلات"],
  ["repOrders", "أوردرات ميدانية"],
  ["cashHandovers", "توريدات نقدية"],
  ["reviewedHandovers", "توريدات نقدية راجعها"],
  ["attendances", "سجلات حضور"],
  ["repRoutes", "خطوط سير"],
  ["createdRepRoutes", "خطوط سير أنشأها"],
  ["driverTrips", "رحلات كسائق"],
  ["repTrips", "رحلات كمندوب"],
  ["supervisorTrips", "رحلات كمشرف"],
  ["createdTrips", "رحلات أنشأها"],
  ["preparedLoadSheets", "كشوف تحميل جهزها"],
  ["checkedLoadSheets", "كشوف تحميل راجعها"],
  ["approvedLoadSheets", "كشوف تحميل اعتمدها"],
  ["verifiedLocations", "مواقع عملاء تم التحقق منها"],
  ["auditLogs", "سجلات تدقيق (Audit Log)"],
];

function describeLinkedStaffRecords(counts: unknown): string[] {
  if (!counts || typeof counts !== "object") return [];
  const record = counts as Record<string, unknown>;
  const labels: string[] = [];
  for (const [key, label] of STAFF_DELETE_LINKED_FIELDS) {
    const count = Number(record[key] ?? 0);
    if (Number.isFinite(count) && count > 0) labels.push(`${label} (${count})`);
  }
  return labels;
}

app.delete("/api/staff/:id", authMiddleware, requireRole(["ADMIN"]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const staffId = Number(req.params.id);
    if (!Number.isInteger(staffId) || staffId <= 0) {
      return res.status(400).json({ error: "معرّف المستخدم غير صالح" });
    }
    if (staffId === req.user?.id) {
      return res.status(400).json({ error: "لا يمكنك حذف حسابك الحالي" });
    }

    const target = await prisma.staff.findUnique({
      where: { id: staffId },
      select: {
        role: true,
        _count: {
          select: {
            assignedOrders: true,
            verifiedLocations: true,
            auditLogs: true,
            repLoads: true,
            issuedLoads: true,
            driverConfirmedLoads: true,
            custodyLedgers: true,
            createdCustodyLogs: true,
            productUnits: true,
            assignedMerchants: true,
            createdMerchants: true,
            visits: true,
            tripLocationUpdates: true,
            repOrders: true,
            cashHandovers: true,
            reviewedHandovers: true,
            attendances: true,
            repRoutes: true,
            createdRepRoutes: true,
            driverTrips: true,
            repTrips: true,
            supervisorTrips: true,
            createdTrips: true,
            preparedLoadSheets: true,
            checkedLoadSheets: true,
            approvedLoadSheets: true,
          },
        },
      },
    });
    if (!target) return res.status(404).json({ error: "المستخدم غير موجود" });

    if (target.role === "ADMIN") {
      const adminCount = await prisma.staff.count({ where: { role: "ADMIN" } });
      if (adminCount <= 1) {
        return res.status(400).json({ error: "لا يمكن حذف آخر حساب مدير في النظام" });
      }
    }

    // سبب مباشر بدل ما ننتظر فشل الـ FK ونرجّع رسالة عامة.
    const linked = describeLinkedStaffRecords(target._count);
    if (linked.length > 0) {
      return res.status(409).json({
        error: `لا يمكن حذف المستخدم لوجود بيانات مرتبطة به: ${linked.join("، ")}. انقل البيانات لمستخدم آخر أو عطّل الحساب (تعطيل المستخدم) بدلاً من الحذف.`,
        linked,
      });
    }

    await prisma.staff.delete({ where: { id: staffId } });
    await safeAudit({ action: "DELETE_STAFF", entityType: "staff", entityId: staffId, performedById: req.user?.id ?? null, details: { role: target.role } });
    res.json({ success: true, message: "تم حذف المستخدم بنجاح" });
  } catch (error: any) {
    // سباق نادر: بيانات اتضافت بين الفحص والحذف، أو قيد FK مش موجود في العدّاد.
    if (error?.code === "P2003" || error?.code === "P2014") {
      const constraint = String(error?.meta?.field_name || error?.meta?.constraint || "");
      console.error("Staff delete blocked by FK constraint:", constraint || error?.message);
      return res.status(409).json({
        error:
          "لا يمكن حذف المستخدم لوجود بيانات مرتبطة به (أوردرات، عهدة، تحميلات، خطوط سير، رحلات...). انقل البيانات لمستخدم آخر أو عطّل الحساب بدلاً من الحذف.",
      });
    }
    if (error?.code === "P2025") {
      return res.status(404).json({ error: "المستخدم غير موجود" });
    }
    sendClientError(res, error);
  }
});

// --- 4. الواتساب (WhatsApp Status & Pairing Code) ---
app.get("/api/whatsapp/status", authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const status = getWhatsAppStatus();
  // SECURITY: the QR/pairing code can link the business WhatsApp to a new
  // device. Only admins may see it; other staff get the connection state only.
  if (req.user?.role === "ADMIN") {
    return res.json(status);
  }
  return res.json({ isConnected: status.isConnected, enabled: status.enabled, status: status.status });
});

app.post("/api/whatsapp/pairing-code", authMiddleware, requireRole(["ADMIN"]), pairingLimiter, async (req: Request, res: Response) => {
  try {
    const phone = typeof req.body?.phone === "string" ? req.body.phone : "";
    const normalizedPhone = phone.replace(/[\s-]/g, "");
    if (!/^\+?\d{10,15}$/.test(normalizedPhone)) {
      return res.status(400).json({
        error: "رقم الهاتف غير صالح. اكتبه بالصيغة الدولية مثل +201221584153 أو المحلية 01221584153.",
      });
    }

    const result = await requestPairingCode(normalizedPhone);
    if (!result.success) {
      const msg = result.error || "تعذر طلب كود الاقتران حالياً";
      // فقط أخطاء الإدخال الحقيقية تكون 400. أخطاء الجلسة/السوكيت لازم تكون
      // 409 أو 503 حتى لا تظهر في الواجهة كـ "Bad Request" غامض.
      const status =
        result.reason === "CONNECTED" || result.reason === "SESSION_RELINK_REQUIRED"
          ? 409
          : result.reason === "DISABLED" ||
            result.reason === "NOT_READY" ||
            result.reason === "CONNECTION_ERROR"
          ? 503
          : result.reason === "INVALID_PHONE"
          ? 400
          : /متصل بالفعل|إعادة ربط/.test(msg)
          ? 409
          : /غير مهيأة|غير متاحة|بعد لحظات|غير جاهزة|تعذر الاتصال|لم يكتمل/.test(msg)
          ? 503
          : 400;
      return res.status(status).json({ error: msg, reason: result.reason });
    }
    return res.json({ success: true, code: result.code });
  } catch (error) {
    console.error("Pairing code request failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return res.status(503).json({ error: "خدمة الواتساب غير متاحة حالياً" });
  }
});

// 📍 استعراض الإحداثيات والمواقع الملتقطة من رسائل واتساب (B2B & Retail GPS Feed)
app.get("/api/whatsapp/locations", authMiddleware, (_req: Request, res: Response) => {
  const locations = getCapturedWhatsAppLocations();
  return res.json({ success: true, count: locations.length, data: locations });
});

// 🗑️ مسح اللوكيشنات: إجراء إداري فقط، كان مفتوحاً لأي زائر.
app.delete(
  "/api/whatsapp/locations",
  authMiddleware,
  requireRole(["ADMIN"]),
  (_req: Request, res: Response) => {
    clearCapturedWhatsAppLocations();
    return res.json({ success: true, message: "تم مسح جميع لوكيشنات الواتساب بنجاح" });
  }
);

app.post(
  "/api/whatsapp/locations/clear",
  authMiddleware,
  requireRole(["ADMIN"]),
  (_req: Request, res: Response) => {
    clearCapturedWhatsAppLocations();
    return res.json({ success: true, message: "تم مسح جميع لوكيشنات الواتساب بنجاح" });
  }
);

// --- 5. إدارة الدعم البشري والتحويل اليدوي (Live Agent Handover API) ---
app.get("/api/handover", authMiddleware, requireRole(["ADMIN", "SUPPORT"]), async (_req: Request, res: Response) => {
  try {
    const sessions = await prisma.customerSession.findMany({
      orderBy: { updatedAt: "desc" },
    });
    res.json(sessions);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.post("/api/handover/:phone/toggle", authMiddleware, requireRole(["ADMIN", "SUPPORT"]), async (req: Request, res: Response) => {
  try {
    const { phone } = req.params;
    const { isHumanNeeded } = req.body;
    const cleanPhone = phone.replace(/[^0-9]/g, "");

    await setCustomerHumanHandover(cleanPhone, Boolean(isHumanNeeded));
    res.json({ success: true, phone: cleanPhone, isHumanNeeded: Boolean(isHumanNeeded) });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// ══════════════════════════════════════════════════════════════
// 6. إدارة المصروفات والخزنة النقدية (Expenses & Cash Drawer APIs)
// ══════════════════════════════════════════════════════════════
app.get("/api/expenses", authMiddleware, requireRole(["ADMIN", "EMPLOYEE"]), async (_req: Request, res: Response) => {
  try {
    const expenses = await prisma.expense.findMany({
      orderBy: { createdAt: "desc" },
    });
    res.json(expenses);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.post("/api/expenses", authMiddleware, requireRole(["ADMIN", "EMPLOYEE"]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { amount, category, notes } = req.body;
    if (!amount || isNaN(Number(amount)) || Number(amount) <= 0) {
      return res.status(400).json({ error: "المبلغ مطلوب ويجب أن يكون رقماً موجباً" });
    }

    const expense = await prisma.expense.create({
      data: {
        amount: Number(amount),
        category: category ? String(category).trim() : "عام",
        notes: notes ? String(notes).trim() : null,
        // Never trust a client-provided "createdBy" value (audit-trail spoofing).
        createdBy: req.user?.username || "unknown",
      },
    });
    res.status(201).json(expense);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.delete("/api/expenses/:id", authMiddleware, requireRole(["ADMIN"]), async (req: AuthenticatedRequest, res: Response) => {
  try {
    const { id } = req.params;
    const expenseId = Number(id);
    await prisma.expense.delete({
      where: { id: expenseId },
    });
    await safeAudit({ action: "DELETE_EXPENSE", entityType: "expense", entityId: expenseId, performedById: (req as any).user?.id ?? null });
    res.json({ success: true, message: "تم حذف المصروف بنجاح" });
  } catch (error: any) {
    sendClientError(res, error);
  }
});

// تقرير الخزنة الذكية المباشر (Smart Cash Drawer)
app.get("/api/cash-drawer", authMiddleware, requireRole(["ADMIN", "EMPLOYEE"]), async (_req: Request, res: Response) => {
  try {
    // 1. حساب مبيعات الطلبات المكتملة وهامش الربح
    const completedOrders = await prisma.order.findMany({
      where: { status: "Completed" },
      select: { total: true, profitMargin: true, createdAt: true },
    });
    const totalCollectedCash = completedOrders.reduce((sum, o) => sum + o.total, 0);
    const totalProfitMargin = completedOrders.reduce((sum, o) => sum + (o.profitMargin || 0), 0);

    // 2. حساب إجمالي المصروفات
    const allExpenses = await prisma.expense.findMany();
    const totalExpenses = allExpenses.reduce((sum, e) => sum + e.amount, 0);

    // 3. صافي الخزنة الحالي
    const netCash = totalCollectedCash - totalExpenses;

    // 4. إحصائيات اليوم (Today Stats)
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    const todayOrders = completedOrders.filter((o) => new Date(o.createdAt) >= todayStart);
    const todayCollectedCash = todayOrders.reduce((sum, o) => sum + o.total, 0);
    const todayProfitMargin = todayOrders.reduce((sum, o) => sum + (o.profitMargin || 0), 0);

    const todayExpensesList = allExpenses.filter((e) => new Date(e.createdAt) >= todayStart);
    const todayExpenses = todayExpensesList.reduce((sum, e) => sum + e.amount, 0);
    const todayNetCash = todayCollectedCash - todayExpenses;

    // 5. تصنيف المصروفات
    const categoryBreakdown: Record<string, number> = {};
    for (const exp of allExpenses) {
      categoryBreakdown[exp.category] = (categoryBreakdown[exp.category] || 0) + exp.amount;
    }

    res.json({
      totalCollectedCash,
      totalExpenses,
      netCash,
      totalProfitMargin,
      todayProfitMargin,
      todayCollectedCash,
      todayExpenses,
      todayNetCash,
      completedOrdersCount: completedOrders.length,
      expensesCount: allExpenses.length,
      categoryBreakdown,
    });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// ══════════════════════════════════════════════════════════════
// 7. إدارة سجل العملاء و CRM (Customer Profile & History APIs)
// ══════════════════════════════════════════════════════════════
app.get("/api/customers", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (_req: Request, res: Response) => {
  try {
    const customers = await CustomerService.getAllCustomers();
    res.json(customers);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.get("/api/customers/:phone", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), async (req: Request, res: Response) => {
  try {
    const { phone } = req.params;
    const profile = await CustomerService.getCustomerProfile(phone);
    res.json(profile);
  } catch (error: any) {
    sendServerError(res, error);
  }
});

// ══════════════════════════════════════════════════════════════
// 8. التكامل المباشر مع متجر MG Group الإلكتروني (Vercel Store)
// ══════════════════════════════════════════════════════════════
app.get("/api/integrations/store-info", async (_req: Request, res: Response) => {
  try {
    const productsCount = await prisma.product.count();
    res.json({
      storeUrl: VERCEL_STORE_URL,
      productsCatalogUrl: `${VERCEL_STORE_URL}/#/products`,
      webhookEndpoint: `/api/orders`,
      productsCount,
      status: "connected",
    });
  } catch (error: any) {
    sendServerError(res, error);
  }
});

app.post(
  "/api/integrations/sync-vercel-products",
  authMiddleware,
  requireRole(["ADMIN"]),
  async (_req: Request, res: Response) => {
  try {
    const response = await fetch(`${VERCEL_STORE_URL}/api/products`, {
      signal: AbortSignal.timeout(60000),
    });
    if (!response.ok) {
      throw new Error(`فشل الاتصال بمتجر MG Group: ${response.status}`);
    }

    const data = (await response.json()) as { products: any[]; categories: string[] };
    if (!data || !Array.isArray(data.products)) {
      return res.status(502).json({ error: "استجابة المتجر الخارجي غير صالحة" });
    }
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

      // استخراج رابط أو بيانات الصورة المتاحة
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

    res.json({
      success: true,
      message: `تمت مزامنة كتالوج منتجات MG Group بنجاح (${data.products.length} جهاز كهربائي)`,
      added,
      updated,
      total: await prisma.product.count(),
    });
  } catch (error: any) {
    sendServerError(res, error);
  }
  }
);

// كل ما فات من مسارات: JSON 404 بدل صفحة HTML، ومعالج أخطاء مركزي أخير.
const frontendDist = path.join(process.cwd(), "frontend", "dist");
if (fs.existsSync(frontendDist)) {
  app.use(express.static(frontendDist));
  app.get("*", (req: Request, res: Response, next: any) => {
    if (req.path.startsWith("/api") || req.path.startsWith("/uploads")) return next();
    res.sendFile(path.join(frontendDist, "index.html"));
  });
}

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: "المسار المطلوب غير موجود" });
});

app.use((err: any, _req: Request, res: Response, _next: any) => {
  console.error("Unhandled API error:", err);
  if (res.headersSent) return;
  const status = Number(err?.status) >= 400 && Number(err?.status) < 500 ? Number(err.status) : 500;
  res.status(status).json({
    error: status === 500 ? "حدث خطأ داخلي في الخادم، يرجى المحاولة لاحقاً" : String(err?.message || "فشل الطلب"),
  });
});

httpServer = app.listen(PORT, () => {
  console.log(`🚀 السيرفر التجاري شغال بنجاح على: http://localhost:${PORT}`);
});

process.once("SIGTERM", () => void gracefulShutdown(0));
process.once("SIGINT", () => void gracefulShutdown(0));
