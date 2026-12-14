import React, { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Settings,
  Lock,
  User,
  Phone,
  X,
  Eye,
  EyeOff,
  Save,
  Navigation,
  RefreshCw,
  Camera,
  Wifi,
  WifiOff,
  Sliders,
  LogOut,
  MapPin,
  AlertTriangle,
  CheckCircle2,
  Vibrate,
  Type,
  Map,
} from "lucide-react";
import type { RepBottomTab } from "./FloatingBottomNav";

export interface RepAppPreferences {
  gpsEnabled: boolean;
  highAccuracyGps: boolean;
  defaultRouteView: "cards" | "map";
  largeText: boolean;
  hapticFeedback: boolean;
}

export const DEFAULT_REP_PREFS: RepAppPreferences = {
  gpsEnabled: true,
  highAccuracyGps: true,
  defaultRouteView: "cards",
  largeText: false,
  hapticFeedback: true,
};

interface RepGpsSnapshot {
  lat: number;
  lng: number;
  accuracy: number;
  isReal: boolean;
  error?: string;
}

interface RepSettingsModalProps {
  open: boolean;
  onClose: () => void;
  currentUser?: { name?: string; username?: string; role?: string };
  repIdentity?: {
    assignedZones?: string | null;
    assignedGovernorates?: string | null;
    phone?: string | null;
    allowedGpsRadiusMeters?: number;
    maxCustodyLimit?: number;
  } | null;
  onSaved?: (name: string) => void;
  gps?: RepGpsSnapshot | null;
  lastGpsAt?: string | null;
  lastPingAt?: string | null;
  gpsRefreshing?: boolean;
  onRetryGps?: () => void;
  prefs: RepAppPreferences;
  onChangePrefs: (patch: Partial<RepAppPreferences>) => void;
  serverMode?: boolean;
  pendingSyncCount?: number;
  onRefreshAll?: () => Promise<void> | void;
  onOpenSync?: () => void;
  onNavigateTab?: (tab: RepBottomTab) => void;
  onLogout?: () => void;
}

type ModalTab = "controls" | "account";

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return "لا يوجد";
  try {
    return new Date(iso).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return "—";
  }
}

