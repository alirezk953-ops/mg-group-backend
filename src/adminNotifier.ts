/**
 * ═══════════════════════════════════════════════════════════════
 * 🔔 Admin Notifier — نظام التنبيهات الفورية للإدارة
 * ═══════════════════════════════════════════════════════════════
 * بيبعت إشعار فوري على جروب/شات تليجرام الإدارة فور تأكيد أي أوردر
 * سواء جاء من واتساب أو تليجرام أو لوحة التحكم
 */

import { isMessagingBotsEnabled } from "./env";

function getTelegramBotToken(): string | undefined {
  return process.env.TELEGRAM_BOT_TOKEN;
}

function getAdminChatId(): string | undefined {
  return process.env.ADMIN_TELEGRAM_CHAT_ID;
}

function resolveAdminChatId(consoleLabel: string, consolePayload?: unknown): string | null {
  if (!isMessagingBotsEnabled()) {
    console.info("🔕 تم تخطي تنبيه تيليجرام لأن البوتات معطلة (ENABLE_MESSAGING_BOTS=false).");
    return null;
  }
  const adminChatId = getAdminChatId();
  if (!adminChatId) {
    if (consolePayload !== undefined) {
      console.log(consoleLabel, consolePayload);
    }
    return null;
  }
  return adminChatId;
}

/**
 * بيبعت رسالة نصية عبر Telegram Bot API مباشرة (بدون Telegraf)
 */
async function sendTelegramMessage(chatId: string, text: string): Promise<boolean> {
  if (!isMessagingBotsEnabled()) {
    console.info("🔕 تم تخطي إرسال رسالة تيليجرام لأن البوتات معطلة (ENABLE_MESSAGING_BOTS=false).");
    return false;
  }
  const botToken = getTelegramBotToken();
  if (!botToken || !chatId) return false;
  try {
    const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "Markdown",
      }),
    });
    if (!res.ok) {
      const err = await res.text();
      console.error("❌ Admin Notifier: فشل إرسال التنبيه:", err);
      return false;
    }
    return true;
  } catch (err: any) {
    console.error("❌ Admin Notifier: خطأ في الاتصال:", err.message);
    return false;
  }
}

/**
 * إرسال رسالة مباشرة إلى شات/جروب الإدارة على تليجرام
 */
export async function sendAdminDirectAlert(text: string): Promise<boolean> {
  const adminChatId = resolveAdminChatId("📢 [Admin Direct Alert - Console]:\n", text);
  if (!adminChatId) return false;
  return await sendTelegramMessage(adminChatId, text);
}

/**
 * الشكل الكامل لبيانات الأوردر اللي بيتبعت في التنبيه
 */
export interface OrderNotificationData {
  orderCode: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  productName: string;
  quantity: number;
  total: number;
  source: "WhatsApp" | "Telegram" | "Dashboard"; // مصدر الأوردر
}

/**
 * 🔔 الدالة الرئيسية — بتبعت تنبيه الإدارة عند كل أوردر جديد
 */
export async function notifyAdminNewOrder(data: OrderNotificationData): Promise<void> {
  const adminChatId = resolveAdminChatId(
    "📢 [Admin Alert - Console Only] أوردر جديد:",
    JSON.stringify(data, null, 2)
  );
  if (!adminChatId) return;

  const sourceEmoji =
    data.source === "WhatsApp" ? "💬 واتساب" :
    data.source === "Telegram" ? "✈️ تليجرام" : "🖥️ لوحة التحكم";

  const message =
    `🔔 *أوردر جديد وارد!* ${sourceEmoji}\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `🏷️ *كود الأوردر:* \`#${data.orderCode.slice(0, 8).toUpperCase()}\`\n` +
    `👤 *العميل:* ${data.customerName}\n` +
    `📞 *الهاتف:* \`${data.customerPhone}\`\n` +
    `📍 *العنوان:* ${data.customerAddress}\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `📦 *المنتج:* ${data.productName}\n` +
    `🔢 *الكمية:* ${data.quantity} قطعة\n` +
    `💰 *الإجمالي:* *${data.total.toLocaleString()} ج.م*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `⏱️ ${new Date().toLocaleString("ar-EG", { timeZone: "Africa/Cairo" })}`;

  const sent = await sendTelegramMessage(adminChatId, message);

  if (sent) {
    console.log(`✅ Admin Notifier: تم إرسال تنبيه الأوردر #${data.orderCode.slice(0, 8)} للإدارة.`);
  }
}

