import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
} from "@whiskeysockets/baileys";
import qrcode from "qrcode-terminal";
import fs from "fs";
import path from "path";
import prisma from "./prisma";
import { botStateGet, botStateSet, botStateDelete } from "./botStateStore";
import {
  askGeminiWithIntent,
  extractOrderFromFreeText,
  extractPhoneFromText,
  findProductByName,
} from "./geminiService";
import { OrderService } from "./orderService";
import { isMessagingBotsEnabled } from "./env";
import { notifyAdminHumanHandover, sendAdminDirectAlert, escapeMarkdown, maskPhone, truncateText } from "./adminNotifier";
import { CustomerService } from "./customerService";
import { CatalogService } from "./catalogService";
import {
  resolveServedAreaFromCoords,
  resolveServedAreaFromText,
  normalizeToServedArea,
  isServedArea,
} from "./serviceAreas";

let currentQR: string | null = null;
let currentPairingCode: string | null = null;
let isConnected = false;
let waSock: any = null;
let reconnectTimer: NodeJS.Timeout | null = null;
let reconnectAttempt = 0;
let connectInProgress = false;
let lastDisconnectCode: number | null = null;
let lastConnectionError: string | null = null;
// connected واجهة واتساب قد تكون مفتوحة فعلياً (socket) لكن الاتصال منقطع internalياً،
// فبنحتاج علم مستقل عشان طلب كود الاقتران ما يتحولش لـ "Connection Closed".
let socketUsable = false;
// بعد 401/loggedOut بترجع واتساب 401 مع كل محاولة اتصال بالجلسة القديمة.
// بنوقف إعادة المحاولة التلقائية ونطلب من الأدمن إعادة الربط من اللوحة،
// عشان مايحصلش reconnect storm يستهلك السيرفر ويتم رفضنا من واتساب.
let requiresManualRelink = false;
let autoRelinkAttempts = 0;
const AUTH_DIR = process.env.AUTH_FOLDER || "auth_info_baileys";

/**
 * Clears Baileys auth state files WITHOUT deleting AUTH_DIR itself.
 * AUTH_DIR is often a Docker bind mount (./auth_info_baileys); rmdir on the
 * mount point fails with EACCES on Windows/Docker Desktop, which previously
 * blocked relinking completely (no QR and pairing code always failed).
 */