export const RepSettingsModal: React.FC<RepSettingsModalProps> = ({
  open,
  onClose,
  currentUser,
  repIdentity,
  onSaved,
  gps,
  lastGpsAt,
  lastPingAt,
  gpsRefreshing = false,
  onRetryGps,
  prefs,
  onChangePrefs,
  serverMode = false,
  pendingSyncCount = 0,
  onRefreshAll,
  onOpenSync,
  onNavigateTab,
  onLogout,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>("controls");
  const [geoPermission, setGeoPermission] = useState<string>("unknown");
  const [cameraStatus, setCameraStatus] = useState<"idle" | "checking" | "granted" | "denied">("idle");
  const [refreshingData, setRefreshingData] = useState(false);

  // Account form
  const [currentPin, setCurrentPin] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (currentUser?.name) setName(currentUser.name);
  }, [currentUser?.name]);

  useEffect(() => {
    setPhone(repIdentity?.phone ?? "");
  }, [repIdentity?.phone]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const permApi = (navigator as Navigator & { permissions?: Permissions }).permissions;
    if (permApi?.query) {
      permApi
        .query({ name: "geolocation" as PermissionName })
        .then((status) => {
          if (!active) return;
          setGeoPermission(status.state);
          status.onchange = () => {
            if (active) setGeoPermission(status.state);
          };
        })
        .catch(() => {
          if (active) setGeoPermission("unknown");
        });
    }
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  const isSecure = typeof window !== "undefined" ? window.isSecureContext : true;

  const handleTestCamera = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraStatus("denied");
      toast.error(isSecure ? "المتصفح لا يدعم تشغيل الكاميرا" : "الكاميرا تحتاج فتح الموقع على HTTPS");
      return;
    }
    setCameraStatus("checking");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      stream.getTracks().forEach((t) => t.stop());
      setCameraStatus("granted");
      toast.success("الكاميرا جاهزة وتعمل بنجاح ✅");
    } catch {
      setCameraStatus("denied");
      toast.error("لم يتم منح إذن الكاميرا — فعّلها من إعدادات المتصفح");
    }
  };

  const handleRefreshAll = async () => {
    if (!onRefreshAll || refreshingData) return;
    setRefreshingData(true);
    try {
      await onRefreshAll();
    } finally {
      setRefreshingData(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPin.trim()) {
      toast.error("أدخل رمز الدخول الحالي للتحقق");
      return;
    }
    if (newPin && newPin !== confirmPin) {
      toast.error("تأكيد رمز الدخول الجديد غير متطابق");
      return;
    }
    if (newPin && (newPin.length < 4 || newPin.length > 128)) {
      toast.error("رمز الدخول الجديد يجب أن يكون 4 أحرف على الأقل");
      return;
    }

    const cleanPhone = phone.trim();
    const originalPhone = (repIdentity?.phone ?? "").trim();

    setSubmitting(true);
    try {
      const token = localStorage.getItem("erp_token");
      const res = await fetch("/api/field/profile", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          currentPin: currentPin.trim(),
          name: name.trim() || undefined,
          // لا نلمس الهاتف إلا إذا غيّره المستخدم، حتى لا يُمسح مع أي تعديل للـ PIN.
          ...(cleanPhone !== originalPhone ? { phone: cleanPhone || null } : {}),
          newPin: newPin.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "فشل تحديث الملف الشخصي");
      toast.success("تم تحديث الملف الشخصي بنجاح ✅");
      if (json?.user?.name && onSaved) onSaved(json.user.name);
      setCurrentPin("");
      setNewPin("");
      setConfirmPin("");
      onClose();
    } catch (err: any) {
      toast.error(err?.message || "فشل تحديث الملف الشخصي");
    } finally {
      setSubmitting(false);
    }
  };

  const gpsHealthy = Boolean(gps?.isReal && gps.accuracy <= 150);

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex items-end justify-center p-3">
      <div
        className="w-full max-w-md bg-white rounded-3xl p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
        dir="rtl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
          <div className="flex items-center gap-2">
            <Settings className="w-5 h-5 text-blue-600" />
            <h3 className="text-sm font-extrabold text-slate-900">إعدادات والتحكم في الصفحة</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sub-tabs */}
        <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-2xl">
          <button
            type="button"
            onClick={() => setActiveTab("controls")}
            className={`py-2 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition ${
              activeTab === "controls" ? "bg-white text-blue-600 shadow-xs" : "text-slate-600"
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>تحكم الصفحة والـ GPS</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("account")}
            className={`py-2 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition ${
              activeTab === "account" ? "bg-white text-blue-600 shadow-xs" : "text-slate-600"
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>الحساب والرمز السري</span>
          </button>
        </div>

        {activeTab === "controls" ? (
          <div className="space-y-3.5 text-xs">
            {/* 1. بطاقة الـ GPS والتحكم الكامل */}
            <div
              className={`rounded-2xl border p-3.5 space-y-3 ${
                !prefs.gpsEnabled
                  ? "bg-slate-50 border-slate-200"
                  : gpsHealthy
                    ? "bg-emerald-50/70 border-emerald-200"
                    : "bg-amber-50/80 border-amber-200"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div
                    className={`p-2 rounded-xl ${
                      !prefs.gpsEnabled
                        ? "bg-slate-200 text-slate-600"
                        : gpsHealthy
                          ? "bg-emerald-600 text-white"
                          : "bg-amber-500 text-white"
                    }`}
                  >
                    <Navigation className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-black text-slate-900">
                      {!prefs.gpsEnabled
                        ? "الـ GPS متوقف يدوياً"
                        : gpsHealthy
                          ? `الـ GPS شغال بدقة ±${gps?.accuracy}م`
                          : gps?.isReal
                            ? `دقة الـ GPS ضعيفة (±${gps.accuracy}م)`
                            : "الـ GPS غير متصل"}
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      {gps?.isReal
                        ? `${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)}`
                        : gps?.error || "اضغط الزر بالأسفل لتشغيل الموقع"}
                    </div>
                  </div>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/80 border border-slate-200 text-slate-700">
                  {geoPermission === "granted"
                    ? "الإذن مسموح"
                    : geoPermission === "denied"
                      ? "الإذن مرفوض"
                      : geoPermission === "prompt"
                        ? "بانتظار الإذن"
                        : "GPS"}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-[10px] text-slate-600 bg-white/75 rounded-xl p-2 border border-slate-200/70">
                <div>آخر قراءة: <b className="text-slate-900">{formatShortTime(lastGpsAt)}</b></div>
                <div>آخر إرسال للإدارة: <b className="text-slate-900">{formatShortTime(lastPingAt)}</b></div>
              </div>

              {!isSecure && (
                <div className="flex items-start gap-1.5 p-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>الموقع مفتوح بدون HTTPS — متصفح الموبايل هيمنع الـ GPS والكاميرا لحد ما تفتحه بـ HTTPS.</span>
                </div>
              )}

              {geoPermission === "denied" && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] leading-relaxed">
                  <b>إذن الموقع مقفول من المتصفح:</b> اضغط على علامة القفل بجانب عنوان الموقع بالأعلى ← <b>الأذونات</b> ← <b>الموقع (Location)</b> ← اختر <b>سماح</b>، ثم اضغط إعادة التقاط.
                </div>
              )}

              <div className="flex items-center justify-between bg-white rounded-xl px-3 py-2 border border-slate-200/80">
                <div>
                  <div className="font-bold text-slate-800">تشغيل تتبع الـ GPS</div>
                  <div className="text-[10px] text-slate-400">مطلوب لتسجيل الزيارات والأوردرات</div>
                </div>
                <button
                  type="button"
                  onClick={() => onChangePrefs({ gpsEnabled: !prefs.gpsEnabled })}
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 ${
                    prefs.gpsEnabled ? "bg-emerald-600" : "bg-slate-300"
                  }`}
                  aria-label="تبديل GPS"
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                      prefs.gpsEnabled ? "-translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between bg-white rounded-xl px-3 py-2 border border-slate-200/80">
                <div>
                  <div className="font-bold text-slate-800">دقة GPS فائقة (High Accuracy)</div>
                  <div className="text-[10px] text-slate-400">اقفلها مؤقتاً لو الإشارة بتتأخر جوه المباني</div>
                </div>
                <button
                  type="button"
                  onClick={() => onChangePrefs({ highAccuracyGps: !prefs.highAccuracyGps })}
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 ${
                    prefs.highAccuracyGps ? "bg-blue-600" : "bg-slate-300"
                  }`}
                  aria-label="تبديل الدقة العالية"
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                      prefs.highAccuracyGps ? "-translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              <button
                type="button"
                disabled={gpsRefreshing}
                onClick={onRetryGps}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm"
              >
                <RefreshCw className={`w-4 h-4 ${gpsRefreshing ? "animate-spin" : ""}`} />
                <span>{gpsRefreshing ? "جارٍ التقاط موقعك الآن..." : "تشغيل / إعادة التقاط الـ GPS الآن"}</span>
              </button>
            </div>

            {/* 2. الشبكة والكاميرا والمزامنة */}
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
              <div className="font-black text-slate-800">حالة الاتصال والأدوات</div>
              <div className="grid grid-cols-2 gap-2">
                <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-2">
                  {serverMode ? (
                    <Wifi className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <WifiOff className="w-4 h-4 text-rose-500 shrink-0" />
                  )}
                  <div>
                    <div className="font-bold text-slate-800">{serverMode ? "السيرفر متصل" : "غير متصل"}</div>
                    <div className="text-[10px] text-slate-400">معلقة: {pendingSyncCount}</div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleTestCamera()}
                  className="flex items-center gap-1.5 bg-white border border-slate-200 hover:border-blue-300 rounded-xl px-2.5 py-2 text-right"
                >
                  <Camera
                    className={`w-4 h-4 shrink-0 ${
                      cameraStatus === "granted"
                        ? "text-emerald-600"
                        : cameraStatus === "denied"
                          ? "text-rose-500"
                          : "text-blue-600"
                    }`}
                  />
                  <div>
                    <div className="font-bold text-slate-800">فحص الكاميرا</div>
                    <div className="text-[10px] text-slate-400">
                      {cameraStatus === "checking"
                        ? "جارٍ الفحص..."
                        : cameraStatus === "granted"
                          ? "شغالة ✅"
                          : cameraStatus === "denied"
                            ? "مرفوضة ⚠️"
                            : "اضغط للاختبار"}
                    </div>
                  </div>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={refreshingData}
                  onClick={() => void handleRefreshAll()}
                  className="py-2 px-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshingData ? "animate-spin" : ""}`} />
                  <span>تحديث كل البيانات</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSync?.();
                  }}
                  className="py-2 px-3 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-800 font-bold flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-amber-600" />
                  <span>سجل المزامنة ({pendingSyncCount})</span>
                </button>
              </div>
            </div>

            {/* 3. تفضيلات عرض الصفحة */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2.5">
              <div className="font-black text-slate-800">تفضيلات صفحة المندوب</div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-slate-700">
                  <Map className="w-3.5 h-3.5 text-indigo-600" />
                  عرض خط السير
                </span>
                <div className="flex bg-slate-100 p-0.5 rounded-xl">
                  <button
                    type="button"
                    onClick={() => onChangePrefs({ defaultRouteView: "cards" })}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                      prefs.defaultRouteView === "cards" ? "bg-white text-blue-600 shadow-2xs" : "text-slate-500"
                    }`}
                  >
                    كروت
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangePrefs({ defaultRouteView: "map" })}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                      prefs.defaultRouteView === "map" ? "bg-white text-blue-600 shadow-2xs" : "text-slate-500"
                    }`}
                  >
                    خريطة
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-slate-700">
                  <Type className="w-3.5 h-3.5 text-indigo-600" />
                  تكبير الخط (للقراءة في الشمس)
                </span>
                <button
                  type="button"
                  onClick={() => onChangePrefs({ largeText: !prefs.largeText })}
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 ${
                    prefs.largeText ? "bg-blue-600" : "bg-slate-300"
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                      prefs.largeText ? "-translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-slate-700">
                  <Vibrate className="w-3.5 h-3.5 text-indigo-600" />
                  اهتزاز التأكيد عند الحفظ
                </span>
                <button
                  type="button"
                  onClick={() => onChangePrefs({ hapticFeedback: !prefs.hapticFeedback })}
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 ${
                    prefs.hapticFeedback ? "bg-blue-600" : "bg-slate-300"
                  }`}
                >
                  <span
                    className={`block w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                      prefs.hapticFeedback ? "-translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* 4. تنقل سريع في الأقسام وتسجيل الخروج */}
            {onNavigateTab && (
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                <div className="font-bold text-slate-700 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-blue-600" />
                  انتقال سريع لأقسام الصفحة
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                  {(
                    [
                      { id: "home", label: "يومي" },
                      { id: "route", label: "خط السير" },
                      { id: "custody", label: "العهدة" },
                      { id: "orders", label: "الأوردرات" },
                      { id: "add_shop", label: "إضافة محل" },
                    ] as Array<{ id: RepBottomTab; label: string }>
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigateTab(item.id);
                        onClose();
                      }}
                      className="py-1.5 px-2 rounded-xl bg-white border border-slate-200 hover:border-blue-400 font-bold text-slate-700"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {onLogout && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onLogout();
                }}
                className="w-full py-2.5 rounded-2xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-black text-xs flex items-center justify-center gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                <span>تسجيل الخروج / تبديل الحساب</span>
              </button>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {/* معلومات الحساب (للقراءة فقط) */}
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-3 space-y-1.5 text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-500">اسم المستخدم</span>
                <span className="font-bold text-slate-800">{currentUser?.username || "—"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">المناطق المسندة</span>
                <span className="font-bold text-slate-800">{repIdentity?.assignedZones || "كل المناطق"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">نطاق الـ GPS المسموح</span>
                <span className="font-bold text-slate-800">
                  {repIdentity?.allowedGpsRadiusMeters ?? 300} متر
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">سقف الكاش المسموح</span>
                <span className="font-bold text-emerald-700">
                  {(repIdentity?.maxCustodyLimit ?? 0).toLocaleString("ar-EG")} ج.م
                </span>
              </div>
            </div>

            <label className="block text-[11px] text-slate-600">
              الاسم (سيُحدّث في النظام)
              <div className="relative mt-1">
                <User className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="اسمك الكامل"
                  className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
              </div>
            </label>

            <label className="block text-[11px] text-slate-600">
              رقم الهاتف
              <div className="relative mt-1">
                <Phone className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="01xxxxxxxxx"
                  dir="ltr"
                  className="w-full pr-9 pl-3 py-2 rounded-xl border border-slate-200 text-xs text-right"
                />
              </div>
            </label>

            <label className="block text-[11px] text-slate-600">
              رمز الدخول الحالي (للتحقق) *
              <div className="relative mt-1">
                <Lock className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type={showCurrent ? "text" : "password"}
                  value={currentPin}
                  onChange={(e) => setCurrentPin(e.target.value)}
                  placeholder="رمز الدخول الحالي"
                  className="w-full pr-9 pl-9 py-2 rounded-xl border border-slate-200 text-xs"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowCurrent((s) => !s)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                >
                  {showCurrent ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>

            <label className="block text-[11px] text-slate-600">
              رمز الدخول الجديد (اتركه فارغاً لعدم التغيير)
              <div className="relative mt-1">
                <Lock className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type={showNew ? "text" : "password"}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  placeholder="رمز جديد (4 أحرف+)"
                  className="w-full pr-9 pl-9 py-2 rounded-xl border border-slate-200 text-xs"
                />
                <button
                  type="button"
                  onClick={() => setShowNew((s) => !s)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                >
                  {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>

            {newPin && (
              <label className="block text-[11px] text-slate-600">
                تأكيد رمز الدخول الجديد
                <input
                  type={showNew ? "text" : "password"}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value)}
                  placeholder="أعد إدخال الرمز الجديد"
                  className="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 text-xs"
                />
              </label>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs disabled:opacity-50 flex items-center justify-center gap-1.5"
            >
              <Save className="w-4 h-4" />
              {submitting ? "جاري الحفظ..." : "حفظ التغييرات"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
