export interface ResolvedGeoLocation {
  city: string;
  zoneName: string;
  subZoneName: string;
}

// ─── كاش محلي لتجنب طلبات Nominatim المتكررة على نفس المنطقة ──────────────
// المفتاح: "lat4,lng4" (تقريب 4 خانات عشرية ~ 11 متر)
const geoCache = new Map<string, ResolvedGeoLocation>();

// ─── قائمة المحافظات/المناطق المدعومة والـ Regex للنص ──────────────────────
const TEXT_RULES: Array<{
  pattern: RegExp;
  city: string;
  zone: string;
  subZones: Array<{ pattern: RegExp; name: string }>;
}> = [
  {
    pattern: /أطفيح|اطفيح|atfih|الصف|elsaff|الحوامدية|الوراق/i,
    city: "الجيزة", zone: "أطفيح والصف",
    subZones: [
      { pattern: /الصف|elsaff/i, name: "الصف" },
      { pattern: /الحوامدية/i, name: "الحوامدية" },
      { pattern: /الوراق/i, name: "الوراق" },
    ],
  },
  {
    pattern: /سويس|suez|أربعين|اربعين|arbaeen|بور توفيق|عتاقة|23\s*يوليو|فيصل.*سويس/i,
    city: "السويس", zone: "السويس",
    subZones: [
      { pattern: /أربعين|اربعين|arbaeen/i, name: "الأربعين" },
      { pattern: /23\s*يوليو/i, name: "23 يوليو" },
      { pattern: /بور توفيق/i, name: "بور توفيق" },
      { pattern: /عتاقة/i, name: "عتاقة" },
    ],
  },
  {
    pattern: /إسكندرية|اسكندرية|alex|سموحة|ميامي|سيدي جابر|العجمي|المنتزه|سيدي بشر/i,
    city: "الإسكندرية", zone: "الإسكندرية",
    subZones: [
      { pattern: /سموحة/i, name: "سموحة" },
      { pattern: /ميامي/i, name: "ميامي" },
      { pattern: /سيدي جابر/i, name: "سيدي جابر" },
      { pattern: /المنتزه/i, name: "المنتزه" },
      { pattern: /سيدي بشر/i, name: "سيدي بشر" },
    ],
  },
  {
    pattern: /مدينة نصر|مكرم عبيد|عباس العقاد|الحي الثامن|الهايكستب/i,
    city: "القاهرة", zone: "مدينة نصر",
    subZones: [
      { pattern: /مكرم عبيد/i, name: "مكرم عبيد" },
      { pattern: /عباس العقاد/i, name: "عباس العقاد" },
      { pattern: /الهايكستب/i, name: "الهايكستب" },
    ],
  },
  {
    pattern: /مصر الجديدة|روكسي|الكوربة|هليوبوليس|النزهة|المطار/i,
    city: "القاهرة", zone: "مصر الجديدة",
    subZones: [
      { pattern: /روكسي/i, name: "روكسي" },
      { pattern: /الكوربة/i, name: "الكوربة" },
      { pattern: /النزهة/i, name: "النزهة" },
    ],
  },
  {
    pattern: /شبرا|روض الفرج|الزيتون/i,
    city: "القاهرة", zone: "شبرا",
    subZones: [
      { pattern: /روض الفرج/i, name: "روض الفرج" },
      { pattern: /الزيتون/i, name: "الزيتون" },
    ],
  },
  {
    pattern: /المعادي|دجلة|كورنيش المعادي/i,
    city: "القاهرة", zone: "المعادي",
    subZones: [
      { pattern: /دجلة/i, name: "دجلة" },
      { pattern: /كورنيش/i, name: "كورنيش المعادي" },
    ],
  },
  {
    pattern: /التجمع|القاهرة الجديدة|المقطم|حلوان|بدر/i,
    city: "القاهرة", zone: "القاهرة الجديدة",
    subZones: [
      { pattern: /التجمع/i, name: "التجمع الخامس" },
      { pattern: /المقطم/i, name: "المقطم" },
      { pattern: /حلوان/i, name: "حلوان" },
    ],
  },
  {
    pattern: /الهرم|مشعل|ضياء|أوسيم/i,
    city: "الجيزة", zone: "الهرم",
    subZones: [
      { pattern: /مشعل/i, name: "مشعل" },
      { pattern: /أوسيم/i, name: "أوسيم" },
    ],
  },
  {
    pattern: /فيصل|العشرين|الطوابق|حسن محمد|البدرشين/i,
    city: "الجيزة", zone: "فيصل",
    subZones: [
      { pattern: /العشرين/i, name: "شارع العشرين" },
      { pattern: /الطوابق/i, name: "الطوابق" },
      { pattern: /حسن محمد/i, name: "حسن محمد" },
      { pattern: /البدرشين/i, name: "البدرشين" },
    ],
  },
  {
    pattern: /6\s*أكتوبر|اكتوبر|الشيخ زايد|الواحة|حدائق الأهرام/i,
    city: "الجيزة", zone: "6 أكتوبر",
    subZones: [
      { pattern: /الشيخ زايد/i, name: "الشيخ زايد" },
      { pattern: /الواحة/i, name: "مدينة الواحة" },
      { pattern: /حدائق الأهرام/i, name: "حدائق الأهرام" },
    ],
  },
  {
    pattern: /الإسماعيلية|اسماعيلية|اسماعليه/i,
    city: "الإسماعيلية", zone: "الإسماعيلية",
    subZones: [],
  },
  {
    pattern: /بورسعيد|بور سعيد/i,
    city: "بورسعيد", zone: "بورسعيد",
    subZones: [
      { pattern: /الشرق/i, name: "حي الشرق" },
      { pattern: /الزهور/i, name: "حي الزهور" },
    ],
  },
  // ── المحافظات التي نصل إليها (تُضاف قبل القواعد العامة عشان ما تضيعش) ──
  {
    pattern: /الغردقة|hurghada|hrghada|سفاجا|safaga|القصير|البحر الأحمر|red sea|مرسى علم/i,
    city: "الغردقة", zone: "الغردقة",
    subZones: [
      { pattern: /سفاجا|safaga/i, name: "سفاجا" },
      { pattern: /القصير/i, name: "القصير" },
    ],
  },
  {
    pattern: /العريش|arish|شمال سيناء|north sinai|الشيخ زويد|رفح/i,
    city: "العريش", zone: "العريش", subZones: [],
  },
  {
    pattern: /طنطا|tanta|الغربية|gharbia|كفر الزيات/i,
    city: "طنطا", zone: "طنطا", subZones: [],
  },
  {
    pattern: /الفيوم|fayoum/i,
    city: "الفيوم", zone: "الفيوم", subZones: [],
  },
  {
    pattern: /بني سويف|بنى سويف|beni suef/i,
    city: "بني سويف", zone: "بني سويف", subZones: [],
  },
  {
    pattern: /الشرقية|sharqia|الزقازيق|زقازيق|بلبيس|منيا القمح/i,
    city: "الشرقية", zone: "الشرقية", subZones: [],
  },
  {
    pattern: /المنوفية|menoufia|شبين الكوم|شبين|منوف/i,
    city: "المنوفية", zone: "المنوفية", subZones: [],
  },
  // قواعد عامة في الآخر: أي كلمة محافظة تتحط في دائرة الخدمة
  {
    pattern: /القاهرة|cairo|القليوبية|قليوب|بنها|مدينة السلام/i,
    city: "القاهرة", zone: "القاهرة", subZones: [],
  },
  { pattern: /الجيزة|giza/i, city: "الجيزة", zone: "الجيزة", subZones: [] },
];