function clearAuthFolder(): { ok: boolean; error?: string } {
  try {
    if (!fs.existsSync(AUTH_DIR)) return { ok: true };
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(AUTH_DIR);
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
    const failed: string[] = [];
    for (const name of entries) {
      try {
        fs.rmSync(path.join(AUTH_DIR, name), { recursive: true, force: true });
      } catch {
        failed.push(name);
      }
    }
    if (failed.length > 0) {
      return { ok: false, error: `تعذر حذف ملفات: ${failed.slice(0, 5).join(", ")}` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function scheduleWhatsAppReconnect(statusCode?: number): void {
  // loggedOut/401 and connectionReplaced/440 require operator action and
  // must not loop forever. A 440 means another WhatsApp session replaced
  // this socket, so reconnecting immediately creates a reconnect storm.
  if (
    statusCode === DisconnectReason.loggedOut ||
    statusCode === DisconnectReason.connectionReplaced ||
    statusCode === 401 ||
    statusCode === 440
  ) return;
  if (reconnectTimer || connectInProgress || isConnected) return;

  const delay = Math.min(60_000, 2_000 * 2 ** Math.min(reconnectAttempt++, 5));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectToWhatsApp();
  }, delay);
}

// كاشف هل الـ JID رقم هاتف حقيقي أم LID (معرف واتساب داخلي)
// الـ LID عادةً رقم طويل جداً (أكثر من 15 خانة) أو يحتوي على @lid
function isRealPhoneNumber(jidOrPhone: string): boolean {
  const localPart = jidOrPhone.replace(/@(s\.whatsapp\.net|lid)$/, "");
  // معرفات LID/Group بتحتوي حروف أو أرقام كتير — مش أرقام هواتف،
  // ولو استخدمناها كـ phone هتظهر كـ "8525384655a54..." في قائمة المعارض.
  if (!/^\d+$/.test(localPart)) return false;
  // رقم الهاتف الدولي الحقيقي بين 7 و 15 خانة (معيار E.164)
  return localPart.length >= 7 && localPart.length <= 15;
}

// دالة إرسال آمنة تحمي السيرفر من أي Crash أو انقطاع مفاجئ في المقبس
async function safeSendMessage(sock: any, jid: string, content: any): Promise<boolean> {
  try {
    if (!sock) return false;
    await sock.sendMessage(jid, content);
    return true;
  } catch (err: any) {
    console.error(`⚠️ فشل إرسال رسالة واتساب إلى (${jid}):`, err?.message || err);
    return false;
  }
}

/**
 * 🚀 دالة إرسال رسالة نصية لأي عميل على الواتساب (Telegram-to-WhatsApp Two-Way Bridge)
 */
export async function sendWhatsAppTextMessage(
  recipientPhoneOrJid: string,
  text: string
): Promise<{ success: boolean; error?: string }> {
  if (!waSock || !isConnected) {
    return { success: false, error: "بوت الواتساب غير متصل حالياً بالسيرفر" };
  }

  let clean = recipientPhoneOrJid.replace(/[^0-9]/g, "");
  if (clean.startsWith("01") && clean.length === 11) {
    clean = "20" + clean.slice(1);
  }

  if (clean.length < 8) {
    return { success: false, error: "رقم الهاتف غير صالح" };
  }

  const targetJid = clean.includes("@") ? clean : `${clean}@s.whatsapp.net`;
  const sent = await safeSendMessage(waSock, targetJid, { text });
  return { success: sent, error: sent ? undefined : "فشل إرسال رسالة الواتساب" };
}

// نظام الجلسات التفاعلية للواتساب (Interactive WhatsApp Sessions)
// أضفنا مرحلة WAITING_FOR_PHONE مثل التليجرام
interface WhatsAppSession {
  step: "IDLE" | "WAITING_FOR_PRODUCT_SELECTION" | "WAITING_FOR_QUANTITY" | "WAITING_FOR_NAME" | "WAITING_FOR_PHONE" | "WAITING_FOR_ADDRESS" | "WAITING_FOR_CONFIRM";
  products?: { id: number; name: string; price: number; stock: number }[];
  selectedProduct?: { id: number; name: string; price: number; stock: number };
  quantity?: number;
  customerName?: string;
  customerPhone?: string;
  customerAddress?: string;
  lastActivity: number;
  // 🆕 آخر منتج شافه العميل (للـ Keyword Matching بدون AI)
  lastViewedProduct?: { id: number; name: string; price: number; stock: number };
  // 🆕 وضع الدعم البشري (Live Agent Handover)
  isHumanNeeded?: boolean;
  // 🆕 عنوان مقترح من سجل العميل السابق (CRM)
  suggestedAddress?: string;
  // 🆕 الصفحة الحالية في قائمة المنتجات (Pagination)
  currentPage?: number;
  // 🆕 كل المنتجات المتاحة (للـ Pagination)
  allProducts?: { id: number; name: string; price: number; wholesalePrice?: number | null; warrantyMonths: number; stock: number }[];
  // 🆕 سياق الإعلان أو البوست (Click-to-WhatsApp Ads / Facebook Post)
  isFromPostOrAd?: boolean;
  adContext?: string;
  adProductName?: string;
}

// ══════════════════════════════════════════════════════════════
// 👨‍💼 كلمات طلب التحويل للدعم البشري (Live Agent Handover)
// ══════════════════════════════════════════════════════════════
const HUMAN_REQUEST_KEYWORDS = [
  /موظف/i, /خدمة عملاء/i, /خدمه عملاء/i, /بني آدم/i, /بني ادم/i, /شخص حقيقي/i, 
  /كلمني بشري/i, /مسؤول/i, /مسئول/i, /الدعم الفني/i, /الدعم/i, /إنسان/i, /انسان/i,
  /تحدث مع موظف/i, /عايز اكلم حد/i, /عاوز اكلم حد/i, /خدمه العملاء/i, /خدمة العملاء/i,
  /محادثة بشرية/i, /محتاج شخص/i, /حولني لموظف/i
];

function isHumanSupportRequested(msg: string): boolean {
  return HUMAN_REQUEST_KEYWORDS.some((rgx) => rgx.test(msg));
}

/**
 * دالة لتعديل وضع الدعم البشري للعميل في الذاكرة وقاعدة البيانات
 */
export async function setCustomerHumanHandover(phone: string, isHumanNeeded: boolean): Promise<boolean> {
  const session = whatsappSessions.get(phone);
  if (session) {
    session.isHumanNeeded = isHumanNeeded;
  }
  try {
    await prisma.customerSession.upsert({
      where: { phone },
      update: { isHumanNeeded },
      create: { phone, isHumanNeeded },
    });
    return true;
  } catch (err: any) {
    console.error("Error setting customer handover:", err.message);
    return false;
  }
}

// ══════════════════════════════════════════════════════════════
// 🎯 Keyword Matching — كلمات نية الشراء الصريحة
// بتشتغل قبل الـ AI تماماً وبتوفر وقت الاستجابة
// ══════════════════════════════════════════════════════════════
function normalizeArabic(str: string): string {
  return str
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .toLowerCase()
    .trim();
}

/**
 * يكشف هل رسالة العميل تعبر عن نية شراء صريحة؟ (مع دعم اللهجة المصرية والأخطاء الإملائية)
 */
function hasPurchaseIntent(message: string): boolean {
  const norm = normalizeArabic(message);
  return /(اطلب|أطلب|طلب|عايز|عاوز|اشتري|أشتري|شراء|محتاج|محتاجه|هات|هاته|هاخد|هآخد|احجز|حجز|اوردر|أوردر|حابب|واحد|واحدة|وحد|ابعت|ابعتهولي|ناوي|عايزه|عاوزه)/i.test(
    norm
  );
}

const whatsappSessions = new Map<string, WhatsAppSession>();
// قفل المستخدمين النشطين لمنع معالجة الرسائل المتزامنة في نفس اللحظة (Debounce / Throttling)
const processingSenders = new Set<string>();
// طابور صغير لكل مرسل حتى لا تُسقط الرسائل السريعة أثناء معالجة الرسالة السابقة.
const senderQueues = new Map<string, any[]>();
const MAX_PENDING_MESSAGES_PER_SENDER = 3;
// تتبع آخر وقت اتصال بالذكاء الاصطناعي لكل مستخدم لمنع سبام الـ API
const lastAiRequest = new Map<string, number>();

const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_WHATSAPP_SESSIONS = 5_000;

function persistWASession(phone: string, session: WhatsAppSession) {
  void botStateSet(`wa:sess:${phone}`, "wa_session", session, SESSION_TTL_MS);
}

function proxiedWASession(phone: string, session: WhatsAppSession): WhatsAppSession {
  const proxied = new Proxy(session, {
    set(target, prop, value) {
      (target as any)[prop] = value;
      persistWASession(phone, target);
      return true;
    },
    deleteProperty(target, prop) {
      delete (target as any)[prop];
      persistWASession(phone, target);
      return true;
    },
  });
  return proxied;
}

function sweepWhatsAppMemory(): void {
  const now = Date.now();
  for (const [phone, session] of whatsappSessions) {
    if (now - session.lastActivity > SESSION_TTL_MS) {
      whatsappSessions.delete(phone);
      void botStateDelete(`wa:sess:${phone}`);
    }
  }
  for (const [phone, lastRequest] of lastAiRequest) {
    if (now - lastRequest > 10 * 60 * 1000) {
      lastAiRequest.delete(phone);
    }
  }
  for (const [phone, queued] of senderQueues) {
    if (!processingSenders.has(phone) && queued.length === 0) {
      senderQueues.delete(phone);
    }
  }
  while (whatsappSessions.size > MAX_WHATSAPP_SESSIONS) {
    const oldestPhone = whatsappSessions.keys().next().value;
    if (!oldestPhone) break;
    whatsappSessions.delete(oldestPhone);
  }
}

const sessionSweepTimer = setInterval(sweepWhatsAppMemory, 5 * 60 * 1000);
sessionSweepTimer.unref();

async function getWASession(phone: string): Promise<WhatsAppSession> {
  const now = Date.now();
  const session = whatsappSessions.get(phone);
  if (session && (now - session.lastActivity <= SESSION_TTL_MS)) {
    session.lastActivity = now;
    persistWASession(phone, session);
    return session;
  }
  const stored = await botStateGet<WhatsAppSession>(`wa:sess:${phone}`);
  if (stored && typeof stored === "object" && (now - Number((stored as any).lastActivity || 0) <= SESSION_TTL_MS)) {
    const revived = proxiedWASession(phone, { ...stored, lastActivity: now } as WhatsAppSession);
    whatsappSessions.set(phone, revived);
    persistWASession(phone, revived);
    return revived;
  }
  const newSession = proxiedWASession(phone, { step: "IDLE", lastActivity: now });
  whatsappSessions.set(phone, newSession);
  persistWASession(phone, newSession);
  return newSession;
}

async function createAndConfirmWAOrder(
  sock: any,
  senderJid: string,
  session: WhatsAppSession,
  overridePhone?: string
): Promise<void> {
  // ✅ إصلاح: نستخدم رقم الهاتف المُدخَل من العميل فعلياً فقط
  // نرفض استخدام senderJid إذا كان LID (معرف واتساب داخلي مش رقم هاتف حقيقي)
  let phone = overridePhone || session.customerPhone;
  if (!phone) {
    // محاولة أخيرة: استخراج من الـ JID فقط لو كان رقم هاتف حقيقي
    const fromJid = senderJid.replace(/@(s\.whatsapp\.net|lid)$/, "");
    if (isRealPhoneNumber(fromJid)) {
      phone = fromJid;
    } else {
      // الـ JID هو LID → لا يمكن إكمال الطلب بدون رقم حقيقي
      await safeSendMessage(sock, senderJid, {
        text:
          `⚠️ لم يتم حفظ رقم هاتفك بعد.\n` +
          `📞 من فضلك أرسل رقم موبايلك لإتمام الطلب (مثال: 01012345678):`,
      });
      session.step = "WAITING_FOR_PHONE";
      return;
    }
  }
  try {
    const order = await OrderService.createOrder({
      name: session.customerName!,
      phone,
      address: session.customerAddress!,
      items: [{ productId: session.selectedProduct!.id, quantity: session.quantity || 1 }],
      source: "WhatsApp",
      orderChannel: "WhatsApp",
    });

    // إعادة تهيئة الجلسة
    session.step = "IDLE";
    session.selectedProduct = undefined;
    session.quantity = undefined;
    session.products = undefined;
    session.customerName = undefined;
    session.customerPhone = undefined;
    session.customerAddress = undefined;

    const confirmMsg =
      `🎉 *تم تأكيد طلبك بنجاح وحفظه في لوحة التحكم!*\n\n` +
      `🏷️ *كود الأوردر:* \`#${order.orderCode.slice(0, 8)}\`\n` +
      `👤 *العميل:* ${order.user.name}\n` +
      `📞 *الهاتف:* \`+${order.user.phone}\`\n` +
      `📦 *المنتج:* ${order.items[0]?.product?.name} (×${order.items[0]?.quantity})\n` +
      `💰 *المبلغ الإجمالي:* *${order.total.toLocaleString()} جنيه مصري*\n` +
      `📍 *العنوان:* ${order.user.address}\n` +
      `⏳ *حالة الطلب:* قيد المراجعة والتحضير (Pending)\n\n` +
      `🚚 سنتواصل معك عبر الهاتف لتأكيد موعد التوصيل قريباً!\nشكراً لثقتك بنا. ✨`;

    await safeSendMessage(sock, senderJid, { text: confirmMsg });
  } catch (err: any) {
    session.step = "IDLE";
    await safeSendMessage(sock, senderJid, {
      text: `⚠️ حدث خطأ أثناء حفظ الطلب: ${err.message}\nيرجى المحاولة مجدداً أو كتابة استفسارك وسأتابع معك فوراً.`,
    });
  }
}

// تحويل الأرقام العربية (١، ٢، ٣) إلى أرقام قياسية (1, 2, 3)
function normalizeArabicDigits(str: string): string {
  const arabicDigits = "٠١٢٣٤٥٦٧٨٩";
  return str.replace(/[٠-٩]/g, (char) => arabicDigits.indexOf(char).toString());
}

// إرسال قائمة المنتجات المرقمة التفاعلية مع دعم التصفح بالصفحات
const PAGE_SIZE = 8; // عدد المنتجات في كل صفحة

async function sendNumberedMenu(sock: any, senderJid: string, introTitle?: string, page = 0): Promise<boolean> {
  const senderPhone = senderJid.replace("@s.whatsapp.net", "");
  const session = await getWASession(senderPhone);

  // جلب كل المنتجات مرة واحدة وتخزينها في الجلسة (لتفادي DB calls متكررة)
  if (!session.allProducts || page === 0) {
    const allP = await prisma.product.findMany({
      where: { stock: { gt: 0 } },
      orderBy: { id: "asc" },
      select: { id: true, name: true, price: true, wholesalePrice: true, warrantyMonths: true, stock: true },
    });
    session.allProducts = allP;
  }

  const allProducts = session.allProducts || [];

  if (allProducts.length === 0) {
    await safeSendMessage(sock, senderJid, {
      text: "عذراً، لا توجد منتجات متوفرة بالمخزون حالياً للطلب. تواصل معنا لاحقاً!",
    });
    return false;
  }

  const totalPages = Math.ceil(allProducts.length / PAGE_SIZE);
  const currentPage = Math.max(0, Math.min(page, totalPages - 1));
  session.currentPage = currentPage;

  const pageProducts = allProducts.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const globalOffset = currentPage * PAGE_SIZE; // رقم أول منتج في الصفحة الحالية

  const emojiNumbers = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];

  let text = "";

  if (currentPage === 0) {
    text = introTitle || "🏢 *أهلاً بك في شركة المصطفى | MG Group للأجهزة والتجهيزات!*\n📍 المعرض الرئيسي: 13 جسر السويس، مصر الجديدة\n🌐 المتجر الإلكتروني المعتمد: https://elmostafagroup.com/\n📞 هاتف وواتساب المبيعات: +20 12 21584153\n\n🛍️ *كتالوج الأجهزة والأسعار المعتمدة:*";
  } else {
    text = `📄 *الصفحة ${currentPage + 1} من ${totalPages}*\n🛍️ *تكملة الكتالوج:*`;
  }
  text += "\n\n";

  pageProducts.forEach((p, idx) => {
    const globalIdx = globalOffset + idx;
    const num = emojiNumbers[idx] || `${idx + 1}.`;
    text += `${num} *${p.name}*\n`;
    text += `   💵 سعر قطاعي: *${p.price.toLocaleString()} ج.م*\n`;
    if (p.wholesalePrice) {
      text += `   💼 سعر جملة وتجار: *${(p.wholesalePrice).toLocaleString()} ج.م*\n`;
    }
    text += `   🛡️ ضمان: ${p.warrantyMonths || 12} شهر | 📦 متوفر: ${p.stock} قطعة\n\n`;
  });

  text += "━━━━━━━━━━━━━━━━━━━━\n";
  text += `💡 *للطلب:* أرسل رقم الجهاز (1 إلى ${pageProducts.length})\n`;

  if (currentPage < totalPages - 1) {
    text += `⬇️ *للصفحة التالية:* أرسل *التالي*\n`;
  }
  if (currentPage > 0) {
    text += `⬆️ *للصفحة السابقة:* أرسل *السابق*\n`;
  }

  text += `📊 *الصفحة ${currentPage + 1} من ${totalPages}* (إجمالي ${allProducts.length} منتج)`;

  session.step = "WAITING_FOR_PRODUCT_SELECTION";
  session.products = pageProducts.map((p) => ({
    id: p.id,
    name: p.name,
    price: p.price,
    stock: p.stock,
  }));

  await safeSendMessage(sock, senderJid, { text });
  return true;
}

export interface CapturedWhatsAppLocation {
  id: string;
  messageId?: string;
  senderPhone: string;
  senderName?: string;
  isGroup: boolean;
  groupId?: string;
  latitude: number;
  longitude: number;
  name?: string;
  address?: string;
  city?: string;
  zoneName?: string;
  subZoneName?: string;
  comment?: string;
  googleMapsUrl: string;
  timestamp: string;
  rawTimestamp: number;
}

const UPLOADS_ROOT = path.resolve(process.env.UPLOADS_DIR || path.join(process.cwd(), "uploads"));
const LOCATIONS_FILE_PATH = path.join(UPLOADS_ROOT, "whatsapp-locations.json");
let capturedLocations: CapturedWhatsAppLocation[] = [];

try {
  if (fs.existsSync(LOCATIONS_FILE_PATH)) {
    const raw = fs.readFileSync(LOCATIONS_FILE_PATH, "utf8");
    capturedLocations = JSON.parse(raw);
    if (!Array.isArray(capturedLocations)) capturedLocations = [];
  }
} catch {
  capturedLocations = [];
}

export function getCapturedWhatsAppLocations(): CapturedWhatsAppLocation[] {
  return [...capturedLocations];
}

/**
 * إعادة تصنيف اللوكيشنات الملتقطة قديماً حسب إحداثياتها الحقيقية.
 * تُستخدم عند تشغيل السيرفر عشان لوكيشنات البحر الأحمر/القليوبية تدخل الغردقة/القاهرة.
 */
export function reclassifyCapturedLocations(): number {
  let changed = 0;
  for (const loc of capturedLocations) {
    const resolved = resolveLocationInfo(
      loc.latitude,
      loc.longitude,
      `${loc.name || ""} ${loc.address || ""} ${loc.comment || ""}`
    );
    if (resolved.city === "غير محدد") continue;
    if (loc.city !== resolved.city || loc.zoneName !== resolved.zoneName) {
      loc.city = resolved.city;
      loc.zoneName = resolved.zoneName;
      loc.subZoneName = resolved.subZoneName;
      changed++;
    }
  }
  if (changed > 0) saveAllCapturedLocations();
  return changed;
}

export function clearCapturedWhatsAppLocations(): boolean {
  capturedLocations = [];
  recentSenderTexts.clear();
  try {
    if (!fs.existsSync(UPLOADS_ROOT)) fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
    fs.writeFileSync(LOCATIONS_FILE_PATH, "[]", "utf8");
    return true;
  } catch (err: any) {
    console.error("⚠️ Failed to clear whatsapp locations:", err?.message || err);
    return false;
  }
}

function saveAllCapturedLocations() {
  try {
    if (!fs.existsSync(UPLOADS_ROOT)) fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
    fs.writeFileSync(LOCATIONS_FILE_PATH, JSON.stringify(capturedLocations, null, 2), "utf8");
  } catch (err: any) {
    console.error("⚠️ Failed to persist whatsapp location:", err?.message || err);
  }
}

function saveCapturedLocation(loc: CapturedWhatsAppLocation) {
  capturedLocations.unshift(loc);
  if (capturedLocations.length > 200) {
    capturedLocations = capturedLocations.slice(0, 200);
  }
  saveAllCapturedLocations();
}

// 🧠 ذاكرة تتبع مؤقت للرسائل النصية الأخيرة لكل مرسل تحسباً إذا أرسل النص قبل اللوكيشن بدقائق
const recentSenderTexts = new Map<string, { text: string; timestamp: number }>();

// ─── كاش لروابط Maps المختصرة التي سبق فك تشفيرها ─────────────────────────
const resolvedUrlCache = new Map<string, { lat: number; lng: number } | null>();

/**
 * 📍 مستخرج الإحداثيات من رسائل واتساب النصية:
 *   1. إحداثيات مكتوبة صريحاً:   "30.0175, 31.1870" أو "30.0175,31.1870"
 *   2. رابط Google Maps قصير:     maps.app.goo.gl/...
 *   3. رابط Google Maps كامل:     google.com/maps?q=lat,lng  أو  @lat,lng,  أو  /maps/place/.../@lat,lng
 *   4. رابط Waze:                 waze.com/ul?ll=lat,lng
 *
 * يُعيد null إذا لم يجد إحداثيات.
 * للروابط المختصرة (goo.gl): يحاول فكّها عبر HTTP HEAD بحد أقصى 5 ثانية.
 */
/** استخراج الإحداثيات من نص أو رابط صريح (بدون شبكة) */
function extractCoordsFromString(text: string): { lat: number; lng: number; source: "text" | "url" } | null {
  if (!text) return null;

  // 1. روابط Google Maps بصيغة !3dLAT!4dLNG (شائعة جداً في روابط Place الطويلة)
  const dataPinRx = /!3d(-?\d{1,3}\.\d+)!4d(-?\d{1,3}\.\d+)/;
  const dataPinMatch = text.match(dataPinRx);
  if (dataPinMatch) {
    const lat = parseFloat(dataPinMatch[1]);
    const lng = parseFloat(dataPinMatch[2]);
    if (isValidEgyptCoords(lat, lng)) return { lat, lng, source: "url" };
  }

  // 2. روابط Google Maps: ?q=lat,lng أو &query=lat,lng أو &ll=lat,lng
  const qParamRx = /[?&](?:q|query|ll)=(-?\d{1,3}\.\d+)(?:,|%2C|\s)+(-?\d{1,3}\.\d+)/i;
  const qMatch = text.match(qParamRx);
  if (qMatch) {
    const lat = parseFloat(qMatch[1]);
    const lng = parseFloat(qMatch[2]);
    if (isValidEgyptCoords(lat, lng)) return { lat, lng, source: "url" };
  }

  // 3. @lat,lng (embedded in /place/ or /@lat,lng URLs)
  const atRx = /@(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)/;
  const atMatch = text.match(atRx);
  if (atMatch) {
    const lat = parseFloat(atMatch[1]);
    const lng = parseFloat(atMatch[2]);
    if (isValidEgyptCoords(lat, lng)) return { lat, lng, source: "url" };
  }

  // 4. رابط Waze
  const wazeRx = /waze\.com\/ul\?.*?ll=(-?\d{1,3}\.\d+)(?:,|%2C|&)(-?\d{1,3}\.\d+)/i;
  const wazeMatch = text.match(wazeRx);
  if (wazeMatch) {
    const lat = parseFloat(wazeMatch[1]);
    const lng = parseFloat(wazeMatch[2]);
    if (isValidEgyptCoords(lat, lng)) return { lat, lng, source: "url" };
  }

  // 5. إحداثيات مكتوبة كنص صريح: "30.0175, 31.187" أو "30.0175,31.187"
  const rawCoordsRx = /(-?\d{2,3}\.\d{3,8})\s*[,،]\s*(-?\d{2,3}\.\d{3,8})/;
  const rawMatch = text.match(rawCoordsRx);
  if (rawMatch) {
    const lat = parseFloat(rawMatch[1]);
    const lng = parseFloat(rawMatch[2]);
    if (isValidEgyptCoords(lat, lng)) return { lat, lng, source: "text" };
  }

  return null;
}

export async function extractCoordsFromText(
  text: string
): Promise<{ lat: number; lng: number; source: "text" | "url" } | null> {
  if (!text) return null;

  const direct = extractCoordsFromString(text);
  if (direct) return direct;

  // 6. روابط Google Maps المختصرة (goo.gl / maps.app.goo.gl)
  const shortUrlRx = /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs)\/[A-Za-z0-9_?=&%+/-]+/i;
  const shortUrlMatch = text.match(shortUrlRx);
  if (shortUrlMatch) {
    const shortUrl = shortUrlMatch[0];
    const cached = resolvedUrlCache.get(shortUrl);
    if (cached !== undefined) {
      return cached ? { ...cached, source: "url" } : null;
    }

    const coords = await resolveShortUrl(shortUrl);
    resolvedUrlCache.set(shortUrl, coords);
    if (coords) return { ...coords, source: "url" };
  }

  return null;
}

