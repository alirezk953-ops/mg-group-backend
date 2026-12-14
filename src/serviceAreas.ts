import prisma from "./prisma";

/**
 * المحافظات/المناطق التي نصل إليها فعلياً.
 * مصدر الحقيقة هنا: الإحداثيات (lat/lng) أولاً، ثم نص اللوكيشن كاحتياطي.
 * أي لوكيشن واتساب جديد يُصنَّف تلقائياً على واحدة من هذه القائمة.
 */
export interface ServiceArea {
  name: string;
  lat: number;
  lng: number;
  maxKm: number;
  pattern: RegExp;
  /** قيد إضافي يمنع التخمين خارج نطاق المحافظة (مثل البحر الأحمر). */
  guard?: (lat: number, lng: number) => boolean;
}

export const SERVICE_AREAS: readonly ServiceArea[] = [
  {
    name: "القاهرة",
    lat: 30.0444,
    lng: 31.2357,
    maxKm: 65,
    pattern: /القاهرة|cairo|القليوبية|قليوب|بنها|مدينة نصر|المعادي|التجمع|القاهرة الجديدة|شبرا|حلوان|المقطم|مصر الجديدة|مدينة السلام|السلام|عين شمس|المرج|المطرية|حدائق القبة|العبور|مدينتي|الرحاب/i,
  },
  {
    name: "الجيزة",
    lat: 30.0131,
    lng: 31.2089,
    maxKm: 100,
    pattern: /الجيزة|giza|فيصل|الهرم|6\s*أكتوبر|اكتوبر|الشيخ زايد|أطفيح|اطفيح|الصف|الحوامدية|البدرشين|أوسيم|مشعل|العشرين|الطوابق|حسن محمد/i,
  },
  {
    name: "الإسكندرية",
    lat: 31.2001,
    lng: 29.9187,
    maxKm: 80,
    pattern: /إسكندرية|اسكندرية|alex|سموحة|ميامي|سيدي جابر|العجمي|المنتزه|سيدي بشر|العامريه|العامرية/i,
  },
  {
    name: "السويس",
    lat: 29.9668,
    lng: 32.5498,
    maxKm: 70,
    pattern: /السويس|suez|الأربعين|اربعين|arbaeen|بور توفيق|عتاقة|23\s*يوليو/i,
  },
  {
    name: "الغردقة",
    lat: 27.2574,
    lng: 33.8116,
    maxKm: 220,
    pattern: /الغردقة|hrghada|hurghada|سفاجا|safaga|القصير|البحر الأحمر|red sea|مرسى علم|marsa/i,
    guard: (lat, lng) => lat <= 28.6 && lng >= 32.9,
  },
  {
    name: "العريش",
    lat: 31.1321,
    lng: 33.8038,
    maxKm: 160,
    pattern: /العريش|arish|شمال سيناء|north sinai|الشيخ زويد|رفح/i,
    guard: (lat, lng) => lng >= 33.15,
  },
  {
    name: "الإسماعيلية",
    lat: 30.5965,
    lng: 32.2715,
    maxKm: 70,
    pattern: /إسماعيلية|اسماعيلية|اسماعليه|ismailia/i,
  },
  {
    name: "طنطا",
    lat: 30.7833,
    lng: 31.0027,
    maxKm: 55,
    pattern: /طنطا|tanta|الغربية|gharbia|كفر الزيات/i,
  },
  {
    name: "الفيوم",
    lat: 29.3084,
    lng: 30.8428,
    maxKm: 60,
    pattern: /الفيوم|fayoum|فيوم/i,
    guard: (lat, lng) => lng <= 31.15,
  },
  {
    name: "بني سويف",
    lat: 29.0661,
    lng: 31.0994,
    maxKm: 70,
    pattern: /بني سويف|بنى سويف|beni suef/i,
    guard: (lat, lng) => lat <= 29.35 && lng >= 30.9 && lng <= 31.6,
  },
  {
    name: "الشرقية",
    lat: 30.5965,
    lng: 31.5216,
    maxKm: 75,
    pattern: /الشرقية|sharqia|الزقازيق|زقازيق|بلبيس|منيا القمح|ال سنباطين/i,
  },
  {
    name: "المنوفية",
    lat: 30.6167,
    lng: 31.0167,
    maxKm: 45,
    pattern: /المنوفية|menoufia|شبين الكوم|شبين|منوف/i,
  },
];