/** استخراج المحافظة والمنطقة من النص فقط */
function resolveFromText(combined: string): ResolvedGeoLocation | null {
  for (const rule of TEXT_RULES) {
    if (rule.pattern.test(combined)) {
      let sub = "";
      for (const sz of rule.subZones) {
        if (sz.pattern.test(combined)) { sub = sz.name; break; }
      }
      return { city: rule.city, zoneName: rule.zone, subZoneName: sub || "عام" };
    }
  }
  return null;
}

/** استخراج المحافظة من استجابة Nominatim */
function parseNominatimResponse(addr: Record<string, string>): ResolvedGeoLocation {
  // Nominatim يعيد: state, county, city, town, village, suburb, neighbourhood, road
  const state   = addr.state       || "";
  const county  = addr.county      || "";
  const suburb  = addr.suburb      || addr.quarter || "";
  const district = addr.city_district || addr.town || "";
  const neighbourhood = addr.neighbourhood || "";
  const road    = addr.road        || "";

  // تحديد المحافظة
  let city = "";
  if (/القاهرة|Cairo/i.test(state + county)) city = "القاهرة";
  else if (/الجيزة|Giza/i.test(state + county)) city = "الجيزة";
  else if (/الإسكندرية|Alexandria/i.test(state + county)) city = "الإسكندرية";
  else if (/السويس|Suez/i.test(state + county)) city = "السويس";
  else if (/الإسماعيلية|Ismailia/i.test(state + county)) city = "الإسماعيلية";
  else if (/بورسعيد|Port Said/i.test(state + county)) city = "بورسعيد";
  else city = state || county || "غير محدد";

  // المنطقة: suburb أو district
  const zoneRaw = suburb || district || county || "";
  const subZoneRaw = neighbourhood || road || "";

  // تحسين: مطابقة ما بجداول النصوص للتوحيد
  const textCheck = resolveFromText(city + " " + zoneRaw + " " + subZoneRaw);
  if (textCheck) return textCheck;

  return {
    city,
    zoneName: zoneRaw || city,
    subZoneName: subZoneRaw || "عام",
  };
}