/** فك رابط maps مختصر عبر HTTP GET + تتبع الـ redirect (أكثر موثوقية من HEAD مع goo.gl) */
async function resolveShortUrl(url: string): Promise<{ lat: number; lng: number } | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);

    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; MG-B2B-Bot/1.0)" },
    });
    clearTimeout(timer);

    const finalUrl = res.url || url;
    // إلغاء قراءة الـ body توفيراً للذاكرة والشبكة بعد الحصول على finalUrl
    try { await res.body?.cancel(); } catch { /* ignore */ }

    const coords = extractCoordsFromString(finalUrl);
    return coords ? { lat: coords.lat, lng: coords.lng } : null;
  } catch {
    return null;
  }
}

/** فحص أن الإحداثيات تقع داخل مصر (نطاق موسّع يغطي الحدود) */
function isValidEgyptCoords(lat: number, lng: number): boolean {
  return (
    lat >= 22.0 && lat <= 32.0 &&
    lng >= 24.5 && lng <= 37.5
  );
}

/**
 * استخراج اسم المعرض وعنوانه من النص العربي المكتوب تحت أو بجانب اللوكيشن
 */
export function parseMerchantDetailsFromText(rawText: string): { name: string; address?: string } | null {
  if (!rawText) return null;
  let text = rawText.trim();

  // إزالة إيموجيات المواقع والمحلات من البداية
  text = text.replace(/^[\s📍📌🏪🏢🛒🏬]+/, "").trim();
  if (text.length < 2) return null;

  // استبعاد الرسائل التحادثية السريعة التي لا تعبر عن اسم متجر
  const casualPhrases = /^(تمام|شكرا|شكراً|اوك|أوك|ok|thx|thanks|صباح الخير|مساء الخير|تسلم|وصلت|حاضر|سلام|السلام عليكم|وعليكم السلام|فينك|الو|ألو|👍|❤️|😂)(\s+|$)/i;
  if (casualPhrases.test(text)) return null;

  // 1. التقسيم بواسطة شرطة أو سطر جديد أو فاصلة (مثال: سنتر حموده للاجهزه الكهربائيه - 23يوليو السويس)
  const splitMatch = text.split(/[-–—\n،,]/);
  if (splitMatch.length >= 2) {
    const part1 = splitMatch[0].trim();
    const part2 = splitMatch.slice(1).join(" - ").trim();
    if (part1.length >= 2) {
      return { name: part1, address: part2 || undefined };
    }
  }

  // 2. فحص كلمات العناوين الشائعة مثل "شارع"، "بجوار"، "أمام"، "خلف"، "ميدان" (مثال: معرض ايمي البدري شارع مسجد المحفوظه)
  const addressKeywordMatch = text.match(/^(.*?)\s+(شارع\s+.*|بجوار\s+.*|أمام\s+.*|امام\s+.*|خلف\s+.*|ميدان\s+.*)$/i);
  if (addressKeywordMatch && addressKeywordMatch[1].trim().length >= 2) {
    return {
      name: addressKeywordMatch[1].trim(),
      address: addressKeywordMatch[2].trim(),
    };
  }

  return { name: text };
}

// ─── كاش سيرفري لنتائج العنونة العكسية (Nominatim) ───────────────────────
const serverGeoCache = new Map<string, { city: string; zoneName: string; subZoneName: string }>();

function resolveGeoFromDetailedText(rawText: string): { city: string; zoneName: string; subZoneName: string } | null {
  const combined = (rawText || "").toLowerCase();
  if (!combined.trim()) return null;

  if (/أطفيح|اطفيح|atfih|الصف|elsaff/i.test(combined)) {
    return { city: "الجيزة", zoneName: "أطفيح والصف", subZoneName: /الصف|elsaff/i.test(combined) ? "الصف" : "أطفيح" };
  }
  if (/سويس|suez|أربعين|اربعين|arbaeen|بور توفيق|عتاقة|23\s*يوليو/i.test(combined)) {
    let sub = "الأربعين";
    if (/23\s*يوليو/i.test(combined)) sub = "23 يوليو";
    else if (/بور توفيق/i.test(combined)) sub = "بور توفيق";
    else if (/عتاقة/i.test(combined)) sub = "عتاقة";
    return { city: "السويس", zoneName: "السويس", subZoneName: sub };
  }
  if (/إسكندرية|اسكندرية|alex|سموحة|ميامي|سيدي جابر|العجمي/i.test(combined)) {
    let sub = "عام";
    if (/سموحة/i.test(combined)) sub = "سموحة";
    else if (/ميامي/i.test(combined)) sub = "ميامي";
    else if (/سيدي جابر/i.test(combined)) sub = "سيدي جابر";
    return { city: "الإسكندرية", zoneName: "الإسكندرية", subZoneName: sub };
  }
  if (/مدينة نصر|مكرم عبيد|عباس العقاد/i.test(combined)) {
    return { city: "القاهرة", zoneName: "مدينة نصر", subZoneName: /مكرم عبيد/i.test(combined) ? "مكرم عبيد" : "عام" };
  }
  if (/مصر الجديدة|روكسي|الكوربة/i.test(combined)) {
    return { city: "القاهرة", zoneName: "مصر الجديدة", subZoneName: "عام" };
  }
  if (/المعادي|التجمع|القاهرة الجديدة|شبرا|حلوان|المقطم/i.test(combined)) {
    let zone = "القاهرة";
    if (/المعادي/i.test(combined)) zone = "المعادي";
    else if (/التجمع|القاهرة الجديدة/i.test(combined)) zone = "القاهرة الجديدة";
    else if (/شبرا/i.test(combined)) zone = "شبرا";
    else if (/حلوان/i.test(combined)) zone = "حلوان";
    else if (/المقطم/i.test(combined)) zone = "المقطم";
    return { city: "القاهرة", zoneName: zone, subZoneName: "عام" };
  }
  if (/الهرم|مشعل/i.test(combined)) {
    return { city: "الجيزة", zoneName: "الهرم", subZoneName: "عام" };
  }
  if (/فيصل|العشرين|الطوابق|حسن محمد/i.test(combined)) {
    return { city: "الجيزة", zoneName: "فيصل", subZoneName: /العشرين/i.test(combined) ? "شارع العشرين" : "عام" };
  }
  if (/6\s*أكتوبر|اكتوبر|الشيخ زايد/i.test(combined)) {
    return { city: "الجيزة", zoneName: "6 أكتوبر", subZoneName: /زايد/i.test(combined) ? "الشيخ زايد" : "عام" };
  }
  return null;
}

/**
 * النص يُستخدم للتفرعة داخل المحافظة (فيصل، مدينة نصر...)، أما اسم المحافظة
 * نفسه فيُوحَّد دائماً إلى قائمة المحافظات التي نصل إليها.
 */
function resolveGeoFromTextOnly(rawText: string): { city: string; zoneName: string; subZoneName: string } | null {
  const detailed = resolveGeoFromDetailedText(rawText);
  const served = resolveServedAreaFromText(rawText);
  if (detailed) {
    if (served && !isServedArea(detailed.city)) {
      return { city: served.name, zoneName: served.name, subZoneName: detailed.subZoneName || "عام" };
    }
    return detailed;
  }
  if (served) return { city: served.name, zoneName: served.name, subZoneName: "عام" };
  return null;
}

function resolveGeoFromCoordsFallback(lat?: number | null, lng?: number | null): { city: string; zoneName: string; subZoneName: string } {
  if (typeof lat === "number" && typeof lng === "number" && lat > 0 && lng > 0) {
    if (lat >= 29.80 && lat <= 30.25 && lng >= 32.20 && lng <= 32.75) {
      let sub = "حي السويس";
      if (lat >= 29.97 && lat <= 30.03 && lng >= 32.50 && lng <= 32.57) sub = "الأربعين";
      else if (lat >= 30.01 && lng <= 32.54) sub = "فيصل (السويس)";
      else if (lat <= 29.95) sub = "عتاقة";
      return { city: "السويس", zoneName: "السويس", subZoneName: sub };
    }
    if (lat >= 31.05 && lat <= 31.35 && lng >= 32.15 && lng <= 32.45)
      return { city: "بورسعيد", zoneName: "بورسعيد", subZoneName: "حي الشرق" };
    if (lat >= 30.40 && lat <= 30.85 && lng >= 32.10 && lng <= 32.55)
      return { city: "الإسماعيلية", zoneName: "الإسماعيلية", subZoneName: "الإسماعيلية" };
    if (lat >= 31.00 && lat <= 31.38 && lng >= 29.65 && lng <= 30.25)
      return { city: "الإسكندرية", zoneName: "الإسكندرية", subZoneName: "وسط البلد" };
    if (lat >= 29.20 && lat <= 30.25 && lng >= 30.70 && lng <= 31.225) {
      if (lat <= 29.65) return { city: "الجيزة", zoneName: "أطفيح والصف", subZoneName: "أطفيح" };
      if (lat >= 29.90 && lat <= 30.10 && lng >= 30.80 && lng <= 31.05)
        return { city: "الجيزة", zoneName: "6 أكتوبر", subZoneName: "الحصري" };
      return { city: "الجيزة", zoneName: "فيصل", subZoneName: "شارع العشرين" };
    }
    if (lat >= 29.80 && lat <= 30.30 && lng > 31.225 && lng <= 31.85)
      return { city: "القاهرة", zoneName: "القاهرة", subZoneName: "عام" };
  }
  // المحافظات الجديدة (طنطا، المنوفية، الغردقة، العريش، بني سويف...) تُكتشف من الإحداثيات
  const served = resolveServedAreaFromCoords(lat, lng);
  if (served) return { city: served.name, zoneName: served.name, subZoneName: "عام" };
  return { city: "غير محدد", zoneName: "غير محدد", subZoneName: "عام" };
}

/**
 * 🗺️ كاشف ومحدد المحافظة والمنطقة (نسخة متزامنة مع كاش)
 */
export function resolveLocationInfo(
  lat?: number | null,
  lng?: number | null,
  rawText: string = ""
): { city: string; zoneName: string; subZoneName: string } {
  const fromText = resolveGeoFromTextOnly(rawText);
  const coordArea = resolveServedAreaFromCoords(lat, lng);
  if (fromText) {
    if (coordArea && coordArea.name !== fromText.city) {
      return { city: coordArea.name, zoneName: coordArea.name, subZoneName: fromText.subZoneName || "عام" };
    }
    return fromText;
  }
  if (coordArea) return { city: coordArea.name, zoneName: coordArea.name, subZoneName: "عام" };

  if (typeof lat === "number" && typeof lng === "number") {
    const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = serverGeoCache.get(key);
    if (cached) return cached;
  }

  return resolveGeoFromCoordsFallback(lat, lng);
}

/**
 * 🗺️ النسخة غير المتزامنة مع Nominatim Reverse Geocoding وكاش سيرفري
 */
