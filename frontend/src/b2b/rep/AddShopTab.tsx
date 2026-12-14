import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import type { Merchant, Zone, CustomFieldDefinition } from "../types";
import {
  Building2,
  Navigation,
  Check,
  Sparkles,
  Save,
  RotateCcw,
  AlertTriangle,
  MapPin,
} from "lucide-react";

// ─── أنواع حالة GPS ───────────────────────────────────────────────────────────
type GpsStatus = "idle" | "capturing" | "success" | "denied" | "unavailable" | "timeout" | "manual";

interface AddShopTabProps {
  zones: Zone[];
  customFields: CustomFieldDefinition[];
  onAddMerchant: (merchant: Merchant) => void | Promise<void>;
  onCancel: () => void;
}

export const AddShopTab: React.FC<AddShopTabProps> = ({
  zones,
  customFields,
  onAddMerchant,
  onCancel,
}) => {
  const [businessName, setBusinessName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [zoneName, setZoneName] = useState(() => zones[0]?.name || "");
  const [subZoneName, setSubZoneName] = useState(() => zones[0]?.subZones[0]?.name || "");

  useEffect(() => {
    if (zones.length === 0) return;
    const found = zones.find((z) => z.name === zoneName);
    if (!found) {
      setZoneName(zones[0].name);
      setSubZoneName(zones[0].subZones[0]?.name || "");
    } else if (found.subZones.length > 0 && !found.subZones.some((s) => s.name === subZoneName)) {
      setSubZoneName(found.subZones[0].name);
    }
  }, [zones, zoneName, subZoneName]);

  // GPS State – حالة حقيقية بدون تزييف
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [gpsStatus, setGpsStatus] = useState<GpsStatus>("idle");
  const [gpsErrorMsg, setGpsErrorMsg] = useState<string>("");

  // وضع الإدخال اليدوي للإحداثيات
  const [manualLat, setManualLat] = useState("");
  const [manualLng, setManualLng] = useState("");
  const [showManualInput, setShowManualInput] = useState(false);

  // Custom fields values
  const [customValues, setCustomValues] = useState<Record<string, any>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const repFields = customFields.filter((f) => f.showToRep);
  const currentZoneObj = zones.find((z) => z.name === zoneName) || zones[0];

  // ─── استخراج نص رسالة الخطأ من GeolocationPositionError ──────────────────
  function resolveGpsErrorMessage(err: GeolocationPositionError): { status: GpsStatus; msg: string } {
    switch (err.code) {
      case 1: // PERMISSION_DENIED
        return {
          status: "denied",
          msg: "رفض المتصفح إذن الوصول للموقع. يرجى السماح للتطبيق من إعدادات المتصفح ثم المحاولة مرة أخرى.",
        };
      case 2: // POSITION_UNAVAILABLE
        return {
          status: "unavailable",
          msg: "تعذّر الحصول على الموقع. تأكد من تفعيل الـ GPS في الجهاز وأنك في مكان مكشوف.",
        };
      case 3: // TIMEOUT
        return {
          status: "timeout",
          msg: "انتهت مدة الانتظار. إشارة القمر الصناعي ضعيفة — جرب في مكان مكشوف أو استخدم التحديد اليدوي.",
        };
      default:
        return { status: "unavailable", msg: "خطأ غير معروف في تحديد الموقع." };
    }
  }

  const handleCaptureGps = () => {
    setGpsStatus("capturing");
    setGpsErrorMsg("");

    if (!navigator.geolocation) {
      // المتصفح لا يدعم Geolocation API (قديم جداً أو http بدون HTTPS)
      setGpsStatus("unavailable");
      setGpsErrorMsg(
        "متصفحك لا يدعم تحديد الموقع الجغرافي. إذا كنت تستخدم http:// بدلاً من https:// فهذا هو السبب."
      );
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(pos.coords.latitude);
        setLongitude(pos.coords.longitude);
        setGpsAccuracy(Math.round(pos.coords.accuracy));
        setGpsStatus("success");
        toast.success("تم التقاط إحداثيات موقع المحل بدقة عالية 📍");
      },
      (err) => {
        const { status, msg } = resolveGpsErrorMessage(err);
        setGpsStatus(status);
        setGpsErrorMsg(msg);
        toast.error("تعذّر تحديد الموقع — " + msg, { duration: 6000 });
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleManualSubmit = () => {
    const lat = parseFloat(manualLat.trim());
    const lng = parseFloat(manualLng.trim());
    if (
      isNaN(lat) || isNaN(lng) ||
      lat < 22 || lat > 32 ||   // نطاق مصر الجغرافي
      lng < 25 || lng > 37
    ) {
      toast.error("إحداثيات غير صحيحة — أدخل قيماً داخل نطاق جمهورية مصر العربية");
      return;
    }
    setLatitude(lat);
    setLongitude(lng);
    setGpsAccuracy(null);
    setGpsStatus("manual");
    setShowManualInput(false);
    toast.success("تم تعيين الموقع يدوياً 📌");
  };

  const handleReset = () => {
    setLatitude(null);
    setLongitude(null);
    setGpsAccuracy(null);
    setGpsStatus("idle");
    setGpsErrorMsg("");
    setManualLat("");
    setManualLng("");
    setShowManualInput(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessName.trim() || !phone.trim()) {
      toast.error("يرجى ملء اسم المعرض ورقم الهاتف");
      return;
    }
    if (latitude === null || longitude === null) {
      toast.error("يرجى تحديد موقع المحل بالـ GPS أو التحديد اليدوي قبل الحفظ");
      return;
    }

    const missingFields = repFields.filter(
      (field) => field.required && !String(customValues[field.key] ?? "").trim()
    );
    if (missingFields.length > 0) {
      toast.error(`يرجى ملء الحقول المطلوبة: ${missingFields.map((f) => f.label).join("، ")}`);
      return;
    }

    const newMerchant: Merchant = {
      id: "m-" + Date.now(),
      businessName: businessName.trim(),
      ownerName: ownerName.trim() || "صاحب المحل",
      phone: phone.trim(),
      whatsappPhone: phone.trim(),
      city: currentZoneObj?.city || "الجيزة",
      zoneName,
      subZoneName,
      address: address.trim() || `بجوار شارع ${subZoneName}، ${zoneName}`,
      latitude,
      longitude,
      status: "LEAD_PENDING_REVIEW",
      isWhatsAppLead: false,
      totalOrdersCount: 0,
      totalSpent: 0,
      customFieldValues: customValues,
      visits: [],
      createdAt: new Date().toISOString(),
    };

    setIsSubmitting(true);
    try {
      await onAddMerchant(newMerchant);
      toast.success(`تم إرسال "${newMerchant.businessName}" للمراجعة ✅`);
    } catch {
      // رسالة الخطأ تظهر من الصفحة الأعلى (السيرفر أو التخزين المحلي).
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="p-4 pb-28 max-w-lg mx-auto space-y-4" dir="rtl">
      {/* Header */}
      <div className="bg-white rounded-3xl border border-slate-200/90 p-5 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="p-3 bg-blue-50 text-blue-600 rounded-2xl">
            <Building2 className="w-6 h-6" />
          </div>
          <div>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-blue-100 text-blue-800">
              تسجيل ميداني فوري
            </span>
            <h2 className="text-base font-extrabold text-slate-900 mt-0.5">
              إضافة محل / معرض جديد من الشارع
            </h2>
            <p className="text-xs text-slate-500">
              سجل بيانات المعرض الجديد والتقط موقع الـ GPS بلمسة واحدة
            </p>
          </div>
        </div>
      </div>

      {/* Form */}
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* GPS Capture Section — حالة حقيقية بدون تزييف */}
        <div className="bg-white rounded-3xl border border-slate-200/90 p-5 shadow-xs text-center space-y-3">
          <label className="text-xs font-bold text-slate-800 block">
            موقع المحل الجغرافي (GPS)
          </label>

          {/* ① جاري الالتقاط — Radar Pulse */}
          {gpsStatus === "capturing" && (
            <div className="py-6 flex flex-col items-center justify-center space-y-3">
              <div className="relative flex items-center justify-center w-24 h-24">
                <span className="animate-ping absolute inline-flex h-20 w-20 rounded-full bg-blue-400 opacity-75"></span>
                <span className="animate-ping absolute inline-flex h-12 w-12 rounded-full bg-indigo-500 opacity-60"></span>
                <div className="relative z-10 w-12 h-12 rounded-full bg-blue-600 text-white flex items-center justify-center shadow-lg shadow-blue-500/40">
                  <Navigation className="w-6 h-6 animate-spin text-white" />
                </div>
              </div>
              <span className="text-xs font-bold text-blue-700 animate-pulse">
                جاري الاتصال بالقمر الصناعي...
              </span>
            </div>
          )}

          {/* ② تم الالتقاط بنجاح (GPS أو يدوي) */}
          {(gpsStatus === "success" || gpsStatus === "manual") && latitude !== null && longitude !== null && (
            <div className="p-3.5 rounded-2xl bg-emerald-50/80 border border-emerald-300 flex items-center justify-between">
              <div className="flex items-center gap-2 text-right">
                <div className={`p-2 rounded-xl text-white ${gpsStatus === "manual" ? "bg-amber-500" : "bg-emerald-500"}`}>
                  {gpsStatus === "manual" ? <MapPin className="w-4 h-4" /> : <Check className="w-4 h-4 stroke-[3]" />}
                </div>
                <div>
                  <span className={`text-xs font-bold block ${gpsStatus === "manual" ? "text-amber-900" : "text-emerald-900"}`}>
                    {gpsStatus === "manual" ? "موقع مُدخَل يدوياً 📌" : "تم التقاط الموقع بدقة 📍"}
                  </span>
                  <span className="text-[11px] font-mono text-slate-600">
                    {latitude.toFixed(5)}, {longitude.toFixed(5)}
                    {gpsAccuracy !== null && ` (±${gpsAccuracy}م)`}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={handleReset}
                className="p-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg flex items-center gap-1"
                title="إعادة التحديد"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>تغيير</span>
              </button>
            </div>
          )}

          {/* ③ خطأ GPS — رسالة واضحة + خيار يدوي */}
          {(gpsStatus === "denied" || gpsStatus === "unavailable" || gpsStatus === "timeout") && (
            <div className="space-y-3">
              <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-300 flex items-start gap-2 text-right">
                <AlertTriangle className="w-4 h-4 text-rose-600 mt-0.5 shrink-0" />
                <div>
                  <span className="text-xs font-bold text-rose-900 block mb-0.5">تعذّر تحديد الموقع</span>
                  <span className="text-[11px] text-rose-700 leading-relaxed">{gpsErrorMsg}</span>
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleCaptureGps}
                  className="flex-1 py-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-300 text-blue-700 font-bold text-xs flex items-center justify-center gap-1.5"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  <span>إعادة المحاولة</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowManualInput((v) => !v)}
                  className="flex-1 py-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 font-bold text-xs flex items-center justify-center gap-1.5"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>إدخال يدوي</span>
                </button>
              </div>
            </div>
          )}

          {/* ④ حالة idle — زر الالتقاط الأول */}
          {gpsStatus === "idle" && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={handleCaptureGps}
                className="w-full py-3 px-4 rounded-2xl bg-blue-50 hover:bg-blue-100 border-2 border-dashed border-blue-300 text-blue-700 font-bold text-xs flex items-center justify-center gap-2 transition-all active:scale-98"
              >
                <Navigation className="w-4 h-4 text-blue-600" />
                <span>التقاط موقع المحل الحالي (GPS)</span>
              </button>
              <button
                type="button"
                onClick={() => setShowManualInput((v) => !v)}
                className="w-full py-2 text-[11px] text-slate-500 hover:text-amber-700 font-medium underline-offset-2 hover:underline"
              >
                أو أدخل الإحداثيات يدوياً
              </button>
            </div>
          )}

          {/* ⑤ حقل الإدخال اليدوي (يظهر عند الحاجة) */}
          {showManualInput && gpsStatus !== "success" && gpsStatus !== "manual" && (
            <div className="mt-3 p-3.5 rounded-2xl bg-amber-50 border border-amber-200 space-y-2 text-right">
              <p className="text-[11px] text-amber-800 font-bold">
                أدخل إحداثيات GPS يدوياً (من خرائط Google):
              </p>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-slate-600 block mb-0.5">خط العرض (Lat)</label>
                  <input
                    type="number"
                    step="any"
                    value={manualLat}
                    onChange={(e) => setManualLat(e.target.value)}
                    placeholder="مثال: 30.0175"
                    className="w-full text-xs p-2.5 rounded-xl border border-amber-300 bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-600 block mb-0.5">خط الطول (Lng)</label>
                  <input
                    type="number"
                    step="any"
                    value={manualLng}
                    onChange={(e) => setManualLng(e.target.value)}
                    placeholder="مثال: 31.1870"
                    className="w-full text-xs p-2.5 rounded-xl border border-amber-300 bg-white font-mono"
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={handleManualSubmit}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs"
              >
                تأكيد الموقع اليدوي
              </button>
            </div>
          )}
        </div>

        {/* تحذير إذا حاول الحفظ بدون موقع */}
        {!latitude && gpsStatus === "idle" && (
          <p className="text-[11px] text-amber-700 text-center px-2">
            ⚠️ لن تتمكن من الحفظ بدون تحديد موقع المحل أولاً
          </p>
        )}

        {/* Basic Shop Info */}
        <div className="bg-white rounded-3xl border border-slate-200/90 p-5 shadow-xs space-y-3.5">
          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1">
              اسم المعرض / المحل <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="مثال: سنتر الأمانة للأجهزة"
              className="w-full text-xs p-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 focus:outline-hidden"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                اسم المسؤول / المالك
              </label>
              <input
                type="text"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                placeholder="مثال: أ/ محمد سمير"
                className="w-full text-xs p-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 focus:outline-hidden"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                رقم الهاتف / الواتساب <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="01012345678"
                className="w-full text-xs p-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 focus:outline-hidden font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                المنطقة الرئيسية
              </label>
              <select
                value={zoneName}
                onChange={(e) => {
                  const z = e.target.value;
                  setZoneName(z);
                  const found = zones.find((item) => item.name === z);
                  if (found && found.subZones.length > 0) {
                    setSubZoneName(found.subZones[0].name);
                  }
                }}
                className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white"
              >
                {zones.map((z) => (
                  <option key={z.id} value={z.name}>
                    {z.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">
                الشارع الفرعي
              </label>
              <select
                value={subZoneName}
                onChange={(e) => setSubZoneName(e.target.value)}
                className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-white"
              >
                {currentZoneObj?.subZones.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-700 block mb-1">
              العنوان أو أقرب علامة مميزة
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="مثال: الشارع الرئيسي بجوار علامة مميزة"
              className="w-full text-xs p-3 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 focus:outline-hidden"
            />
          </div>
        </div>

        {/* Dynamic Custom Fields configured for Rep */}
        {repFields.length > 0 && (
          <div className="bg-white rounded-3xl border border-slate-200/90 p-5 shadow-xs space-y-3">
            <h3 className="text-xs font-bold text-slate-800 flex items-center gap-1.5 border-b border-slate-100 pb-2">
              <Sparkles className="w-3.5 h-3.5 text-blue-600" />
              بيانات إضافية مطلوبة للمندوب
            </h3>

            {repFields.map((field) => {
              const currentVal = customValues[field.key] ?? "";

              return (
                <div key={field.id}>
                  <label className="text-xs font-bold text-slate-700 block mb-1">
                    {field.label} {field.required && <span className="text-rose-500">*</span>}
                  </label>

                  {field.type === "select" ? (
                    <select
                      value={currentVal}
                      onChange={(e) =>
                        setCustomValues({ ...customValues, [field.key]: e.target.value })
                      }
                      className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white"
                    >
                      <option value="">-- اختر --</option>
                      {field.options?.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type={field.type === "number" ? "number" : "text"}
                      value={currentVal}
                      onChange={(e) =>
                        setCustomValues({ ...customValues, [field.key]: e.target.value })
                      }
                      placeholder={field.placeholder || "اكتب هنا..."}
                      className="w-full text-xs p-2.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 py-3.5 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-bold text-xs"
          >
            إلغاء
          </button>

          <button
            type="submit"
            disabled={isSubmitting}
            className="flex-2 py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-xs shadow-md shadow-blue-500/25 flex items-center justify-center gap-2 active:scale-98 transition-transform"
          >
            <Save className="w-4 h-4" />
            <span>{isSubmitting ? "جارٍ الإرسال..." : "إرسال المعرض للمراجعة"}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