/**
 * 🗺️ استدعاء Nominatim (OpenStreetMap) للعنونة العكسية
 * - كاش محلي بمفتاح تقريب 4 خانات (يوفر ~11م دقة عملياً)
 * - Timeout آمن 5 ثانية
 * - عند الفشل يُعاد resolveFromText ثم Fallback
 */
export async function reverseGeocode(
  lat: number,
  lng: number,
  rawText = ""
): Promise<ResolvedGeoLocation> {
  // 1. جرب النص أولاً إذا كان صريحاً كافياً
  const textResult = resolveFromText(rawText);
  if (textResult) return textResult;

  // 2. كاش محلي
  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = geoCache.get(cacheKey);
  if (cached) return cached;

  // 3. Nominatim — مع AbortController timeout
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&addressdetails=1&accept-language=ar`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "MG-B2B-Dashboard/1.0 (contact@mggroup.example)" },
    });
    clearTimeout(timeout);

    if (res.ok) {
      const data = await res.json();
      if (data?.address) {
        const result = parseNominatimResponse(data.address);
        geoCache.set(cacheKey, result);
        return result;
      }
    }
  } catch {
    // Timeout أو خطأ شبكة — نكمل بالـ Fallback
  }

  // 4. Fallback: نطاقات جغرافية تقريبية كحل أخير فقط
  const fallback = resolveFromCoords(lat, lng);
  geoCache.set(cacheKey, fallback);
  return fallback;
}

/** مراكز المحافظات التي نصل إليها — الإحداثيات أولاً في التصنيف */
const SERVED_COORDS: Array<{ name: string; lat: number; lng: number; maxKm: number; guard?: (lat: number, lng: number) => boolean }> = [
  { name: "القاهرة", lat: 30.0444, lng: 31.2357, maxKm: 65 },
  { name: "الجيزة", lat: 30.0131, lng: 31.2089, maxKm: 100 },
  { name: "الإسكندرية", lat: 31.2001, lng: 29.9187, maxKm: 80 },
  { name: "السويس", lat: 29.9668, lng: 32.5498, maxKm: 70 },
  { name: "الغردقة", lat: 27.2574, lng: 33.8116, maxKm: 220, guard: (lat, lng) => lat <= 28.6 && lng >= 32.9 },
  { name: "العريش", lat: 31.1321, lng: 33.8038, maxKm: 160, guard: (_lat, lng) => lng >= 33.15 },
  { name: "الإسماعيلية", lat: 30.5965, lng: 32.2715, maxKm: 70 },
  { name: "طنطا", lat: 30.7833, lng: 31.0027, maxKm: 55 },
  { name: "الفيوم", lat: 29.3084, lng: 30.8428, maxKm: 60, guard: (_lat, lng) => lng <= 31.15 },
  { name: "بني سويف", lat: 29.0661, lng: 31.0994, maxKm: 70, guard: (lat, lng) => lat <= 29.35 && lng >= 30.9 && lng <= 31.6 },
  { name: "الشرقية", lat: 30.5965, lng: 31.5216, maxKm: 75 },
  { name: "المنوفية", lat: 30.6167, lng: 31.0167, maxKm: 45 },
];

export function servedAreaFromCoords(lat?: number | null, lng?: number | null): ResolvedGeoLocation | null {
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < 21 || lat > 32 || lng < 24 || lng > 37) return null;
  let best: (typeof SERVED_COORDS)[number] | null = null;
  let bestKm = Infinity;
  for (const area of SERVED_COORDS) {
    if (area.guard && !area.guard(lat, lng)) continue;
    const dLat = ((lat - area.lat) * Math.PI) / 180;
    const dLng = ((lng - area.lng) * Math.PI) / 180;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos((lat * Math.PI) / 180) * Math.cos((area.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    const km = 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
    if (km <= area.maxKm && km < bestKm) { best = area; bestKm = km; }
  }
  return best ? { city: best.name, zoneName: best.name, subZoneName: "عام" } : null;
}

/** Fallback جغرافي بالنطاقات — يُستخدم فقط إذا فشل Nominatim والنص */
function resolveFromCoords(lat: number, lng: number): ResolvedGeoLocation {
  // السويس
  if (lat >= 29.80 && lat <= 30.25 && lng >= 32.20 && lng <= 32.75) {
    let sub = "حي السويس";
    if (lat >= 29.97 && lat <= 30.03 && lng >= 32.50 && lng <= 32.57) sub = "الأربعين";
    else if (lat >= 30.01 && lng <= 32.54) sub = "فيصل (السويس)";
    else if (lat <= 29.95) sub = "عتاقة";
    return { city: "السويس", zoneName: "السويس", subZoneName: sub };
  }
  // بورسعيد
  if (lat >= 31.05 && lat <= 31.35 && lng >= 32.15 && lng <= 32.45)
    return { city: "بورسعيد", zoneName: "بورسعيد", subZoneName: "حي الشرق" };
  // الإسماعيلية
  if (lat >= 30.40 && lat <= 30.85 && lng >= 32.10 && lng <= 32.55)
    return { city: "الإسماعيلية", zoneName: "الإسماعيلية", subZoneName: "الإسماعيلية" };
  // الإسكندرية
  if (lat >= 31.00 && lat <= 31.38 && lng >= 29.65 && lng <= 30.25)
    return { city: "الإسكندرية", zoneName: "الإسكندرية", subZoneName: "وسط البلد" };
  // الجيزة (غرب النيل: lng <= 31.225)
  if (lat >= 29.20 && lat <= 30.25 && lng >= 30.70 && lng <= 31.225) {
    if (lat <= 29.65) return { city: "الجيزة", zoneName: "أطفيح والصف", subZoneName: "أطفيح" };
    if (lat >= 29.90 && lat <= 30.10 && lng >= 30.80 && lng <= 31.05)
      return { city: "الجيزة", zoneName: "6 أكتوبر", subZoneName: "الحصري" };
    return { city: "الجيزة", zoneName: "فيصل", subZoneName: "شارع العشرين" };
  }
  // القاهرة (شرق النيل: lng > 31.225)
  if (lat >= 29.80 && lat <= 30.30 && lng > 31.225 && lng <= 31.85)
    return { city: "القاهرة", zoneName: "القاهرة", subZoneName: "عام" };

  const served = servedAreaFromCoords(lat, lng);
  if (served) return served;
  return { city: "غير محدد", zoneName: "غير محدد", subZoneName: "عام" };
}

/**
 * النسخة المتزامنة (Sync) — للاستخدام في سياقات لا تدعم async كـ useMemo
 * تعمل على النص + النطاقات التقريبية فقط، بدون Nominatim
 */
export function resolveLocationInfo(
  lat?: number | null,
  lng?: number | null,
  rawText: string = ""
): ResolvedGeoLocation {
  // 1. الإحداثيات مصدر الحقيقة، ثم النص (للتفرع داخل المحافظة)
  const byCoords = servedAreaFromCoords(lat, lng);
  if (rawText.trim()) {
    const textResult = resolveFromText(rawText);
    if (textResult) {
      if (byCoords && byCoords.city !== textResult.city) {
        return { ...byCoords, subZoneName: textResult.subZoneName || "عام" };
      }
      return textResult;
    }
  }
  if (byCoords) return byCoords;

  // 2. كاش (ربما سبق وجلبه reverseGeocode)
  if (typeof lat === "number" && typeof lng === "number") {
    const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    const cached = geoCache.get(cacheKey);
    if (cached) return cached;
  }

  // 3. النطاقات التقريبية كـ Fallback لا أكثر
  if (typeof lat === "number" && typeof lng === "number" && lat > 0 && lng > 0) {
    return resolveFromCoords(lat, lng);
  }

  return { city: "غير محدد", zoneName: "غير محدد", subZoneName: "عام" };
}