/**
 * بيانات تنبيه التحويل للدعم البشري
 */
export interface HumanHandoverNotificationData {
  customerPhone: string;
  customerName?: string;
  userMessage: string;
  source: "WhatsApp" | "Telegram";
  ordersCount?: number;
  totalSpent?: number;
  isVip?: boolean;
}

/**
 * 🚨 تنبيه الإدارة لطلب تدخل بشري فوري (Live Agent Handover)
 */
export async function notifyAdminHumanHandover(data: HumanHandoverNotificationData): Promise<void> {
  const adminChatId = resolveAdminChatId(
    "📢 [Live Support Alert - Console Only]:",
    JSON.stringify(data, null, 2)
  );
  if (!adminChatId) return;

  const sourceEmoji = data.source === "WhatsApp" ? "💬 واتساب" : "✈️ تليجرام";
  const vipBadge = data.isVip ? " 🎖️ *(عميل VIP مميز)*" : "";
  const crmStats = (data.ordersCount !== undefined && data.ordersCount > 0)
    ? `\n📊 *سجل العميل:* ${data.ordersCount} طلبات سابقة | إجمالي مسحوبات: *${(data.totalSpent || 0).toLocaleString()} ج.م*`
    : "";

  const message =
    `🚨 *طلب تدخل بشري عاجل (Live Support)!* ${sourceEmoji}\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `👤 *العميل:* ${data.customerName || "عميل غير مسجل"}${vipBadge}\n` +
    `📞 *الهاتف:* \`${data.customerPhone}\`${crmStats}\n` +
    `💬 *الرسالة الأخيرة:* "${data.userMessage}"\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `⚠️ *تم إيقاف الرد الآلي للعميل مؤقتاً لحين التدخل.*\n\n` +
    `↩️ *للرد الفوري على العميل من تليجرام:*\n` +
    `\`/reply ${data.customerPhone} رسالتك هنا\`\n\n` +
    `🔄 *لإعادة تفعيل البوت لهذا العميل أرسل:*\n` +
    `\`/bot_on ${data.customerPhone}\`\n` +
    `⏱️ ${new Date().toLocaleString("ar-EG", { timeZone: "Africa/Cairo" })}`;

  const sent = await sendTelegramMessage(adminChatId, message);

  if (sent) {
    console.log(`🚨 Admin Notifier: تم إرسال تنبيه طلب الدعم البشري للرقم ${data.customerPhone}`);
  }
}

/**
 * ⚠️ تنبيه نقص المخزون للإدارة (Low Stock Alert)
 */
export interface LowStockNotificationData {
  productName: string;
  currentStock: number;
  minThreshold: number;
}

export async function notifyAdminLowStock(data: LowStockNotificationData): Promise<void> {
  const adminChatId = resolveAdminChatId(
    "⚠️ [Low Stock Alert - Console Only]:",
    JSON.stringify(data, null, 2)
  );
  if (!adminChatId) return;

  const message =
    `⚠️ *تنبيه نقص مخزون عاجل (Low Stock Alert)!*\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `📦 *المنتج:* ${data.productName}\n` +
    `📊 *الكمية المتبقية:* *${data.currentStock} قطع فقط!* (حد الأمان: ${data.minThreshold})\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `🚨 *يُرجى إعطاء أمر توريد جديد وسد العجز في المخزن فوراً.*\n` +
    `⏱️ ${new Date().toLocaleString("ar-EG", { timeZone: "Africa/Cairo" })}`;

  const sent = await sendTelegramMessage(adminChatId, message);
  if (sent) {
    console.log(`⚠️ Admin Notifier: تم إرسال تنبيه نقص المخزون للمنتج ${data.productName}`);
  }
}

export function escapeMarkdown(text: string): string {
  if (!text) return '';
  return text.replace(/([_*\[\]()~>#+\-=|{}.!\\])/g, '\\$1');
}
export function maskPhone(phone: string): string {
  if (!phone || phone.length < 7) return phone || '';
  return phone.slice(0, 3) + '****' + phone.slice(-4);
}
export function truncateText(text: string, maxLen = 100): string {
  if (!text) return '';
  return text.length > maxLen ? text.slice(0, maxLen) + '...' : text;
}