export async function resolveLocationInfoAsync(
  lat: number,
  lng: number,
  rawText: string = ""
): Promise<{ city: string; zoneName: string; subZoneName: string }> {
  const fromText = resolveGeoFromTextOnly(rawText);
  const coordArea = resolveServedAreaFromCoords(lat, lng);
  // الإحداثيات هي مصدر الحقيقة: لو النص قال الجيزة والإحداثيات في الإسكندرية، الإسكندرية هي اللي تتحفظ.
  if (fromText) {
    if (coordArea && coordArea.name !== fromText.city) {
      return { city: coordArea.name, zoneName: coordArea.name, subZoneName: fromText.subZoneName || "عام" };
    }
    return fromText;
  }
  if (coordArea) return { city: coordArea.name, zoneName: coordArea.name, subZoneName: "عام" };

  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = serverGeoCache.get(key);
  if (cached) return cached;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&addressdetails=1&accept-language=ar`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "MG-B2B-Dashboard/1.0" },
    });
    clearTimeout(timer);

    if (res.ok) {
      const data: any = await res.json();
      if (data?.address) {
        const addr = data.address;
        const state = addr.state || "";
        const county = addr.county || "";
        const suburb = addr.suburb || addr.quarter || addr.city_district || addr.town || "";
        const subZone = addr.neighbourhood || addr.road || "عام";

        let city = "غير محدد";
        if (/القاهرة|Cairo/i.test(state + county)) city = "القاهرة";
        else if (/الجيزة|Giza/i.test(state + county)) city = "الجيزة";
        else if (/الإسكندرية|Alexandria/i.test(state + county)) city = "الإسكندرية";
        else if (/السويس|Suez/i.test(state + county)) city = "السويس";
        else if (/الإسماعيلية|Ismailia/i.test(state + county)) city = "الإسماعيلية";
        else if (/بورسعيد|Port Said/i.test(state + county)) city = "بورسعيد";
        else if (state || county) city = state || county;

        const served =
          resolveServedAreaFromCoords(lat, lng) ||
          resolveServedAreaFromText(`${state} ${county} ${suburb} ${city}`) ||
          normalizeToServedArea(city);
        if (served) city = typeof served === "string" ? served : served.name;

        const result = {
          city,
          zoneName: suburb || city,
          subZoneName: subZone,
        };
        serverGeoCache.set(key, result);
        return result;
      }
    }
  } catch {
    // Fallback on network error or timeout
  }

  const fallback = resolveGeoFromCoordsFallback(lat, lng);
  serverGeoCache.set(key, fallback);
  return fallback;
}

/**
 * ربط الرسالة النصية بأحدث لوكيشن أرسله هذا الشخص أو تم اقتباسه
 */
export function tryLinkTextToRecentLocation(
  senderPhone: string,
  groupId: string | undefined,
  text: string,
  quotedStanzaId?: string
): CapturedWhatsAppLocation | null {
  const details = parseMerchantDetailsFromText(text);
  if (!details) return null;

  const now = Date.now();

  // 1. إذا كان الرد على رسالة بعينها (Quoted Reply)
  if (quotedStanzaId) {
    const target = capturedLocations.find((loc) => loc.messageId === quotedStanzaId);
    if (target) {
      target.name = details.name;
      if (details.address) target.address = details.address;
      const geo = resolveLocationInfo(target.latitude, target.longitude, `${target.name || ""} ${target.address || ""}`);
      target.city = geo.city;
      target.zoneName = geo.zoneName;
      target.subZoneName = geo.subZoneName;
      saveAllCapturedLocations();
      return target;
    }
  }

  // 2. البحث عن أحدث لوكيشن أرسله هذا المستخدم في نفس الجروب/المحادثة (خلال آخر 15 دقيقة)
  const recentLoc = capturedLocations.find((loc) => {
    const sameGroup = groupId ? loc.groupId === groupId : !loc.isGroup;
    const sameSender = loc.senderPhone === senderPhone;
    const isRecent = now - loc.rawTimestamp < 15 * 60 * 1000;
    return sameGroup && sameSender && isRecent;
  });

  if (recentLoc) {
    recentLoc.name = details.name;
    if (details.address) recentLoc.address = details.address;
    const geo = resolveLocationInfo(recentLoc.latitude, recentLoc.longitude, `${recentLoc.name || ""} ${recentLoc.address || ""}`);
    recentLoc.city = geo.city;
    recentLoc.zoneName = geo.zoneName;
    recentLoc.subZoneName = geo.subZoneName;
    saveAllCapturedLocations();
    return recentLoc;
  }

  return null;
}

export type WhatsAppStatusState =
  | "disabled"
  | "connected"
  | "awaiting_pairing"
  | "connecting"
  | "reconnecting"
  | "conflict_replaced"
  | "error"
  | "disconnected";

export function getWhatsAppStatus() {
  const enabled = isMessagingBotsEnabled();
  let status: WhatsAppStatusState;
  if (!enabled) {
    status = "disabled";
  } else if (isConnected) {
    status = "connected";
  } else if (currentQR || currentPairingCode) {
    status = "awaiting_pairing";
  } else if (connectInProgress) {
    status = "connecting";
  } else if (reconnectTimer) {
    status = "reconnecting";
  } else if (lastDisconnectCode === DisconnectReason.connectionReplaced || lastDisconnectCode === 440) {
    status = "conflict_replaced";
  } else if (lastConnectionError) {
    status = "error";
  } else {
    status = "disconnected";
  }

  return {
    enabled,
    isConnected: enabled && isConnected,
    status,
    qr: currentQR,
    pairingCode: currentPairingCode,
    requiresRelink: requiresManualRelink,
    ...(lastConnectionError ? { error: lastConnectionError } : {}),
  };
}

export async function closeWhatsAppSocket(): Promise<void> {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  isConnected = false;
  connectInProgress = false;
  const socket = waSock;
  waSock = null;
  try {
    socket?.end?.(new Error("Application shutdown"));
  } catch (error) {
    console.error("WhatsApp shutdown error:", error);
  }
}

export type PairingRequestResult = {
  success: boolean;
  code?: string;
  error?: string;
  reason?:
    | "CONNECTED"
    | "INVALID_PHONE"
    | "DISABLED"
    | "SESSION_RELINK_REQUIRED"
    | "NOT_READY"
    | "CONNECTION_ERROR";
};

const delayMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Waits until the underlying WebSocket of the current Baileys socket is
 * actually open. Older code checked `ws.readyState`, which does not exist on
 * Baileys' WebSocketClient wrapper, so it returned `true` immediately and
 * requestPairingCode threw "Connection Closed" (surfaced as HTTP 400).
 */
async function waitForSocketOpen(timeoutMs: number): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    const sock = waSock;
    if (!sock) return false;
    const ws = (sock as any).ws;
    const isOpen = typeof ws?.isOpen === "boolean" ? ws.isOpen : ws?.readyState === 1;
    if (isOpen) return true;
    if (ws?.isClosed || ws?.isClosing) return false;
    if (isConnected) return true;
    await delayMs(250);
  }
  return false;
}

export async function requestPairingCode(phoneNumber: string): Promise<PairingRequestResult> {
  try {
    if (!isMessagingBotsEnabled()) {
      return {
        success: false,
        reason: "DISABLED",
        error: "بوت الواتساب معطّل على الخادم (ENABLE_MESSAGING_BOTS).",
      };
    }

    if (isConnected) {
      return { success: false, reason: "CONNECTED", error: "الواتساب متصل بالفعل!" };
    }

    let cleanNumber = phoneNumber.replace(/[^0-9]/g, "");

    // الصيغة المصرية 01xxxxxxxxx (11 خانة) → 20 + الرقم بدون الصفر الأول
    if (/^01\d{9}$/.test(cleanNumber)) {
      cleanNumber = "20" + cleanNumber.slice(1);
    }

    if (cleanNumber.length < 10 || cleanNumber.length > 15) {
      return {
        success: false,
        reason: "INVALID_PHONE",
        error: "رقم الهاتف غير صحيح، اكتبه دولياً (مثال: 201221584153) أو المصري 01221584153",
      };
    }

    const sessionWasCancelled =
      requiresManualRelink ||
      lastDisconnectCode === DisconnectReason.loggedOut ||
      lastDisconnectCode === 401;

    if (!waSock || !socketUsable || sessionWasCancelled) {
      // اقفل السوكيت القديم قبل مسح مجلد الجلسة، وإلا ممكن Baileys يعيد كتابة
      // بيانات الاعتماد الملغاة بعد المسح وترجع كل محاولة 401 من جديد.
      const oldSocket = waSock;
      waSock = null;
      socketUsable = false;
      connectInProgress = false;
      currentQR = null;
      currentPairingCode = null;
      try {
        oldSocket?.end?.(new Error("Restarting WhatsApp socket for pairing"));
      } catch {}
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      await delayMs(400);

      if (sessionWasCancelled) {
        const cleanup = clearAuthFolder();
        if (!cleanup.ok) {
          console.error("تعذر مسح جلسة الواتساب القديمة:", cleanup.error);
          requiresManualRelink = true;
          return {
            success: false,
            reason: "SESSION_RELINK_REQUIRED",
            error: "تعذر مسح ملفات جلسة واتساب القديمة. أعد المحاولة أو استخدم مسح QR.",
          };
        }
        console.log("🧹 تم مسح جلسة الواتساب القديمة قبل إعادة الربط");
        requiresManualRelink = false;
        lastDisconnectCode = null;
        lastConnectionError = null;
        autoRelinkAttempts = 0;
      }

      console.log("🔄 تهيئة اتصال جديد قبل طلب كود الاقتران");
      await connectToWhatsApp(true);
    }

    if (!waSock) {
      return {
        success: false,
        reason: "NOT_READY",
        error: "خدمة الواتساب غير مهيأة بعد، يرجى المحاولة بعد لحظات.",
      };
    }

    const isReady = await waitForSocketOpen(15_000);
    if (!isReady) {
      const relinkHint = requiresManualRelink
        ? " الجلسة تحتاج إعادة ربط — أعد المحاولة أو استخدم مسح QR."
        : " استخدم مسح QR أو أعد المحاولة بعد لحظات.";
      return {
        success: false,
        reason: requiresManualRelink ? "SESSION_RELINK_REQUIRED" : "NOT_READY",
        error: `لم يكتمل اتصال واتساب خلال الوقت المتوقع.${relinkHint}`,
      };
    }

    // مهلة قصيرة لإنهاء مصافحة Noise قبل إرسال أول إطار.
    await delayMs(600);

    console.log("📲 جاري طلب كود اقتران WhatsApp");
    let code: string | undefined;
    let lastError: any = null;

    for (let attempt = 1; attempt <= 3 && !code; attempt++) {
      try {
        code = await waSock.requestPairingCode(cleanNumber);
      } catch (err: any) {
        lastError = err;
        const msg = String(err?.message || err || "");
        console.error(`❌ محاولة ${attempt} لطلب كود الاقتران فشلت:`, msg);
        if (!/connection closed|not connected|not open|socket|timed out|timeout/i.test(msg)) break;
        if (attempt < 3) {
          await delayMs(1_000 * attempt);
          await waitForSocketOpen(5_000);
        }
      }
    }

    if (!code) {
      const raw = String(lastError?.message || lastError || "");
      if (requiresManualRelink || /logged ?out|401/i.test(raw)) {
        return {
          success: false,
          reason: "SESSION_RELINK_REQUIRED",
          error:
            "الجلسة ملغاة من الموبايل وتحتاج إعادة ربط. اضغط تحديث الحالة ثم أعد المحاولة أو استخدم مسح QR.",
        };
      }
      return {
        success: false,
        reason: "CONNECTION_ERROR",
        error: "تعذر الاتصال بخادم واتساب لطلب كود الاقتران. أعد المحاولة بعد لحظات أو استخدم مسح QR.",
      };
    }

    currentPairingCode = code;
    currentQR = null;
    console.log("🔑 تم استلام كود الاقتران بنجاح (لا يتم تسجيل الكود)");

    return { success: true, code };
  } catch (err: any) {
    console.error("❌ فشل توليد كود الاقتران:", err?.message || err);
    return {
      success: false,
      reason: "CONNECTION_ERROR",
      error: "حدث خطأ أثناء طلب كود الاقتران. أعد المحاولة أو استخدم مسح QR.",
    };
  }
}

export async function connectToWhatsApp(force = false) {
  if (!isMessagingBotsEnabled()) return;
  if (!force && requiresManualRelink) return;
  if (!force && (connectInProgress || isConnected)) return;
  connectInProgress = true;
  lastConnectionError = null;
  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const { version } = await fetchLatestBaileysVersion();

    const silentLogger: any = {
      level: "silent",
      trace: () => {},
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
      fatal: () => {},
      child: () => silentLogger,
    };

    const sock = makeWASocket({
      version,
      auth: state,
      logger: silentLogger,
      printQRInTerminal: false,
      browser: ["Ubuntu", "Chrome", "20.0.04"],
    });

    waSock = sock;
    socketUsable = true;

    sock.ev.on("connection.update", (update) => {
      // Ignore events from a socket that was already replaced/ended.
      if (waSock !== sock) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        currentQR = qr;
        console.log("\n=======================================================");
        console.log("📱 امسح الـ QR Code بكاميرا الواتساب على موبايلك لربط البوت:");
        console.log("=======================================================\n");
        qrcode.generate(qr, { small: true });
        console.log("\n(أو استخدم كود الاقتران برقم الهاتف من لوحة التحكم)\n");
      }

      if (connection === "close") {
        isConnected = false;
        socketUsable = false;
        currentPairingCode = null;
        const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
        lastDisconnectCode = typeof statusCode === "number" ? statusCode : null;
        lastConnectionError = (lastDisconnect?.error as any)?.message
          ? String((lastDisconnect?.error as any).message).slice(0, 200)
          : null;
        console.log(`⚠️ انقطع اتصال الواتساب (رمز: ${statusCode}).`);

        if (statusCode === DisconnectReason.connectionReplaced || statusCode === 440) {
          console.error(
            "⛔ تم استبدال جلسة الواتساب (440). أوقف أي نسخة أخرى من البوت ثم أعد الربط يدويًا من لوحة التحكم؛ لن تتم إعادة المحاولة تلقائيًا لتجنب حلقة الاتصال."
          );
          return;
        }

        // لو 401 أو loggedOut معناها الجلسة اتلغت من الموبايل. إعادة الاتصال
        // التلقائية بالجلسة القديمة بترجع 401 كل مرة وتعمل reconnect storm،
        // لذلك بنوقف المحاولات ونطلب من الأدمن إعادة الربط بكود اقتران.
        if (statusCode === DisconnectReason.loggedOut || statusCode === 401) {
          lastConnectionError = "تم إلغاء ربط واتساب من الموبايل. جاري تجهيز جلسة جديدة...";
          if (reconnectTimer) {
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
          }
          if (requiresManualRelink) return;

          // بدل التوقف الكامل (اللي كان يخلي QR مش موجود وكود الاقتران يفشل)،
          // امسح ملفات الجلسة القديمة وافتح جلسة جديدة مرة/مرتين لإظهار QR تلقائياً.
          if (autoRelinkAttempts >= 2) {
            requiresManualRelink = true;
            console.error(
              "⛔ تم إلغاء ربط الواتساب (401) أكثر من مرة. أوقفت إعادة المحاولة التلقائية — أعد الربط من لوحة التحكم: واتساب."
            );
            return;
          }
          autoRelinkAttempts++;
          requiresManualRelink = true;
          waSock = null;
          socketUsable = false;
          currentQR = null;
          currentPairingCode = null;
          console.log(
            "🧹 تم إلغاء ربط الواتساب (401) — جاري مسح الجلسة القديمة وفتح جلسة جديدة لإظهار QR..."
          );
          setTimeout(() => {
            // لو بدأ مسار آخر إعادة اتصال بالفعل، لا نكرر.
            if (waSock) return;
            const cleanup = clearAuthFolder();
            if (!cleanup.ok) {
              lastConnectionError = cleanup.error || "تعذر مسح ملفات جلسة الواتساب القديمة";
              console.error("⛔ تعذر مسح جلسة الواتساب القديمة:", cleanup.error);
              return;
            }
            requiresManualRelink = false;
            lastDisconnectCode = null;
            lastConnectionError = null;
            console.log("🔄 إعادة تهيئة اتصال واتساب جديد بعد مسح الجلسة القديمة");
            void connectToWhatsApp(true);
          }, 1200);
          return;
        } else {
          scheduleWhatsAppReconnect(statusCode);
        }
      } else if (connection === "open") {
        isConnected = true;
        socketUsable = true;
        reconnectAttempt = 0;
        autoRelinkAttempts = 0;
        requiresManualRelink = false;
        lastDisconnectCode = null;
        lastConnectionError = null;
        currentQR = null;
        currentPairingCode = null;
        console.log("✅ تم الاتصال بالواتساب بنجاح! بوت الواتساب الآن أونلاين وجاهز 🚀");
      }
    });

    sock.ev.on("creds.update", () => {
      if (waSock === sock) void saveCreds();
    });

    // استقبال ومعالجة رسائل الواتساب بنظام القوائم المرقمة والذكاء الاصطناعي
    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify") return;

      for (const msg of messages) {
        try {
          const remoteJid = msg.key?.remoteJid || "";
          if (
            msg.key?.fromMe ||
            !remoteJid ||
            remoteJid === "status@broadcast" ||
            remoteJid.endsWith("@broadcast")
          ) continue;

          const isGroup = remoteJid.endsWith("@g.us");
          const participantJid = (msg.key?.participant || remoteJid) as string;
          const senderPhone = (isGroup ? participantJid : remoteJid).replace(/@(s\.whatsapp\.net|lid)$/, "");
          const senderJid = remoteJid;
          // في الجروبات بيظهر participant كـ LID (حروف وأرقام) — ما ينفعش يتسجّل كرقم تاجر.
          const leadPhone = isRealPhoneNumber(senderPhone) ? senderPhone : "";

          // 📍 1. فحص والتقاط إذا كانت الرسالة دبوس موقع جغرافي (Location Pin أو Live Location)
          const locationMsg =
            msg.message?.locationMessage ||
            msg.message?.liveLocationMessage ||
            (msg.message?.ephemeralMessage?.message as any)?.locationMessage ||
            (msg.message?.ephemeralMessage?.message as any)?.liveLocationMessage ||
            (msg.message?.viewOnceMessage?.message as any)?.locationMessage;

          if (locationMsg) {
            const latitude = locationMsg.degreesLatitude;
            const longitude = locationMsg.degreesLongitude;
            if (typeof latitude === "number" && typeof longitude === "number") {
              let locName = locationMsg.name || "";
              let locAddress = locationMsg.address || "";
              const comment = locationMsg.comment || (locationMsg as any).caption || "";
              const mapsUrl = `https://www.google.com/maps?q=${latitude},${longitude}`;

              // فحص إذا كان هناك نص أرسله هذا الشخص في آخر 3 دقائق قبل إرسال اللوكيشن:
              const cachedText = recentSenderTexts.get(senderPhone);
              if (cachedText && Date.now() - cachedText.timestamp < 3 * 60 * 1000) {
                const parsed = parseMerchantDetailsFromText(cachedText.text);
                if (parsed) {
                  locName = parsed.name;
                  if (parsed.address) locAddress = parsed.address;
                }
                recentSenderTexts.delete(senderPhone);
              }

              const geo = await resolveLocationInfoAsync(latitude, longitude, `${locName} ${locAddress} ${comment}`);

              const record: CapturedWhatsAppLocation = {
                id: "loc-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
                messageId: msg.key?.id,
                senderPhone: leadPhone,
                senderName: msg.pushName || undefined,
                isGroup,
                groupId: isGroup ? remoteJid : undefined,
                latitude,
                longitude,
                name: locName || undefined,
                address: locAddress || undefined,
                city: geo.city,
                zoneName: geo.zoneName,
                subZoneName: geo.subZoneName,
                comment: comment || undefined,
                googleMapsUrl: mapsUrl,
                timestamp: new Date().toISOString(),
                rawTimestamp: Date.now(),
              };

              saveCapturedLocation(record);

              console.log("📍 [WhatsApp Location Captured]", {
                sender: maskPhone(senderPhone),
                isGroup,
                coords: `${latitude}, ${longitude}`,
                mapsUrl,
              });

              // إذا كانت في محادثة خاصة (بين عميل/تاجر/مندوب والبوت):
              if (!isGroup) {
                const session = await getWASession(senderPhone);
                session.lastActivity = Date.now();

                // لو العميل كان في مرحلة إدخال العنوان لطلب منتج:
                if (session.step === "WAITING_FOR_ADDRESS") {
                  session.customerAddress = locAddress ? `${locAddress} (${mapsUrl})` : `لوكيشن خرائط: ${mapsUrl}`;
                  session.step = "WAITING_FOR_PHONE";
                  await safeSendMessage(sock, senderJid, {
                    text:
                      `📍 *تم استلام موقع التوصيل بنجاح!*\n` +
                      `🔗 رابط الخريطة: ${mapsUrl}\n\n` +
                      `📱 *الخطوة التالية:* ابعت رقم الموبايل للتواصل وقت التسليم (أو اكتب "تخطي" لاستخدام رقمك الحالي).`,
                  });
                  continue;
                }

                // لو أرسل لوكيشن في أي وقت خارج الـ Checkout (تسجيل محل/معرض/لوكيشن تاجر):
                await safeSendMessage(sock, senderJid, {
                  text:
                    `📍 *تم استلام وتوثيق موقعك بنجاح! 🚀*\n` +
                    `🌐 الإحداثيات: \`${latitude.toFixed(6)}, ${longitude.toFixed(6)}\`\n` +
                    `🔗 [عرض على خرائط Google](${mapsUrl})\n\n` +
                    `✅ تم حفظ الإحداثيات في السيستم لتحديث بيانات المعرض وخط السير فوراً!`,
                });
              } else {
                // إذا أرسل اللوكيشن في جروب واتساب: نضع تفاعل (Reaction) دبوس 📍 دون إزعاج الجروب
                try {
                  await sock.sendMessage(remoteJid, {
                    react: { text: "📍", key: msg.key },
                  });
                } catch {
                  // Ignore reaction errors
                }
              }
              continue;
            }
          }

          const userMessage =
            msg.message?.conversation ||
            msg.message?.extendedTextMessage?.text ||
            msg.message?.imageMessage?.caption ||
            "";

          const cleanMsg = userMessage.trim();

          // 📍 2a. فحص هل الرسالة النصية تحتوي رابط خرائط أو إحداثيات مكتوبة
          if (cleanMsg) {
            const urlCoords = await extractCoordsFromText(cleanMsg);
            if (urlCoords) {
              const { lat: latitude, lng: longitude, source } = urlCoords;
              const mapsUrl = `https://www.google.com/maps?q=${latitude},${longitude}`;

              const cachedText = recentSenderTexts.get(senderPhone);
              let locName = "";
              let locAddress = "";
              if (cachedText && Date.now() - cachedText.timestamp < 3 * 60 * 1000) {
                const parsed = parseMerchantDetailsFromText(cachedText.text);
                if (parsed) { locName = parsed.name; if (parsed.address) locAddress = parsed.address; }
                recentSenderTexts.delete(senderPhone);
              }
              const nameFromText = parseMerchantDetailsFromText(cleanMsg);
              if (!locName && nameFromText) locName = nameFromText.name;

              const geo = await resolveLocationInfoAsync(latitude, longitude, `${locName} ${locAddress}`);

              const record: CapturedWhatsAppLocation = {
                id: "loc-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
                messageId: msg.key?.id,
                senderPhone: leadPhone,
                senderName: msg.pushName || undefined,
                isGroup,
                groupId: isGroup ? remoteJid : undefined,
                latitude,
                longitude,
                name: locName || undefined,
                address: locAddress || undefined,
                city: geo.city,
                zoneName: geo.zoneName,
                subZoneName: geo.subZoneName,
                comment: source === "url" ? "مستخرج من رابط خرائط" : "مستخرج من نص الرسالة",
                googleMapsUrl: mapsUrl,
                timestamp: new Date().toISOString(),
                rawTimestamp: Date.now(),
              };

              saveCapturedLocation(record);
              console.log("📍 [WhatsApp Coords Extracted from Text/URL]", {
                sender: maskPhone(senderPhone),
                source,
                coords: `${latitude}, ${longitude}`,
              });

              // رد تأكيد في المحادثة الخاصة
              if (!isGroup) {
                await safeSendMessage(sock, senderJid, {
                  text:
                    `📍 *تم استلام الموقع من رابط الخريطة بنجاح!*\n` +
                    `🌐 الإحداثيات: \`${latitude.toFixed(6)}, ${longitude.toFixed(6)}\`\n` +
                    `🔗 [عرض على خرائط Google](${mapsUrl})\n\n` +
                    `✅ تم حفظ الموقع في السيستم فوراً!`,
                });
              } else {
                try {
                  await sock.sendMessage(remoteJid, { react: { text: "📍", key: msg.key } });
                } catch { /* ignore */ }
              }
              continue;
            }
          }

          // 📍 2b. فحص هل هذه الرسالة مرتبطة بلوكيشن تم إرساله مؤخراً (ربط الاسم بالعنوان واللوكيشن تلقائياً)
          if (cleanMsg) {
            const quotedStanzaId = (msg.message?.extendedTextMessage?.contextInfo as any)?.stanzaId;
            const updatedLoc = tryLinkTextToRecentLocation(
              senderPhone,
              isGroup ? remoteJid : undefined,
              cleanMsg,
              quotedStanzaId
            );

            if (updatedLoc) {
              console.log("🎯 [WhatsApp Location Linked With Name]", {
                sender: maskPhone(senderPhone),
                merchantName: updatedLoc.name,
                address: updatedLoc.address,
                isGroup,
              });

              // إرسال تفاعل تأكيد (Reaction) بعلامة الصح ✅ على رسالة الاسم
              try {
                await sock.sendMessage(remoteJid, {
                  react: { text: "✅", key: msg.key },
                });
              } catch {
                // Ignore reaction errors
              }

              // إذا كانت في جروب: تم التوثيق والربط بنجاح، نتخطى حتى لا يرد البوت كتابياً في الجروب
              if (isGroup) continue;
            } else if (isGroup) {
              // حفظ النص مؤقتاً في حال أرسل الشخص اللوكيشن بعدها مباشرة (خلال 3 دقائق)
              recentSenderTexts.set(senderPhone, { text: cleanMsg, timestamp: Date.now() });
              // إذا لم تكن مرتبطة بلوكيشن وكانت في جروب: نتخطاها تماماً حتى لا يتدخل البوت في محادثات الجروب النصية
              continue;
            }
          } else if (isGroup) {
            continue;
          }

          if (!cleanMsg) continue;

          if (cleanMsg.length > 4000) {
            await safeSendMessage(sock, senderJid, {
              text: "⚠️ الرسالة طويلة جداً؛ من فضلك أرسل استفسارك في رسالة أقصر.",
            });
            continue;
          }
          console.log("📩 WhatsApp message received", { phone: maskPhone(senderPhone), preview: truncateText(cleanMsg) });

          // حماية من الرسائل المتزامنة السريعة (Debouncing / Throttling)
          if (processingSenders.has(senderPhone)) {
            const queue = senderQueues.get(senderPhone) || [];
            if (queue.length < MAX_PENDING_MESSAGES_PER_SENDER) {
              queue.push(msg);
              senderQueues.set(senderPhone, queue);
            }
          console.log("⏳ WhatsApp message queued", { phone: maskPhone(senderPhone) });
            continue;
          }
          processingSenders.add(senderPhone);

          const session = await getWASession(senderPhone);

        // ══════════════════════════════════════════════════════════════
        // 0. أمر إعادة تشغيل البوت / إيقاف الدعم البشري (/bot_on أو /reset)
        // ══════════════════════════════════════════════════════════════
        if (/^(\/bot_on|\/reset|\/auto|تفعيل البوت|شغل البوت)$/i.test(cleanMsg)) {
          session.isHumanNeeded = false;
          await setCustomerHumanHandover(senderPhone, false);
          await safeSendMessage(sock, senderJid, {
            text: "🤖 *تم إعادة تفعيل الرد الذكي بنجاح!*\nأهلاً بك مجدداً، تفضل بسؤالك أو استفسارك عن أي جهاز وسأجيبك فوراً! 🚀",
          });
          continue;
        }

        // ══════════════════════════════════════════════════════════════
        // 0.1 فحص طلب التحويل للدعم البشري (Live Agent Handover)
        // ══════════════════════════════════════════════════════════════
        if (isHumanSupportRequested(cleanMsg)) {
          session.isHumanNeeded = true;
          await setCustomerHumanHandover(senderPhone, true);
          prisma.customerSession.update({
            where: { phone: senderPhone },
            data: { lastMessage: cleanMsg },
          }).catch(() => {});

          // استرجاع سجل العميل لتغذية الإدارة بملف الـ CRM
          const cProfile = await CustomerService.getCustomerProfile(senderPhone).catch(() => null);

          notifyAdminHumanHandover({
            customerPhone: senderPhone,
            customerName: session.customerName || cProfile?.name,
            userMessage: cleanMsg,
            source: "WhatsApp",
            ordersCount: cProfile?.totalOrders,
            totalSpent: cProfile?.totalSpent,
            isVip: cProfile?.isVip,
          }).catch((e) => console.error("Admin Handover Alert Error:", e));

          await safeSendMessage(sock, senderJid, {
            text:
              `👨‍💼 *تم إبلاغ فريق الدعم البشري والإدارة فوراً!*\n\n` +
              `لقد أوقفنا الردود الآلية مؤقتاً وسيتواصل معك أحد مسؤولي خدمة العملاء شخصياً عبر هذا الشات في أقرب وقت.\n\n` +
              `💬 تفضل بكتابة كل ما تحتاجه وسنتابع معك مباشرة. ✨\n\n` +
              `*(للرجوع للمساعد الآلي في أي وقت، اكتب: تفعيل البوت)*`,
          });
          continue;
        }

        // ══════════════════════════════════════════════════════════════
        // 0.2 وضع صمت البوت أثناء الدعم البشري (تحويل رسائل العميل لتليجرام)
        // ══════════════════════════════════════════════════════════════
        if (session.isHumanNeeded) {
          console.log("🤫 Human support mode active", { phone: maskPhone(senderPhone) });
          prisma.customerSession.update({
            where: { phone: senderPhone },
            data: { lastMessage: cleanMsg },
          }).catch(() => {});

          const forwardText =
            `💬 *رسالة واردة من عميل (دعم بشري)*:\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n` +
            `📞 *الهاتف:* \`${escapeMarkdown(senderPhone)}\`\n` +
            `📝 *الرسالة:* "${escapeMarkdown(cleanMsg)}"\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n` +
            `↩️ للرد عليه فوراً اكتب:\n` +
            `\`/reply ${senderPhone} رسالتك هنا\``;

          sendAdminDirectAlert(forwardText).catch((e) => console.error("Telegram Forward Error:", e));
          continue;
        }

        // ══════════════════════════════════════════════════════════════
        // 1. إلغاء الطلب أو تغيير المنتج في أي وقت وبأي مرحلة
        // ══════════════════════════════════════════════════════════════
        const isCancelOrChangeIntent =
          /^(إلغاء|الغاء|cancel)$/i.test(cleanMsg) ||
          /(غير|أغير|اغير|تغيير|تعديل|تبديل|بدل|بلاش|مش ده|مش عايز ده|مش عاوز ده|عاوز جهاز تاني|عايز جهاز تاني|منتج تاني|حاجة تانية|حاجه تانيه|لأ مش ده|لا مش ده|مش هو ده)/i.test(cleanMsg);

        if (isCancelOrChangeIntent && session.step !== "IDLE") {
          // فحص هل ذكر اسم منتج جديد في نفس الرسالة (مثلاً: "عاوز اغير واخد خلاط")؟
          const newProduct = await findProductByName(cleanMsg);
          if (newProduct && newProduct.id !== session.selectedProduct?.id) {
            session.selectedProduct = newProduct;
            session.lastViewedProduct = newProduct;
            session.quantity = 1;
            session.customerName = undefined;
            session.customerPhone = undefined;
            session.customerAddress = undefined;
            session.step = "WAITING_FOR_NAME";
            await safeSendMessage(sock, senderJid, {
              text:
                `تمام جداً يا فندم! 🌟 تم تعديل اختيارك إلى:\n` +
                `📦 *${newProduct.name}* (${newProduct.price.toLocaleString()} ج.م)\n\n` +
                `عشان نكمل حجز أوردرك، من فضلك اكتب **اسمك بالكامل** 📝`,
            });
            continue;
          } else {
            // العميل يريد تغيير المنتج أو الإلغاء
            session.step = "IDLE";
            session.selectedProduct = undefined;
            session.quantity = undefined;
            session.products = undefined;
            session.customerName = undefined;
            session.customerPhone = undefined;
            session.customerAddress = undefined;
            session.suggestedAddress = undefined;
            await safeSendMessage(sock, senderJid, {
              text:
                `تمام يا فندم ولا يهمك! 🌸 تم إلغاء اختيار المنتج السابق.\n\n` +
                `اكتبلي اسم الجهاز الجديد اللي محتاجه (مثلاً: كبة، خلاط، صاعق، دفاية...) أو اكتب *الكتالوج* لتصفح موقعنا وهساعدك فوراً! 🚀`,
            });
            continue;
          }
        }

        // ══════════════════════════════════════════════════════════════
        // 1.5 رسائل بمعرّف منتج مباشر (Product ID Deep Link)
        // مثال: منتج:5 أو product:3 أو p:7
        // ══════════════════════════════════════════════════════════════
        const productIdMatch = cleanMsg.match(/^(?:منتج|product|p)\s*[:\-]\s*(\d+)$/i);
        if (productIdMatch && session.step === "IDLE") {
          const productId = parseInt(productIdMatch[1], 10);
          const directProduct = await prisma.product.findFirst({
            where: { id: productId, isActive: true },
          });

          if (directProduct && directProduct.stock > 0) {
            session.lastViewedProduct = directProduct;

            const warrantyText = directProduct.warrantyMonths
              ? `🛡️ ضمان: *${directProduct.warrantyMonths} شهر* معتمد\n`
              : "";

            await safeSendMessage(sock, senderJid, {
              text:
                `أهلاً بحضرتك في *MG Group* 🌹\n\n` +
                `📦 *${directProduct.name}*\n` +
                `💰 السعر: *${directProduct.price.toLocaleString()} ج.م*\n` +
                warrantyText +
                `✅ متوفر بالمخزن: ${directProduct.stock} قطعة\n\n` +
                `━━━━━━━━━━━━━━━━━━━━\n` +
                `💬 عاوز تطلبه؟ ابعت *1*\n` +
                `📋 عاوز تعرف تفاصيل أكتر؟ ابعت *2*`,
            });
            continue;
          } else if (directProduct && directProduct.stock <= 0) {
            await safeSendMessage(sock, senderJid, {
              text:
                `⚠️ عذراً يا فندم، *${directProduct.name}* نفد من المخزون حالياً.\n` +
                `اكتب *الكتالوج* لمشاهدة كل المنتجات المتوفرة عندنا 📦`,
            });
            continue;
          } else {
            await safeSendMessage(sock, senderJid, {
              text:
                `⚠️ المنتج المطلوب غير موجود.\n` +
                `اكتب *الكتالوج* لمشاهدة كل أجهزتنا المتوفرة 📦`,
            });
            continue;
          }
        }

        // معالجة رد العميل على عرض المنتج المباشر (1 = طلب، 2 = تفاصيل)
        if (session.step === "IDLE" && session.lastViewedProduct) {
          if (/^(1|نعم|ايوه|أيوة|تمام|اه|أه|اوك|أوك|يلا|احجزلي|عايز|عاوز|عاوزه|اطلب|أطلب|هات|هاته|تمام هات|حابب|اشتري)$/i.test(cleanMsg.trim())) {
            const liveProduct = await prisma.product.findFirst({
              where: { id: session.lastViewedProduct.id, isActive: true },
            });
            if (liveProduct && liveProduct.stock > 0) {
              session.selectedProduct = liveProduct;
              session.quantity = 1;
              session.customerName = undefined;
              session.customerAddress = undefined;
              session.customerPhone = undefined;
              session.step = "WAITING_FOR_NAME";
              await safeSendMessage(sock, senderJid, {
                text:
                  `ممتاز! 🌟 هنسجل طلبك على:\n` +
                  `📦 *${liveProduct.name}* — ${liveProduct.price.toLocaleString()} ج.م\n` +
                  `الدفع عند الاستلام 💵\n\n` +
                  `📝 من فضلك اكتب *اسمك بالكامل*:`,
              });
              continue;
            }
          }
          if (/^(2|تفاصيل|مواصفات|معلومات|بكام|كام|اعرف اكتر)$/i.test(cleanMsg.trim())) {
            const p = session.lastViewedProduct;
            await safeSendMessage(sock, senderJid, {
              text:
                `🔹 *${p.name}*\n` +
                `💵 السعر: *${p.price.toLocaleString()} ج.م*\n` +
                `📦 المتاح: ${p.stock} قطعة\n` +
                `🛡️ الضمان: موجود ومعتمد\n` +
                `✅ الدفع عند الاستلام\n\n` +
                `💬 عاوز تطلبه؟ اكتب *عاوز أطلب* 🚀`,
            });
            continue;
          }
        }

        // ══════════════════════════════════════════════════════════════
        // 1.6 رسائل إعلانات وبوستات فيسبوك / عروض واتساب (Facebook Click-to-WhatsApp Ads)
        // ══════════════════════════════════════════════════════════════
        const contextInfo = (msg.message?.extendedTextMessage as any)?.contextInfo;
        const externalAdReply = contextInfo?.externalAdReply;
        const quotedText =
          contextInfo?.quotedMessage?.conversation ||
          contextInfo?.quotedMessage?.extendedTextMessage?.text ||
          "";
        const adTitle = externalAdReply?.title || "";
        const adBody = externalAdReply?.body || "";
        const adSourceUrl = externalAdReply?.sourceUrl || "";
        const fullAdContext = [adTitle, adBody, quotedText].filter(Boolean).join(" ");

        const isAdOrPostTrigger =
          Boolean(externalAdReply) ||
          Boolean(adSourceUrl) ||
          /(fb\.me|facebook\.com)/i.test(cleanMsg) ||
          /(هل يمكنني الحصول على مزيد من المعلومات|مزيد من المعلومات حول هذا|بخصوص البوست|بخصوص الاعلان|بخصوص الإعلان|عرض البوست|المنتج اللي في البوست|المنتج الموجود في البوست)/i.test(cleanMsg);

        if (isAdOrPostTrigger && session.step === "IDLE") {
          session.isFromPostOrAd = true;
          session.adContext = fullAdContext || cleanMsg;

          // مطابقة المنتج من الإعلان إن وجد (مثل صاعق الحشرات أو غيره)
          const matchedProduct = await findProductByName(fullAdContext || cleanMsg);
          if (matchedProduct) {
            session.selectedProduct = matchedProduct;
            session.lastViewedProduct = matchedProduct;
            session.adProductName = matchedProduct.name;
          } else if (/صاعق/i.test(fullAdContext || cleanMsg)) {
            session.adProductName = "صاعق الحشرات الكهربائي MG";
          }

          await safeSendMessage(sock, senderJid, {
            text:
              `أهلاً بحضرتك ❤️\n` +
              `نورتنا في MG Group 🌹\n` +
              `سعداء بتواصلك معانا بخصوص المنتج الموجود في البوست ❤️\n\n` +
              `تحت أمرك في أي استفسار، وهنوضح لحضرتك السعر وكل التفاصيل والعرض المتاح 👌\n\n` +
              `تحب نساعد حضرتك في إتمام الطلب؟ 📦`,
          });
          continue;
        }

        // إذا كان العميل قادماً من بوست أو إعلان ورد بالموافقة على إتمام الطلب:
        if (session.isFromPostOrAd && session.step === "IDLE") {
          const isAffirmative = /^(نعم|اه|أه|ايوه|أيوة|ايوة|تمام|ياريت|يا ريت|اوك|أوك|يلا|احجزلي|عايز اطلب|أكيد|اكيد|موافق|1)$/i.test(cleanMsg.trim());
          if (isAffirmative) {
            session.step = "WAITING_FOR_NAME";
            const productLabel = session.selectedProduct?.name || session.adProductName || "المنتج المعروض في البوست";
            const priceLabel = session.selectedProduct ? ` (السعر والعرض: ${session.selectedProduct.price.toLocaleString()} ج.م)` : "";
            await safeSendMessage(sock, senderJid, {
              text:
                `عظيم جداً يا فندم! 🌟\n` +
                `هنسجل طلبك على عرض *${productLabel}*${priceLabel} بالضمان المعتمد والتوصيل السريع. 🚚\n\n` +
                `عشان نجهز أوردرك، من فضلك اكتب **اسمك بالكامل** 📝`,
            });
            continue;
          }
        }

        // ══════════════════════════════════════════════════════════════
        // 2. التحيات المباشرة الصريحة (رد فوري مباشر 0 توكنز وبدون AI مع تمييز العميل القديم)
        // ══════════════════════════════════════════════════════════════
        const isGreeting = /^(السلام عليكم|سلام عليكم|سلام|ازيك|ازي حضرتك|مساء الخير|صباح الخير|اهلا|أهلا|أهلاً|مرحبا|هاي|hello|hi)$/i.test(cleanMsg);
        if (isGreeting && session.step === "IDLE") {
          const cProfile = await CustomerService.getCustomerProfile(senderPhone).catch(() => null);
          if (cProfile && cProfile.exists && cProfile.name) {
            const vipText = cProfile.isVip ? " 🌟 (عميلنا المميز)" : "";
            await safeSendMessage(sock, senderJid, {
              text:
                `أهلاً وسهلاً بك يا أستاذ *${cProfile.name}*${vipText} في *MG Group*! 🌸\n` +
                `يسعدنا خدمتك مجدداً.. اكتبلي اسم أي جهاز بتدور عليه وهقولك سعره ومواصفاته وعروضه فوراً، أو اكتب *الكتالوج* لتحميل الأسعار الرسمية PDF! 🤝`,
            });
          } else {
            await safeSendMessage(sock, senderJid, {
              text:
                `أهلاً بحضرتك في *MG Group* للأجهزة والتجهيزات المنزلية والكافيهات! 🌸\n` +
                `معاك المستشار الذكي للمبيعات في معرضنا بـ *13 جسر السويس - مصر الجديدة* 📍\n\n` +
                `أقدر أساعدك فوراً:\n` +
                `✨ اكتب اسم أي جهاز تحتاجه وهقولك سعره ومواصفاته وعروضه في ثوانٍ.\n` +
                `📄 لو حابب تتصفح قائمة الأسعار والخصومات الرسمية، اكتب بس *الكتالوج* وهيوصلك ملف PDF فوراً.\n` +
                `🚀 وللطلب المباشر السريع، ابعت طلبك وبياناتك وهنأكد حجزك فوراً!`,
            });
          }
          continue;
        }

        // ══════════════════════════════════════════════════════════════
        // 3. طلب عرض المنتجات والكتالوج والأسعار (إرسال رابط الموقع المباشر)
        // ══════════════════════════════════════════════════════════════
        // ⚠️ الكتالوج له أولوية على نية الشراء لو ذُكر صراحةً في الرسالة
        const hasCatalogKeyword = /(كتالوج|الكتالوج|الكاتلوج|كاتلوج|الكتلوج)/i.test(cleanMsg);
        const isMenuTrigger = (hasCatalogKeyword || (/(منتجات|المنتجات|اسعار|الاسعار|الأسعار|قائمة|القائمة|menu|المتوفر|المتاح|البضاعة|الموقع|موقع)/i.test(cleanMsg) && !hasPurchaseIntent(cleanMsg)));
        if (isMenuTrigger && session.step === "IDLE") {
          await safeSendMessage(sock, senderJid, {
            text:
              `أهلاً بحضرتك يا فندم في *شركة المصطفى | MG Group*! 🛍️🌹\n\n` +
              `تقدر تتصفح كافة الأجهزة والمواصفات والأسعار المحدثة مباشرة عبر متجرنا الإلكتروني الرسمي:\n` +
              `🌐 https://elmostafagroup.com/\n\n` +
              `💡 أو اكتبلي اسم الجهاز اللي بتدور عليه هنا وهقولك سعره وتفاصيله فوراً! 🚀`,
          });
          continue;
        }

        // ══════════════════════════════════════════════════════════════
        // 3.1 التنقل بين صفحات القائمة (التالي / السابق)
        // ══════════════════════════════════════════════════════════════
        const isNext = /^(التالي|تالي|next|المزيد|بعده|⬇️)$/i.test(cleanMsg.trim());
        const isPrev = /^(السابق|سابق|prev|previous|قبله|⬆️)$/i.test(cleanMsg.trim());

        if ((isNext || isPrev) && session.step === "WAITING_FOR_PRODUCT_SELECTION" && session.allProducts) {
          const totalPages = Math.ceil(session.allProducts.length / PAGE_SIZE);
          let nextPage = (session.currentPage || 0) + (isNext ? 1 : -1);
          nextPage = Math.max(0, Math.min(nextPage, totalPages - 1));
          await sendNumberedMenu(sock, senderJid, undefined, nextPage);
          continue;
        }

        // ══════════════════════════════════════════════════════════════
        // 4. استفسار مباشر وسريع عن منتج وسعره ومخزونه (رد فوري 0 توكنز)
        // ══════════════════════════════════════════════════════════════
        if (session.step === "IDLE") {
          const productInMsg = await findProductByName(cleanMsg);
          if (productInMsg) {
            session.lastViewedProduct = productInMsg;
          }

          const isPriceOrInfo = /(بكام|كام|سعر|تكلفة|تفاصيل|مواصفات|معلومات|متاح|متوفر|مخزون)/i.test(cleanMsg);
          if (productInMsg && isPriceOrInfo && !hasPurchaseIntent(cleanMsg)) {
            const cardText =
              `🔹 *${productInMsg.name}*\n` +
              `💵 السعر: *${productInMsg.price.toLocaleString()} ج.م*\n` +
              `📦 المخزون المتاح: *${productInMsg.stock} قطعة*\n\n` +
              `💡 *للطلب الفوري:* اكتب *حابب أطلب واحد* أو ابعت بياناتك (الاسم والعنوان) وهنبدأ تجهيز طلبك فوراً! 🚀`;
            await safeSendMessage(sock, senderJid, { text: cardText });
            continue;
          }
        }

        // ══════════════════════════════════════════════════════════════
        // 3. One-Shot: رسالة واحدة كاملة البيانات الحقيقية (الذكاء الفوري)
        //    مثال: "اسم المنتج كبه / الاسم علي / العنون العباسيه / الرقم 01270440136"
        // ══════════════════════════════════════════════════════════════
        if (session.step === "IDLE" || session.step === "WAITING_FOR_PRODUCT_SELECTION") {
          const oneShot = await extractOrderFromFreeText(cleanMsg, senderPhone);
          // تحقق ذكي: التقاط الطلب لو توفر المنتج ورقم الهاتف وعنوان صالح
          if (
            oneShot &&
            oneShot.productId &&
            oneShot.customerName &&
            oneShot.customerAddress &&
            oneShot.customerAddress.length >= 3 &&
            oneShot.customerPhone &&
            isRealPhoneNumber(oneShot.customerPhone)
          ) {
            const matchedProduct = await prisma.product.findUnique({ where: { id: oneShot.productId } });

            if (matchedProduct && matchedProduct.stock > 0) {
              session.selectedProduct = matchedProduct;
              session.lastViewedProduct = matchedProduct;
              session.quantity = oneShot.quantity || 1;
              session.customerName = oneShot.customerName;
              session.customerPhone = oneShot.customerPhone;
              session.customerAddress = oneShot.customerAddress;
              session.step = "WAITING_FOR_CONFIRM";

              const total = matchedProduct.price * (session.quantity || 1);
              const summaryMsg =
                `🤖 *فهمت طلبك يا أستاذ/ة ${session.customerName}! تفاصيل الأوردر:*\n\n` +
                `📦 المنتج: *${matchedProduct.name}*\n` +
                `🔢 الكمية: *${session.quantity} قطعة*\n` +
                `💰 الإجمالي: *${total.toLocaleString()} ج.م* (الدفع عند الاستلام)\n` +
                `👤 الاسم: *${session.customerName}*\n` +
                `📞 الهاتف: *${session.customerPhone}*\n` +
                `📍 العنوان: *${session.customerAddress}*\n\n` +
                `━━━━━━━━━━━━━━━━━━━━\n` +
                `✅ أرسل *1* أو *تأكيد* لإرسال الطلب فوراً لسيستم الشحن\n` +
                `❌ أرسل *2* للإلغاء`;

              await safeSendMessage(sock, senderJid, { text: summaryMsg });
              continue;
            }
          }
        }

        // ══════════════════════════════════════════════════════════════
        // 3.5 طبقة فحص نية الشراء الصريحة (Rule-Based Keyword Matching)
        // إذا العميل كتب "حابب اطلب واحد" أو "عايز اشتري ديل"
        // ══════════════════════════════════════════════════════════════
        if (session.step === "IDLE") {
          const productInMsg = await findProductByName(cleanMsg);
          // إذا ذكر العميل منتج في رسالته، نحفظه كآخر منتج تم الاطلاع عليه
          if (productInMsg) {
            session.lastViewedProduct = productInMsg;
          }

          // فحص هل الرسالة تحتوي على نية شراء صريحة؟
          if (hasPurchaseIntent(cleanMsg)) {
            const targetProduct = productInMsg || session.lastViewedProduct;

            if (targetProduct) {
              const liveProduct = await prisma.product.findUnique({ where: { id: targetProduct.id } });
              if (liveProduct && liveProduct.stock > 0) {
                // استخراج الكمية إن وجدت، أو افتراضي 1
                let qty = 1;
                const qtyMatch = cleanMsg.match(/(\d+)\s*(?:قطعة|حبة|عدد|pieces?|qty)?/i);
                if (qtyMatch && parseInt(qtyMatch[1], 10) > 0) {
                  qty = Math.min(parseInt(qtyMatch[1], 10), liveProduct.stock);
                }

                session.selectedProduct = liveProduct;
                session.lastViewedProduct = liveProduct;
                session.quantity = qty;
                // تفريغ أي بيانات وهمية سابقة وإجبار التدفق خطوة بخطوة
                session.customerName = undefined;
                session.customerPhone = undefined;
                session.customerAddress = undefined;
                session.step = "WAITING_FOR_NAME";

                const replyText =
                  `ممتاز جداً! تم اختيار: *${liveProduct.name}* (${liveProduct.price.toLocaleString()} ج.م) 📦\n\n` +
                  `عشان نجهز أوردرك، من فضلك اكتب **اسمك بالكامل** 📝`;

                await safeSendMessage(sock, senderJid, { text: replyText });
                continue;
              } else if (liveProduct && liveProduct.stock <= 0) {
                await safeSendMessage(sock, senderJid, {
                  text: `⚠️ عذراً يا فندم، المنتج (*${liveProduct.name}*) نفد من المخزون حالياً.\nاكتب *الكتالوج* أو اسألني عن أي جهاز بديل متوفر وسأساعدك فوراً! 🌸`,
                });
                continue;
              }
            } else {
              // نية شراء بدون ذكر منتج ولا يوجد منتج محفوظ في الجلسة -> عرض القائمة المرقمة فوراً
              await sendNumberedMenu(
                sock,
                senderJid,
                `أهلاً بك يا فندم! 🛍️ يسعدنا خدمتك.\nمن فضلك اختر رقم المنتج الذي تود شراءه من القائمة:`
              );
              continue;
            }
          }
        }

        // أجب عن أسئلة العميل أثناء جمع بيانات الطلب دون مسح الجلسة أو إعادة السؤال السابق.
        const isQuestionDuringOrder = session.step !== "IDLE" &&
          (/[؟?]/.test(cleanMsg) || /(بكام|كام|سعر|أسعار|اسعار|مواصفات|تفاصيل|متاح|متوفر|ضمان|عنوان|فين|لوكيشن|توصيل|شحن)/i.test(cleanMsg));
        if (isQuestionDuringOrder) {
          const nextStepReminder = session.step === "WAITING_FOR_PRODUCT_SELECTION"
            ? "الخطوة التالية: اختار رقم المنتج من القائمة المرسلة لك."
            : session.step === "WAITING_FOR_QUANTITY"
              ? "الخطوة التالية: ابعت الكمية المطلوبة."
              : session.step === "WAITING_FOR_NAME"
                ? "الخطوة التالية: ابعت اسمك بالكامل."
                : session.step === "WAITING_FOR_ADDRESS"
                  ? "الخطوة التالية: ابعت عنوان التوصيل بالتفصيل."
                  : session.step === "WAITING_FOR_PHONE"
                    ? "الخطوة التالية: ابعت رقم الموبايل للتأكيد أو اكتب تخطي لاستخدام رقم واتسابك إذا كان متاحاً."
                    : "الطلب جاهز؛ ابعت 1 للتأكيد أو 2 للإلغاء.";
          try {
            const lastCall = lastAiRequest.get(senderPhone) || 0;
            if (Date.now() - lastCall < 2000) {
              await new Promise((resolve) => setTimeout(resolve, 1500));
            }
            lastAiRequest.set(senderPhone, Date.now());
            const productContext = await OrderService.getProductsContext();
            const answer = await askGeminiWithIntent(cleanMsg, productContext);
            await safeSendMessage(sock, senderJid, {
              text: `${answer.reply}\n\n💡 ${nextStepReminder}`,
            });
          } catch (questionErr: any) {
            console.error("❌ تعذر الرد على استفسار أثناء الطلب:", questionErr?.message || questionErr);
            await safeSendMessage(sock, senderJid, {
              text: `أهلاً بحضرتك، استفسارك مهم وهنساعدك فيه.\n\n💡 ${nextStepReminder}`,
            });
          }
          continue;
        }

        // ══════════════════════════════════════════════════════════════
        // 4. مرحلة اختيار المنتج من القائمة المرقمة
        // ══════════════════════════════════════════════════════════════
        if (session.step === "WAITING_FOR_PRODUCT_SELECTION") {
          const selectedIdx = parseInt(normalizeArabicDigits(cleanMsg), 10) - 1;
          if (!isNaN(selectedIdx) && session.products && session.products[selectedIdx]) {
            const chosen = session.products[selectedIdx];

            const liveProduct = await prisma.product.findFirst({ where: { id: chosen.id, isActive: true } });
            if (!liveProduct || liveProduct.stock <= 0) {
              await safeSendMessage(sock, senderJid, {
                text: "⚠️ عذراً، هذا المنتج نفد من المخزون للتو! أرسل رقماً آخر أو اكتب *الكتالوج* لعرض الأسعار والمنتجات المحدثة.",
              });
              continue;
            }

            session.selectedProduct = liveProduct;
            session.step = "WAITING_FOR_QUANTITY";

            const replyText =
              `✅ ممتاز! لقد اخترت:\n*${liveProduct.name}*\n` +
              `💵 السعر: *${liveProduct.price.toLocaleString()} ج.م*\n` +
              `📦 المتاح بالمخزن: ${liveProduct.stock} قطعة\n\n` +
              `🔢 *كم عدد القطع التي ترغب في طلبها؟*\n` +
              `(أرسل رقماً فقط، مثلاً: 1 أو 2 — أو أرسل "إلغاء")`;

            await safeSendMessage(sock, senderJid, { text: replyText });
            continue;
          }
          // رقم غير صالح → نتركه يمر لـ Gemini
        }

        // ══════════════════════════════════════════════════════════════
        // 5. مرحلة تحديد الكمية
        // ══════════════════════════════════════════════════════════════
        if (session.step === "WAITING_FOR_QUANTITY") {
          const qty = parseInt(normalizeArabicDigits(cleanMsg), 10);
          if (isNaN(qty) || qty <= 0) {
            await safeSendMessage(sock, senderJid, {
              text: "⚠️ برجاء إرسال رقم صحيح وموجب للكمية (مثال: 1 أو 2) أو أرسل *إلغاء*:",
            });
            continue;
          }

          if (session.selectedProduct && qty > session.selectedProduct.stock) {
            await safeSendMessage(sock, senderJid, {
              text: `⚠️ عذراً، المخزون المتبقي هو (${session.selectedProduct.stock}) قطعة فقط. يرجى إرسال كمية أقل أو اكتب *إلغاء*:`,
            });
            continue;
          }

          session.quantity = qty;
          session.step = "WAITING_FOR_NAME";

          const totalEstimate = (session.selectedProduct?.price || 0) * qty;
          await safeSendMessage(sock, senderJid, {
            text:
              `👍 تمام! الكمية: *${qty} قطعة* — الإجمالي: *${totalEstimate.toLocaleString()} ج.م*\n\n` +
              `📝 من فضلك اكتب *اسمك الكريم* (الاسم الثلاثي) لتسجيل الفاتورة:`,
          });
          continue;
        }

        // ══════════════════════════════════════════════════════════════
        // 6. مرحلة إدخال الاسم
        // ══════════════════════════════════════════════════════════════
        if (session.step === "WAITING_FOR_NAME") {
          // فحص هل العميل ذكر منتج جديد بدلاً من كتابة اسمه؟
          const maybeProduct = await findProductByName(cleanMsg);
          if (maybeProduct && maybeProduct.id !== session.selectedProduct?.id) {
            session.selectedProduct = maybeProduct;
            session.lastViewedProduct = maybeProduct;
            session.quantity = 1;
            await safeSendMessage(sock, senderJid, {
              text:
                `تمام يا فندم! 🌟 تم تعديل اختيارك إلى:\n` +
                `📦 *${maybeProduct.name}* (${maybeProduct.price.toLocaleString()} ج.م)\n\n` +
                `عشان نجهز أوردرك، من فضلك اكتب **اسمك بالكامل** 📝`,
            });
            continue;
          }

          // رفض الردود النفيية أو رسائل تغيير المنتج
          const isNegation = /^(لا|لأ|لاء|مش|مو|مو ده|لا مش|مش ده|غلط|مش كده)/i.test(cleanMsg.trim());
          const hasProductRefusal = isNegation || /(الكتالوج|الكاتلوج|اشوف|عاوز اشوف|عايز اشوف|تاني|غير|بدل)/i.test(cleanMsg);
          if (hasProductRefusal) {
            session.step = "IDLE";
            session.selectedProduct = undefined;
            session.customerName = undefined;
            await safeSendMessage(sock, senderJid, {
              text:
                `تمام يا فندم! 🌸\n` +
                `اكتبلي اسم المنتج اللي بتدور عليه وهساعدك فوراً،\n` +
                `أو اكتب *الكتالوج* لمشاهدة كل أجهزتنا والأسعار.`,
            });
            continue;
          }

          // فحص هل الرسالة سؤال أو استفسار؟
          const isQuestionOrInquiry =
            /(بكام|كام|سعر|تكلفة|تفاصيل|مواصفات|ضمان|عنوان|فين|موقع|توصيل|شحن|\?|؟)/i.test(cleanMsg);
          if (isQuestionOrInquiry) {
            const productContext = await OrderService.getProductsContext();
            const aiAnswer = await askGeminiWithIntent(cleanMsg, productContext);
            await safeSendMessage(sock, senderJid, {
              text:
                `${aiAnswer.reply}\n\n` +
                `*(ولإتمام حجز أوردر جهازك السابق، اكتب اسمك الكريم أولاً)* 📝`,
            });
            continue;
          }

          if (cleanMsg.length < 3 || cleanMsg.length > 60) {
            await safeSendMessage(sock, senderJid, {
              text: "⚠️ يرجى كتابة اسمك الحقيقي بالكامل (من 3 إلى 60 حرف):",
            });
            continue;
          }

          // رفض الأسماء التي تحتوي على أرقام أو كلمات طلب واضحة
          const hasNumbers = /\d/.test(cleanMsg);
          const hasOrderKeywords = /(عايز|عاوز|اطلب|اشتري|واحد|هات|محتاج|اوردر|طلب)/i.test(cleanMsg);
          if (hasNumbers || hasOrderKeywords) {
            await safeSendMessage(sock, senderJid, {
              text: "⚠️ من فضلك اكتب *اسمك الكريم فقط* (بالحروف بدون أرقام):",
            });
            continue;
          }

          session.customerName = cleanMsg;
          session.step = "WAITING_FOR_ADDRESS";

          await safeSendMessage(sock, senderJid, {
            text:
              `تمام يا فندم *${cleanMsg}*! 🌹\n\n` +
              `📍 *الخطوة التالية:* ابعت عنوان التوصيل بالتفصيل (المنطقة والشارع ورقم المبنى).`,
          });
          continue;
        }

        // ══════════════════════════════════════════════════════════════
        // 7. مرحلة إدخال رقم الهاتف (جديد)
        // ══════════════════════════════════════════════════════════════
        if (session.step === "WAITING_FOR_PHONE") {
          const isSkip = /^(تخطي|تخطى|skip|بعدين|لا)$/i.test(cleanMsg.trim());

          if (isSkip) {
            // ✅ إصلاح: تخطي يُستخدم senderPhone فقط لو كان رقم هاتف حقيقي (مش LID)
            if (isRealPhoneNumber(senderPhone)) {
              session.customerPhone = senderPhone;
            } else {
              // الـ senderPhone هو LID → نرفض التخطي ونطلب رقم حقيقي
              await safeSendMessage(sock, senderJid, {
                text:
                  `⚠️ لا يمكن استخدام رقم واتسابك تلقائياً في هذه الحالة.\n` +
                  `📞 يرجى إرسال رقم موبايلك الحقيقي للتواصل (مثال: 01012345678):`,
              });
              continue;
            }
          } else {
            const extractedPhone = extractPhoneFromText(cleanMsg);
            if (!extractedPhone) {
              await safeSendMessage(sock, senderJid, {
                text:
                  `⚠️ لم أتعرف على رقم هاتف صالح في رسالتك.\n` +
                  `يرجى إرسال رقمك بالأرقام فقط (مثال: 01012345678 أو 201012345678)\n` +
                  `أو أرسل كلمة *تخطي* لاستخدام رقم واتسابك.`,
              });
              continue;
            }
            session.customerPhone = extractedPhone;
          }

          session.step = "WAITING_FOR_CONFIRM";

          const total = (session.selectedProduct?.price || 0) * (session.quantity || 1);
          const displayPhone = session.customerPhone || (isRealPhoneNumber(senderPhone) ? senderPhone : "—");
          const summaryMsg =
            `📋 *ملخص طلبك — راجع البيانات وأكد:*\n\n` +
            `📦 المنتج: *${session.selectedProduct?.name}*\n` +
            `🔢 الكمية: *${session.quantity} قطعة*\n` +
            `💰 الإجمالي: *${total.toLocaleString()} ج.م*\n` +
            `👤 الاسم: *${session.customerName}*\n` +
            `📍 العنوان: *${session.customerAddress}*\n` +
            `📞 الهاتف: *${displayPhone}*\n\n` +
            `━━━━━━━━━━━━━━━━━━━━\n` +
            `✅ *1* — تأكيد وإرسال الطلب الآن\n` +
            `❌ *2* — إلغاء الطلب`;

          await safeSendMessage(sock, senderJid, { text: summaryMsg });
          continue;
        }

        // ══════════════════════════════════════════════════════════════
        // 8. مرحلة إدخال العنوان → طلب رقم الهاتف
        // ══════════════════════════════════════════════════════════════
        if (session.step === "WAITING_FOR_ADDRESS") {
          let chosenAddress = cleanMsg;
          const isConfirmSuggested = /^(نعم|ايوه|أيوة|تمام|اه|أه|yes|اوك|أوك)$/i.test(cleanMsg.trim());

          if (isConfirmSuggested && session.suggestedAddress) {
            chosenAddress = session.suggestedAddress;
          } else if (cleanMsg.length < 5 || cleanMsg.length > 250) {
            await safeSendMessage(sock, senderJid, {
              text: "⚠️ اكتب عنوان توصيل واضحاً ومفصلاً (5 أحرف على الأقل)، ويشمل المنطقة والشارع ورقم المبنى:",
            });
            continue;
          }

          session.customerAddress = chosenAddress;
          session.step = "WAITING_FOR_PHONE";

          await safeSendMessage(sock, senderJid, {
            text:
              `✅ تمام، سجلت عنوان التوصيل.\n\n` +
              `📞 *الخطوة التالية:* ابعت رقم الموبايل للتأكيد والتوصيل، أو اكتب *تخطي* لاستخدام رقم واتسابك إذا كان متاحاً.`,
          });
          continue;
        }

        // ══════════════════════════════════════════════════════════════
        // 9. مرحلة التأكيد النهائي (جديد) — 1=تأكيد / 2=إلغاء
        // ══════════════════════════════════════════════════════════════
        if (session.step === "WAITING_FOR_CONFIRM") {
          const choice = normalizeArabicDigits(cleanMsg.trim());
          const isConfirm =
            choice === "1" ||
            /^(تأكيد|تاكيد|أكد|اكد|نعم|تمام|اه\s+تمام|أه\s+تمام|ايوه|أيوة|اوك|أوك|موافق|سجل|اكيد|أكيد)$/i.test(
              cleanMsg.trim()
            ) ||
            cleanMsg.trim().includes("تأكيد") ||
            cleanMsg.trim().includes("تمام") ||
            cleanMsg.trim().includes("سجل");

          const isCancel =
            choice === "2" ||
            /^(إلغاء|الغاء|لا|لأ|cancel)$/i.test(cleanMsg.trim()) ||
            cleanMsg.trim().includes("إلغاء") ||
            cleanMsg.trim().includes("الغاء");

          if (isConfirm) {
            await createAndConfirmWAOrder(sock, senderJid, session);
            continue;
          } else if (isCancel) {
            session.step = "IDLE";
            session.selectedProduct = undefined;
            session.quantity = undefined;
            session.products = undefined;
            session.customerName = undefined;
            session.customerPhone = undefined;
            session.customerAddress = undefined;
            await safeSendMessage(sock, senderJid, {
              text: "❌ تم إلغاء الطلب. تقدر تسألني في أي وقت عن أي جهاز أو تطلب *الكتالوج*، وتحت أمرك دائماً! 😊",
            });
            continue;
          } else {
            // رد غير مفهوم في مرحلة التأكيد
            await safeSendMessage(sock, senderJid, {
              text:
                `⚠️ لم أفهم اختيارك يا فندم.\n` +
                `أرسل *1* أو *تأكيد* لإتمام الطلب وتسجيله، أو *2* للإلغاء.`,
            });
            continue;
          }
        }

        // ══════════════════════════════════════════════════════════════
        // 10. معالجة الرسائل العادية عبر Google Gemini AI (مع حماية التردد)
        // ══════════════════════════════════════════════════════════════
        try {
          // حماية الـ API من التردد العالي (AI Throttling / Rate-Limit Protection)
          const lastCall = lastAiRequest.get(senderPhone) || 0;
          const timeSinceLast = Date.now() - lastCall;
          if (timeSinceLast < 2000) {
            // تأخير هادئ لمنع خطأ 429
            await new Promise((resolve) => setTimeout(resolve, 1500));
          }
          lastAiRequest.set(senderPhone, Date.now());

          const productListContext = await OrderService.getProductsContext();
          const userMessageToAi = session.isFromPostOrAd && (session.adContext || session.adProductName)
            ? `${userMessage}\n[سياق إضافي: العميل قادم من إعلان/بوست فيسبوك بخصوص: ${session.adProductName || session.adContext}]`
            : userMessage;
          const aiResult = await askGeminiWithIntent(userMessageToAi, productListContext);

          // تحقق صارم: هل بيانات الأوردر من الـ AI مكتملة وحقيقية 100%؟
          const isCompleteAiOrder =
            aiResult.intent === "ORDER" &&
            aiResult.orderData?.productId &&
            aiResult.orderData?.customerName &&
            aiResult.orderData.customerName !== "عميل واتساب" &&
            aiResult.orderData.customerName.length >= 3 &&
            !/(عايز|عاوز|اطلب|اشتري|واحد|هات|محتاج)/i.test(aiResult.orderData.customerName) &&
            aiResult.orderData?.customerAddress &&
            aiResult.orderData.customerAddress.length >= 5 &&
            !/(عايز|عاوز|اطلب|اشتري|واحد|هات|محتاج)/i.test(aiResult.orderData.customerAddress) &&
            aiResult.orderData?.customerPhone &&
            isRealPhoneNumber(aiResult.orderData.customerPhone);

          if (isCompleteAiOrder && aiResult.orderData?.productId) {
            // نجهز الجلسة ونعرض ملخص التأكيد لأن البيانات حقيقية وكاملة
            const liveProduct = await prisma.product.findFirst({ where: { id: aiResult.orderData.productId, isActive: true } });
            if (liveProduct && liveProduct.stock > 0) {
              session.selectedProduct = liveProduct;
              session.lastViewedProduct = liveProduct;
              session.quantity = aiResult.orderData.quantity || 1;
              session.customerName = aiResult.orderData.customerName;
              session.customerPhone = aiResult.orderData.customerPhone;
              session.customerAddress = aiResult.orderData.customerAddress;
              session.step = "WAITING_FOR_CONFIRM";

              const total = liveProduct.price * session.quantity;
              const aiSummaryMsg =
                `🤖 *فهمت طلبك! راجع التفاصيل:*\n\n` +
                `📦 المنتج: *${liveProduct.name}*\n` +
                `🔢 الكمية: *${session.quantity} قطعة*\n` +
                `💰 الإجمالي: *${total.toLocaleString()} ج.م*\n` +
                `👤 الاسم: *${session.customerName}*\n` +
                `📞 الهاتف: *${session.customerPhone}*\n` +
                `📍 العنوان: *${session.customerAddress}*\n\n` +
                `━━━━━━━━━━━━━━━━━━━━\n` +
                `✅ *1* — تأكيد وإرسال الطلب الآن\n` +
                `❌ *2* — إلغاء الطلب`;

              await safeSendMessage(sock, senderJid, { text: aiSummaryMsg });
              continue;
            }
          }

          // لو حدد الذكاء الاصطناعي نية شراء منتج (أو ORDER ببيانات ناقصة) -> إجبار الانتقال لـ WAITING_FOR_NAME
          if ((aiResult.intent === "BUY_PRODUCT" || aiResult.intent === "ORDER") && aiResult.orderData?.productId) {
            const liveProduct = await prisma.product.findFirst({ where: { id: aiResult.orderData.productId, isActive: true } });
            if (liveProduct && liveProduct.stock > 0) {
              session.selectedProduct = liveProduct;
              session.lastViewedProduct = liveProduct;
              session.quantity = aiResult.orderData.quantity || 1;
              session.customerName = undefined;
              session.customerPhone = undefined;
              session.customerAddress = undefined;
              session.step = "WAITING_FOR_NAME";

              const replyMsg =
                `ممتاز جداً! تم اختيار: *${liveProduct.name}* (${liveProduct.price.toLocaleString()} ج.م) 📦\n\n` +
                `عشان نجهز أوردرك، من فضلك اكتب **اسمك بالكامل** 📝`;

              await safeSendMessage(sock, senderJid, { text: replyMsg });
              continue;
            }
          }

          // حفظ آخر منتج تم الاستفسار عنه لاستخدامه عند الرغبة بالشراء لاحقاً
          const queriedProduct = await findProductByName(userMessage);
          if (queriedProduct) {
            session.lastViewedProduct = queriedProduct;
          }

          // رد AI طبيعي وذكي مباشرة بدون رسائل إجبارية مزعجة
          await safeSendMessage(sock, senderJid, { text: aiResult.reply });
        } catch (err: any) {
          console.error("❌ خطأ أثناء معالجة رسالة الواتساب عبر Gemini:", err.message);
          await safeSendMessage(sock, senderJid, {
            text: "أهلاً بك في *MG Group*! 🌸 تفضل بسؤالك عن أي جهاز وسأجيبك فوراً، أو اكتب *الكتالوج* لتحميل قائمة الأسعار الرسمية.",
          });
        }
      } catch (msgErr: any) {
        console.error("❌ خطأ غير متوقع أثناء معالجة رسالة واتساب مفردة:", msgErr?.message || msgErr);
      } finally {
        const sPhone = msg.key?.remoteJid ? msg.key.remoteJid.replace(/@(s\.whatsapp\.net|lid)$/, "") : "";
        if (sPhone) {
          processingSenders.delete(sPhone);
          const queue = senderQueues.get(sPhone);
          const nextMessage = queue?.shift();
          if (queue?.length) senderQueues.set(sPhone, queue);
          else senderQueues.delete(sPhone);
          if (nextMessage) {
            setImmediate(() => {
              void sock.ev.emit("messages.upsert", { messages: [nextMessage], type: "notify" });
            });
          }
        }
      }
    }
  });
  } catch (err: any) {
    lastConnectionError = err?.message ? String(err.message).slice(0, 200) : "فشل تشغيل خدمة الواتساب";
    console.error("❌ فشل تشغيل خدمة الواتساب Baileys:", err.message);
  } finally {
    connectInProgress = false;
  }
}
