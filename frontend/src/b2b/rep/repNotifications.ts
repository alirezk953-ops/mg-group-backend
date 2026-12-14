import type { RepToday } from "../services/repApi";

export type RepNotificationTone = "info" | "success" | "warn" | "danger";

export interface RepNotification {
  id: string;
  title: string;
  body: string;
  tone: RepNotificationTone;
  at: string;
}

const READ_KEY = "rep-notifications-read-v1";

export function getReadNotificationIds(): Set<string> {
  try {
    const parsed = JSON.parse(localStorage.getItem(READ_KEY) || "[]");
    return new Set(Array.isArray(parsed) ? (parsed as string[]) : []);
  } catch {
    return new Set();
  }
}

export function markNotificationsRead(ids: string[]): void {
  if (!ids.length) return;
  const merged = new Set([...getReadNotificationIds(), ...ids]);
  localStorage.setItem(READ_KEY, JSON.stringify([...merged].slice(-200)));
}

interface BuildArgs {
  today: RepToday | null;
  queueStats: { pending: number; failed: number; lastSyncedAt: string | null };
  gps: { isReal: boolean; error?: string; accuracy: number } | null;
  cash: { cashInHand: number; maxCashLimit: number } | null;
  now?: string;
}

/** تنبيهات مشتقة من حالة السيرفر والجهاز؛ لا تحتاج جدول DB جديد. */
export function buildRepNotifications({ today, queueStats, gps, cash, now }: BuildArgs): RepNotification[] {
  const at = now || new Date().toISOString();
  const day = today?.date || new Date().toISOString().slice(0, 10);
  const list: RepNotification[] = [];

  if (today?.route) {
    list.push({
      id: `route-${day}-${today.route.id}`,
      title: "تم نشر خط السير",
      body: `${today.route.title || "خط اليوم"} — ${today.route.total} معرض بترتيب الإدارة.`,
      tone: "info",
      at,
    });
  }

  if (!today?.attendance?.startAt) {
    list.push({
      id: `attendance-start-${day}`,
      title: "لم تبدأ يومك بعد",
      body: "افتح الصفحة الرئيسية واضغط «ابدأ يومك» قبل التسجيل الميداني.",
      tone: "warn",
      at,
    });
  }

  if ((today?.stats.pending ?? 0) > 0) {
    list.push({
      id: `pending-${day}`,
      title: `${today!.stats.pending} معرض بانتظار الزيارة`,
      body: "خط السير المنشور هو مصدر الحقيقة؛ ابدأ بالأعلى ثم انزل للأسفل.",
      tone: "warn",
      at,
    });
  }

  if (queueStats.failed > 0) {
    list.push({
      id: `queue-failed-${day}`,
      title: `${queueStats.failed} عملية فشلت في المزامنة`,
      body: "افتح سجل المزامنة وأعد المحاولة بعد التأكد من الاتصال.",
      tone: "danger",
      at,
    });
  } else if (queueStats.pending > 0) {
    list.push({
      id: `queue-pending-${day}`,
      title: `${queueStats.pending} عملية معلقة`,
      body: "ستُرسل تلقائياً عند عودة الاتصال. لا تُغلق الصفحة قبل ظهور علامة الاكتمال.",
      tone: "warn",
      at,
    });
  }

  if (cash && cash.maxCashLimit > 0 && cash.cashInHand >= cash.maxCashLimit * 0.8) {
    list.push({
      id: `cash-${day}`,
      title: "الكاش في الحوزة قرب السقف",
      body: `الموجود ${Math.round(cash.cashInHand)} ج.م من سقف ${Math.round(cash.maxCashLimit)} ج.م — وردّ جزء منه.`,
      tone: "warn",
      at,
    });
  }

  if (!gps?.isReal) {
    list.push({
      id: `gps-${day}`,
      title: "GPS غير مفعّل",
      body: gps?.error || "بدون GPS حقيقي لن تُوثّق الزيارات ولن تظهر في التتبع الحي.",
      tone: "danger",
      at,
    });
  }

  const nextVisit = today?.visits.find((v) => v.nextVisitAt && new Date(v.nextVisitAt).getTime() > Date.now());
  if (nextVisit?.nextVisitAt) {
    list.push({
      id: `follow-up-${day}-${nextVisit.clientId}`,
      title: "زيارة متابعة مجدولة",
      body: `${nextVisit.merchantName || "عميل"} — ${new Date(nextVisit.nextVisitAt).toLocaleDateString("ar-EG")}`,
      tone: "info",
      at,
    });
  }

  if (today?.attendance?.startAt && !today.attendance.endAt && (today.stats.visits ?? 0) > 0) {
    list.push({
      id: `day-end-${day}`,
      title: "ملخص نهاية اليوم جاهز",
      body: `سُجّلت ${today.stats.visits} زيارة و${today.stats.orders} أوردر. راجع الملخص ثم أنهِ يومك.`,
      tone: "success",
      at,
    });
  }

  return list.reverse();
}