const AREA_NAMES = new Set(SERVICE_AREAS.map((a) => a.name));

export function normalizeAreaName(value: string): string {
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

function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** تصنيف المحافظة من الإحداثيات فقط — لا يعتمد على اسم المرسل. */
export function resolveServedAreaFromCoords(
  lat?: number | null,
  lng?: number | null
): ServiceArea | null {
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  if (lat < 21 || lat > 32 || lng < 24 || lng > 37) return null;

  let best: ServiceArea | null = null;
  let bestKm = Infinity;
  for (const area of SERVICE_AREAS) {
    if (area.guard && !area.guard(lat, lng)) continue;
    const km = distanceKm(lat, lng, area.lat, area.lng);
    if (km <= area.maxKm && km < bestKm) {
      best = area;
      bestKm = km;
    }
  }
  return best;
}

/** تصنيف المحافظة من نص اللوكيشن (اسم المعرض/العنوان/تعليق المرسل). */
export function resolveServedAreaFromText(rawText: string): ServiceArea | null {
  const combined = String(rawText || "");
  if (!combined.trim()) return null;
  for (const area of SERVICE_AREAS) {
    if (area.pattern.test(combined)) return area;
  }
  return null;
}

/** أي اسم محافظة (حتى من Nominatim) يُوحَّد إلى واحدة من قائمتنا. */
export function normalizeToServedArea(value: string): string | null {
  const text = String(value || "");
  if (AREA_NAMES.has(text)) return text;
  const byName = SERVICE_AREAS.find((a) => normalizeAreaName(a.name) === normalizeAreaName(text));
  if (byName) return byName.name;
  const byPattern = resolveServedAreaFromText(text);
  return byPattern ? byPattern.name : null;
}

export function isServedArea(value: string): boolean {
  return normalizeToServedArea(value) !== null;
}

/**
 * إنشاء/توحيد مناطق الخدمة في قاعدة البيانات عند تشغيل السيرفر.
 * لا تحذف أي منطقة، لكن تُوحّد الهجاء (مثال: الأسكندرية → الإسكندرية).
 */
export async function ensureServiceAreaZones(): Promise<{ created: number; renamed: number; total: number }> {
  let created = 0;
  let renamed = 0;
  const zones = await prisma.zone.findMany({
    select: { id: true, name: true, city: true, subZones: { select: { id: true } } },
  });

  for (const area of SERVICE_AREAS) {
    const canonical = zones.find((z) => z.name === area.name && z.city === area.name);
    if (canonical) continue;

    const similar = zones.find(
      (z) => normalizeAreaName(z.name) === normalizeAreaName(area.name) && normalizeAreaName(z.city) === normalizeAreaName(area.name)
    );
    if (similar) {
      await prisma.zone.update({
        where: { id: similar.id },
        data: { name: area.name, city: area.name },
      });
      similar.name = area.name;
      similar.city = area.name;
      renamed++;
      continue;
    }
    const row = await prisma.zone.create({ data: { name: area.name, city: area.name } });
    zones.push({ ...row, subZones: [] });
    created++;
  }

  // تصحيح معارض واتساب التي دخلت بمحافظة قديمة/غير مدرجة (القليوبية، البحر الأحمر...)
  const leads = await prisma.merchant.findMany({
    where: {
      latitude: { not: null },
      longitude: { not: null },
      OR: [{ source: "WHATSAPP" }, { status: "WHATSAPP_LEAD" }],
    },
    select: { id: true, city: true, latitude: true, longitude: true, businessName: true },
  });
  for (const lead of leads) {
    const area = resolveServedAreaFromCoords(lead.latitude, lead.longitude);
    if (!area) continue;
    const zone =
      zones.find((z) => z.name === area.name && z.city === area.name) ||
      (await prisma.zone.findFirst({ where: { name: area.name, city: area.name } }));
    if (!zone) continue;
    if (lead.city === area.name) continue;
    await prisma.merchant.update({
      where: { id: lead.id },
      data: { city: area.name, zoneId: zone.id },
    });
  }

  return { created, renamed, total: zones.length };
}
