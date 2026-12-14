import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { toast } from "sonner";
import type {
  Merchant,
  Zone,
  CustomFieldDefinition,
  VisitOutcome,
  VisitRecord,
} from "../types";
import { b2bStorage } from "../services/b2bStorage";
import { calculateDistanceMeters, safeDateKey } from "./repUtils";
import { StickyGlassHeader } from "./StickyGlassHeader";
import { MerchantRouteCard } from "./MerchantRouteCard";
import { CheckInBottomSheet } from "./CheckInBottomSheet";
import { FloatingBottomNav, type RepBottomTab } from "./FloatingBottomNav";
import { AddShopTab } from "./AddShopTab";
import { RepCustodyTab } from "./RepCustodyTab";
import { RepOrdersTab } from "./RepOrdersTab";
import { RepTodayHome } from "./RepTodayHome";
import { MerchantDetailModal } from "../components/MerchantDetailModal";
import { MerchantMap } from "../components/MerchantMap";
import { DEFAULT_REP_PREFS, RepSettingsModal, type RepAppPreferences } from "./RepSettingsModal";
import { RepSyncCenter } from "./RepSyncCenter";
import { RepDaySummaryModal } from "./RepDaySummaryModal";
import { RepNotificationsSheet } from "./RepNotificationsSheet";
import { buildRepNotifications, getReadNotificationIds, markNotificationsRead } from "./repNotifications";
import { Map, ListFilter, Navigation, AlertTriangle, Route, Search, MapPin } from "lucide-react";
import {
  repApi,
  makeClientId,
  setRepPreviewRepId,
  type RepIdentity,
  type RepToday,
} from "../services/repApi";
import {
  clearSyncedItems,
  enqueue,
  flushQueue,
  getQueueItems,
  getQueueStats,
  makeVisitOptimistic,
  retryFailedItems,
  shouldQueueError,
  type OfflineQueueItem,
} from "./repOfflineQueue";

interface B2BRepAppProps {
  onBackToAdmin?: () => void;
  backLabel?: string;
  onLogout?: () => void;
  currentUser?: { name?: string; username?: string; role?: string };
  /** معاينة الأدمن: يُحمّل بيانات المندوب المحدد من السيرفر ويمنع كل الكتابة. */
  previewRepId?: number;
  readOnly?: boolean;
}

/** حالة موقع المندوب الحي */
interface RepGpsState {
  lat: number;
  lng: number;
  accuracy: number;
  isReal: boolean; // true = جاء من GPS فعلي، false = fallback مؤقت
  error?: string; // نص الخطأ إن فشل الـ GPS
}

const gpsPayload = (gps: RepGpsState | null) =>
  gps?.isReal
    ? {
        latitude: gps.lat,
        longitude: gps.lng,
        accuracy: gps.accuracy,
        timestamp: new Date().toISOString(),
      }
    : {};

const serverId = (merchant: Merchant) => Number(merchant.id);

const REP_PREFS_KEY = "rep_app_prefs_v1";

function loadRepPrefs(): RepAppPreferences {
  try {
    const raw = localStorage.getItem(REP_PREFS_KEY);
    if (!raw) return DEFAULT_REP_PREFS;
    return { ...DEFAULT_REP_PREFS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_REP_PREFS;
  }
}

// تحذير GPS واحد لكل تحميل صفحة، حتى مع StrictMode أو HMR.
let gpsWarningEmitted = false;

export const B2BRepApp: React.FC<B2BRepAppProps> = ({
  onBackToAdmin,
  backLabel,
  onLogout,
  currentUser,
  previewRepId,
  readOnly = false,
}) => {
  const isPreview = readOnly || Boolean(previewRepId);

  // في المعاينة كل طلبات /api/field تقرأ بصلاحية الأدمن لكن ببيانات المندوب المحدد.
  // السيرفر يمنع الكتابة عند وجود الترويسة، ونزيلها عند الخروج من المعاينة.
  useEffect(() => {
    setRepPreviewRepId(isPreview && previewRepId ? previewRepId : null);
    return () => setRepPreviewRepId(null);
  }, [isPreview, previewRepId]);

  // ─── البيانات: السيرفر مصدر الحقيقة، وlocalStorage للنسخة القديمة فقط ────
  const [merchants, setMerchants] = useState<Merchant[]>(() => b2bStorage.getMerchants());
  const [zones, setZones] = useState<Zone[]>(() => b2bStorage.getZones());
  // الحقول من السيرفر؛ لا نستخدم INITIAL_CUSTOM_FIELDS المحلية إلا كقائمة فارغة.
  const [customFields, setCustomFields] = useState<CustomFieldDefinition[]>([]);
  const [repIdentity, setRepIdentity] = useState<RepIdentity | null>(null);
  const [today, setToday] = useState<RepToday | null>(null);
  const [serverMode, setServerMode] = useState(false);
  const [connectionError, setConnectionError] = useState("");
  const [authResolved, setAuthResolved] = useState(false);
  const [loadingToday, setLoadingToday] = useState(false);
  const [queueItems, setQueueItems] = useState<OfflineQueueItem[]>(() => getQueueItems());
  const [isSyncing, setIsSyncing] = useState(false);
  const [cashSummary, setCashSummary] = useState<{ cashInHand: number; maxCashLimit: number } | null>(null);
  const [readNotificationIds, setReadNotificationIds] = useState<Set<string>>(() => getReadNotificationIds());

  const repName = repIdentity?.name || currentUser?.name || "المندوب الميداني";
  const queueStats = getQueueStats();

  // ─── موقع المندوب الحي وتفضيلات التحكم في الصفحة ─────────────────────────────
  const [repPrefs, setRepPrefs] = useState<RepAppPreferences>(loadRepPrefs);
  const [repGps, setRepGps] = useState<RepGpsState | null>(null);
  const [gpsRevision, setGpsRevision] = useState(0);
  const [gpsRefreshing, setGpsRefreshing] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showSyncCenter, setShowSyncCenter] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showDaySummary, setShowDaySummary] = useState(false);
  const [lastGpsAt, setLastGpsAt] = useState<string | null>(null);
  const [lastPingAt, setLastPingAt] = useState<string | null>(null);
  const clientIdsRef = useRef<Record<string, string>>({});
  const watchIdRef = useRef<number | null>(null);
  const lastGpsRef = useRef<{ lat: number; lng: number; accuracy: number } | null>(null);
  const lastPingRef = useRef(0);
  const authenticatedRef = useRef(false);

  // repLocation: يستخدمه الـ useMemo للحساب — null حتى يصل GPS حقيقي
  // Fallback (0,0) must never be used for distance calculations.
  const repLocation = useMemo(() => {
    if (!repGps?.isReal) return null;
    return { lat: repGps.lat, lng: repGps.lng };
  }, [repGps]);

  /** نبض دوري للسيرفر حتى تظهر حالة المندوب في لوحة التتبع المباشر. */
  const pingLocation = useCallback((lat: number, lng: number, accuracy: number, force = false) => {
    if (isPreview || !authenticatedRef.current) return;
    const now = Date.now();
    if (!force && now - lastPingRef.current < 20_000) return;
    lastPingRef.current = now;
    setLastPingAt(new Date(now).toISOString());
    void repApi.pingLocation({ latitude: lat, longitude: lng, accuracy });
  }, [isPreview]);

  const updateRepPrefs = useCallback((patch: Partial<RepAppPreferences>) => {
    setRepPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(REP_PREFS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      if (patch.defaultRouteView) {
        setIsMapView(patch.defaultRouteView === "map");
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!repPrefs.gpsEnabled) {
      if (watchIdRef.current !== null) {
        navigator.geolocation?.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      setRepGps({
        lat: 0,
        lng: 0,
        accuracy: 0,
        isReal: false,
        error: "الـ GPS متوقف من الإعدادات — افتح الإعدادات لتشغيله",
      });
      return;
    }

    if (!navigator.geolocation) {
      setRepGps({ lat: 0, lng: 0, accuracy: 0, isReal: false, error: "المتصفح لا يدعم تحديد الموقع" });
      return;
    }

    const onSuccess = (pos: GeolocationPosition) => {
      const point = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracy: Math.round(pos.coords.accuracy),
      };
      lastGpsRef.current = point;
      setLastGpsAt(new Date().toISOString());
      setRepGps({ ...point, isReal: true });
      pingLocation(point.lat, point.lng, point.accuracy);
    };

    const onError = (err: GeolocationPositionError) => {
      let msg = "تعذّر تحديد موقعك";
      if (err.code === 1) msg = "لم تمنح إذن الوصول للموقع — افتح الإعدادات واسمح بالموقع";
      else if (err.code === 3) msg = "انتهت مدة انتظار GPS — جرب في مكان مفتوح أو أعد الالتقاط من الإعدادات";

      setRepGps({ lat: 0, lng: 0, accuracy: 0, isReal: false, error: msg });
      if (!gpsWarningEmitted) {
        gpsWarningEmitted = true;
        console.warn("[RepGPS] Error:", err.code, msg);
      }
    };

    watchIdRef.current = navigator.geolocation.watchPosition(onSuccess, onError, {
      enableHighAccuracy: repPrefs.highAccuracyGps,
      timeout: 15000,
      maximumAge: repPrefs.highAccuracyGps ? 15000 : 30000,
    });

    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [pingLocation, repPrefs.gpsEnabled, repPrefs.highAccuracyGps, gpsRevision]);

  const handleRetryGps = useCallback(() => {
    if (!navigator.geolocation) {
      toast.error("المتصفح لا يدعم تحديد الموقع");
      return;
    }
    if (!repPrefs.gpsEnabled) {
      updateRepPrefs({ gpsEnabled: true });
    }
    setGpsRefreshing(true);
    setGpsRevision((r) => r + 1);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const point = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy),
        };
        lastGpsRef.current = point;
        setLastGpsAt(new Date().toISOString());
        setRepGps({ ...point, isReal: true });
        pingLocation(point.lat, point.lng, point.accuracy, true);
        setGpsRefreshing(false);
        toast.success(`تم التقاط موقعك بنجاح (دقة ±${point.accuracy}م) ✅`);
      },
      (err) => {
        let msg = "تعذّر التقاط الموقع";
        if (err.code === 1) msg = "إذن الموقع مرفوض — فعّل الموقع من إعدادات المتصفح لهذا الرابط";
        else if (err.code === 3) msg = "انتهى وقت الانتظار — تحرك لمكان مفتوح أو قلل الدقة الفائقة";
        setRepGps({ lat: 0, lng: 0, accuracy: 0, isReal: false, error: msg });
        setGpsRefreshing(false);
        toast.error(msg);
      },
      { enableHighAccuracy: repPrefs.highAccuracyGps, timeout: 15000, maximumAge: 0 }
    );
  }, [pingLocation, repPrefs.gpsEnabled, repPrefs.highAccuracyGps, updateRepPrefs]);

  // حتى لو ثبت المندوب في مكانه، يظل ظاهراً في لوحة التتبع كمتصل.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const point = lastGpsRef.current;
      if (point && repPrefs.gpsEnabled) pingLocation(point.lat, point.lng, point.accuracy, true);
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [pingLocation, repPrefs.gpsEnabled]);

  // Navigation & Tabs
  const [activeBottomTab, setActiveBottomTab] = useState<RepBottomTab>("home");
  const [selectedPill, setSelectedPill] = useState<string>("الكل");
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [isMapView, setIsMapView] = useState<boolean>(() => repPrefs.defaultRouteView === "map");

  const [checkInMerchant, setCheckInMerchant] = useState<Merchant | null>(null);
  const [checkInClientId, setCheckInClientId] = useState<string | undefined>(undefined);
  const [detailModalMerchant, setDetailModalMerchant] = useState<Merchant | null>(null);

  // ─── تحميل بيانات السيرفر ──────────────────────────────────────────────────
  const loadMerchants = useCallback(async () => {
    const data = await repApi.merchants();
    setMerchants(data.merchants);
  }, []);

  const loadToday = useCallback(async () => {
    setLoadingToday(true);
    try {
      setToday(await repApi.today());
    } finally {
      setLoadingToday(false);
    }
  }, []);

  const loadCashSummary = useCallback(async () => {
    if (isPreview) return;
    try {
      const data = await repApi.cashHandovers();
      setCashSummary({ cashInHand: data.cashInHand, maxCashLimit: data.maxCashLimit });
    } catch {
      // التنبيهات تعمل بدون رصيد الكاش؛ لا نعرض رقمًا مكذوبًا.
    }
  }, [isPreview]);

  const loadZones = useCallback(async () => {
    try {
      const data = await repApi.zones();
      if (data.zones?.length) setZones(data.zones);
    } catch {
      // المناطق المحلية تظل احتياطياً فقط.
    }
  }, []);

  const loadCustomFields = useCallback(async () => {
    const data = await repApi.customFields();
    setCustomFields(data.fields as CustomFieldDefinition[]);
  }, []);

  const refreshQueue = useCallback(() => {
    setQueueItems(getQueueItems());
  }, []);

  const syncQueue = useCallback(async () => {
    if (isPreview || isSyncing || !navigator.onLine) return;
    setIsSyncing(true);
    try {
      const result = await flushQueue(async (item) => {
        if (item.type === "visit") return repApi.saveVisit(item.payload);
        if (item.type === "visit_checkout") return repApi.checkOut(item.payload);
        if (item.type === "order") return repApi.createOrder(item.payload);
        if (item.type === "attendance_start") return repApi.startDay(item.payload.gps || {});
        if (item.type === "attendance_end") return repApi.endDay(item.payload.gps || {});
        if (item.type === "cash_handover") return repApi.createCashHandover(item.payload);
        if (item.type === "merchant_location") return repApi.updateMerchantLocation(item.payload);
        throw new Error(`نوع عملية غير مدعوم: ${item.type}`);
      });
      refreshQueue();
      if (result.synced > 0) {
        toast.success(`تمت مزامنة ${result.synced} عملية معلقة`);
        await Promise.allSettled([loadToday(), loadMerchants(), loadCashSummary()]);
      }
      if (result.failed > 0) toast.error(`${result.failed} عملية فشلت — راجع سجل المزامنة`);
    } finally {
      setIsSyncing(false);
      refreshQueue();
    }
  }, [isPreview, isSyncing, loadCashSummary, loadMerchants, loadToday, refreshQueue]);

  const syncServerWhatsappLeads = useCallback(async () => {
    try {
      const result = await repApi.syncWhatsapp();
      if (result.created > 0) {
        await Promise.all([loadMerchants(), loadToday()]);
      }
    } catch {
      // فشل الاستيراد لا يمنع فتح الصفحة.
    }
  }, [loadMerchants, loadToday]);

  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      try {
        if (isPreview && previewRepId) {
          // معاينة الأدمن: endpoint مخصّص يقرأ بيانات المندوب بصلاحية الأدمن،
          // ولا يستخدم توكن الأدمن كأنه مندوب، ولا يسمح بأي كتابة.
          const preview = await repApi.previewAsRep(previewRepId);
          if (cancelled) return;
          setRepIdentity(preview.identity.user);
          setToday(preview.today);
          setCashSummary(preview.cash);
          setServerMode(true);
          authenticatedRef.current = false;
          // نفس ترويسة المعاينة تُستخدم لقراءة المعارض/المناطق/الحقول ببيانات المندوب.
          await Promise.allSettled([loadMerchants(), loadZones(), loadCustomFields()]);
          return;
        }
        const me = await repApi.me();
        if (cancelled) return;
        setRepIdentity(me.user);
        authenticatedRef.current = true;
        setServerMode(true);
        await Promise.all([loadMerchants(), loadToday(), loadCashSummary(), loadZones(), loadCustomFields()]);
        if (!cancelled) await syncServerWhatsappLeads();
      } catch (error) {
        // وضع القراءة فقط: لا نُنشئ بيانات وهمية ونقول للمندوب إنها اتحفظت.
        if (!cancelled) {
          setServerMode(false);
          authenticatedRef.current = false;
          setConnectionError(error instanceof Error ? error.message : "تعذّر الاتصال بالسيرفر");
        }
      } finally {
        if (!cancelled) setAuthResolved(true);
      }
    };

    boot();
    return () => {
      cancelled = true;
    };
  }, [isPreview, previewRepId, loadMerchants, loadToday, loadCashSummary, loadZones, loadCustomFields, syncServerWhatsappLeads]);

  // لا نكتب بيانات السيرفر في localStorage؛ النسخة القديمة فقط تستخدمه.
  useEffect(() => {
    refreshQueue();
    const onOnline = () => {
      setConnectionError("");
      void syncQueue();
    };
    const onFocus = () => {
      if (navigator.onLine) void syncQueue();
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(() => {
      if (navigator.onLine) void syncQueue();
    }, 45000);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
    };
  }, [refreshQueue, syncQueue]);

  useEffect(() => {
    if (!serverMode) b2bStorage.saveMerchants(merchants);
  }, [merchants, serverMode]);

  // مناطق الفلاتر: من السيرفر أولاً، وباقي الحالات من التخزين المحلي
  const pills = useMemo(() => {
    const names = serverMode
      ? zones.map((z) => z.name)
      : zones.flatMap((z) => [z.name, ...z.subZones.map((s) => s.name)]);
    const fromMerchants = merchants.map((m) => m.zoneName).filter(Boolean);
    return ["الكل", ...Array.from(new Set([...names, ...fromMerchants]))];
  }, [serverMode, zones, merchants]);

  const visitedIds = useMemo(() => {
    if (serverMode) {
      return new Set<string>(
        (today?.visits.map((v) => v.merchantServerId).filter(Boolean) ?? []).map((id) => String(id))
      );
    }
    const todayKey = new Date().toISOString().slice(0, 10);
    return new Set<string>(
      merchants
        .filter((m) => m.visits.some((v) => safeDateKey(v.timestamp) === todayKey))
        .map((m) => String(m.id))
    );
  }, [serverMode, today, merchants]);

  // خط اليوم المنشور من الإدارة هو مصدر الحقيقة؛ بدونه نعرض كل المعارض المتاحة.
  const publishedRouteActive = Boolean(today?.route && today.routeMerchants.length > 0);
  const routeSource = publishedRouteActive ? today!.routeMerchants : merchants;

  const sortedMerchants = useMemo(() => {
    const filtered = routeSource.filter((m) => {
      const matchSearch = [m.businessName, m.ownerName, m.address, m.phone]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(searchTerm.toLowerCase());
      if (!matchSearch) return false;

      if (selectedPill !== "الكل") {
        const matchZone = m.zoneName === selectedPill || m.subZoneName === selectedPill;
        if (!matchZone) return false;
      }
      return true;
    });

    const withDistance = filtered.map((m) => ({
      merchant: m,
      distance:
        repLocation && m.latitude !== null && m.longitude !== null
          ? calculateDistanceMeters(repLocation.lat, repLocation.lng, m.latitude, m.longitude)
          : Number.MAX_SAFE_INTEGER,
    }));

    // الخط المنشور له ترتيب الإدارة نفسه — لا نعيد ترتيبه حسب المسافة.
    if (publishedRouteActive) return withDistance;

    const keyOf = (m: Merchant): string => (serverMode ? String(serverId(m)) : String(m.id));
    withDistance.sort((a, b) => {
      // غير المزارة أولاً، ثم الأقرب، ثم أبجدياً
      const aVisited = visitedIds.has(keyOf(a.merchant)) ? 1 : 0;
      const bVisited = visitedIds.has(keyOf(b.merchant)) ? 1 : 0;
      if (aVisited !== bVisited) return aVisited - bVisited;
      if (repLocation && a.distance !== b.distance) return a.distance - b.distance;
      return a.merchant.businessName.localeCompare(b.merchant.businessName, "ar");
    });
    return withDistance;
  }, [routeSource, publishedRouteActive, selectedPill, searchTerm, repLocation, serverMode, visitedIds]);

  const visitedCount = serverMode ? (today?.stats.visits ?? 0) : visitedIds.size;
  const totalMerchants = serverMode ? (today?.stats.merchants ?? merchants.length) : merchants.length;

  // ─── الأحداث ────────────────────────────────────────────────────────────────
  /** معرّف واحد لكل (مندوب/معرض/يوم) — إعادة المحاولة ما تعملش زيارة تانية. */
  const visitClientId = useCallback((merchantId: string) => {
    const day = safeDateKey(new Date().toISOString()) || "today";
    const key = `${merchantId}:${day}`;
    if (!clientIdsRef.current[key]) {
      clientIdsRef.current[key] = makeClientId(`visit-${merchantId}`);
    }
    return clientIdsRef.current[key];
  }, []);

  const handleSaveVisit = async (
    merchantId: string,
    visitData: Omit<VisitRecord, "id"> & {
      signatureUrl?: string;
      customFieldValues?: Record<string, unknown>;
      orderItemsText?: string;
    }
  ): Promise<{ clientId: string }> => {
    if (isPreview) throw new Error("هذه معاينة للقراءة فقط — لا يمكن تسجيل زيارة");
    if (!repGps?.isReal) {
      throw new Error("الـ GPS غير مفعّل — لا يمكن تسجيل زيارة موثّقة");
    }

    const day = safeDateKey(new Date().toISOString()) || "today";
    const clientKey = `${merchantId}:${day}`;
    const payload = {
      clientId: visitClientId(merchantId),
      merchantId: Number(merchantId),
      outcome: visitData.outcome,
      notes: visitData.notes,
      orderAmount: visitData.orderAmount,
      gps: gpsPayload(repGps),
      photoUrl: visitData.photoUrl,
      signatureUrl: visitData.signatureUrl,
      nextVisitAt: visitData.nextVisitAt,
      customFieldValues: visitData.customFieldValues,
    };

    let saved: any;
    let queuedOffline = false;
    try {
      saved = await repApi.checkOut(payload);
    } catch (error) {
      if (shouldQueueError(error)) {
        enqueue("visit_checkout", payload, payload.clientId);
        refreshQueue();
        queuedOffline = true;
        saved = makeVisitOptimistic(payload, repName, merchants.find((m) => m.id === merchantId)?.businessName);
        toast.warning("لا يوجد اتصال — تم حفظ الزيارة في سجل المزامنة وستُرسل تلقائياً");
      } else {
        throw error;
      }
    }
    // بعد الحفظ أو الحفظ في الطابور، نصفر clientId المؤقت حتى لا تمنع زيارة المتابعة لاحقاً بنفس اليوم.
    delete clientIdsRef.current[clientKey];

    let orderCreated = false;
    const requestedAmount = Number(visitData.orderAmount);
    if (visitData.outcome === "ORDER_PLACED" && Number.isFinite(requestedAmount) && requestedAmount > 0) {
      if (!queuedOffline && Number(saved?.id) > 0) {
        try {
          await repApi.createOrder({
            clientId: makeClientId("order"),
            merchantId: Number(merchantId),
            visitId: Number(saved.id),
            amount: requestedAmount,
            itemsText: visitData.orderItemsText || visitData.notes || undefined,
            gps: gpsPayload(repGps),
          });
          orderCreated = true;
        } catch (err) {
          toast.warning(
            err instanceof Error
              ? `تم حفظ الزيارة، لكن تعذّر إنشاء الأوردر تلقائياً: ${err.message}`
              : "تم حفظ الزيارة، لكن تعذّر إنشاء الأوردر تلقائياً — سجّله من تبويب الأوردرات"
          );
        }
      } else {
        toast.info("تم حفظ الزيارة محلياً — سجّل الأوردر من تبويب الأوردرات بعد عودة الاتصال");
      }
    }

    const newVisit: VisitRecord = {
      id: saved.id,
      merchantId,
      repName,
      timestamp: saved.timestamp,
      outcome: saved.outcome as VisitOutcome,
      notes: saved.notes,
      orderAmount: orderCreated ? requestedAmount : saved.orderAmount,
    };

    setMerchants((prev) =>
      prev.map((m) =>
        m.id === merchantId
          ? {
              ...m,
              visits: [newVisit, ...m.visits],
              lastVisitDate: saved.visitedAt,
              lastVisitRep: repName,
              totalOrdersCount:
                saved.outcome === "ORDER_PLACED" ? m.totalOrdersCount + 1 : m.totalOrdersCount,
              totalSpent:
                saved.outcome === "ORDER_PLACED"
                  ? m.totalSpent + (orderCreated ? requestedAmount : saved.orderAmount || 0)
                  : m.totalSpent,
              status: saved.outcome === "ORDER_PLACED" ? "ACTIVE" : m.status,
              isWhatsAppLead: false,
              customFieldValues: visitData.customFieldValues
                ? { ...(m.customFieldValues || {}), ...visitData.customFieldValues }
                : m.customFieldValues,
            }
          : m
      )
    );

    setToday((prev) =>
      prev
        ? {
            ...prev,
            stats: {
              ...prev.stats,
              visits: prev.stats.visits + 1,
              orders: prev.stats.orders + (saved.outcome === "ORDER_PLACED" ? 1 : 0),
              repOrdersTotal: (prev.stats.repOrdersTotal ?? 0) + (orderCreated ? 1 : 0),
              repOrdersPending: (prev.stats.repOrdersPending ?? 0) + (orderCreated ? 1 : 0),
              // التحصيل محسوب في السيرفر من دفتر العهدة؛ لا نخمّنه محلياً.
              collection: prev.stats.collection,
              pending: Math.max(0, prev.stats.pending - 1),
            },
            visits: [saved, ...prev.visits],
            dueMerchants: prev.dueMerchants.filter((m) => m.id !== merchantId),
          }
        : prev
    );

      // إعادة تحميل إحصائيات اليوم ليظهر التحصيل وعدد الزيارات من السيرفر مباشرة.
    if (!queuedOffline) {
      void loadToday().catch(() => {
        // فشل التحديث لا يعني فشل الزيارة؛ الإحصائيات المحلية تظل معروضة.
      });
      if (repPrefs.hapticFeedback) navigator.vibrate?.(40);
      toast.success(orderCreated ? "تم تسجيل الزيارة والأوردر في السيرفر 🚀" : "تم تسجيل الزيارة في السيرفر 🚀");
    }
    return { clientId: payload.clientId };
  };

  const handleAddMerchantFromStreet = async (newMerchant: Merchant) => {
    if (isPreview) {
      toast.info("هذه معاينة للقراءة فقط");
      return;
    }
    if (!serverMode) {
      toast.error("لا يوجد اتصال بالسيرفر — لم يتم إضافة المعرض");
      return;
    }

    try {
      const created = await repApi.addMerchant({
        businessName: newMerchant.businessName,
        phone: newMerchant.phone,
        ownerName: newMerchant.ownerName,
        whatsappPhone: newMerchant.whatsappPhone,
        city: newMerchant.city,
        address: newMerchant.address,
        latitude: Number.isFinite(newMerchant.latitude) ? newMerchant.latitude : null,
        longitude: Number.isFinite(newMerchant.longitude) ? newMerchant.longitude : null,
        customFieldValues: newMerchant.customFieldValues,
      });
      setMerchants((prev) => [created, ...prev]);
      await loadToday();
      setActiveBottomTab("route");
      toast.success("تم إرسال المعرض للمراجعة — سيظهر في خط السير بعد اعتماده");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "تعذّر إضافة المعرض");
      throw error;
    }
  };

  const handleStartDay = async () => {
    if (isPreview) {
      toast.info("هذه معاينة للقراءة فقط");
      return;
    }
    if (!repGps?.isReal) {
      toast.error("لازم تسمح بالـ GPS أولاً عشان نبدأ يومك");
      return;
    }
    try {
      await repApi.startDay(gpsPayload(repGps));
      await loadToday();
      toast.success("بدأ يومك ✅");
    } catch (error) {
      if (shouldQueueError(error)) {
        enqueue("attendance_start", { gps: gpsPayload(repGps) }, makeClientId("attendance-start"));
        refreshQueue();
        setToday((prev) => prev ? { ...prev, attendance: { ...(prev.attendance || { id: 0, repId: 0, date: prev.date, endAt: null, status: "ACTIVE" }), startAt: new Date().toISOString() } as any } : prev);
        toast.warning("تم حفظ بداية اليوم محلياً وستتم المزامنة عند عودة الاتصال");
      } else {
        toast.error(error instanceof Error ? error.message : "تعذّر تسجيل البداية");
      }
    }
  };

  const handleEndDay = async () => {
    if (isPreview) {
      toast.info("هذه معاينة للقراءة فقط");
      return;
    }
    if (!repGps?.isReal) {
      toast.error("لازم تسمح بالـ GPS أولاً عشان تسجّل الانصراف");
      return;
    }
    try {
      await repApi.endDay(gpsPayload(repGps));
      await Promise.all([loadToday(), loadCashSummary()]);
      setShowDaySummary(false);
      toast.success("انتهى يومك — تم تسجيل الانصراف");
    } catch (error) {
      if (shouldQueueError(error)) {
        enqueue("attendance_end", { gps: gpsPayload(repGps) }, makeClientId("attendance-end"));
        refreshQueue();
        setToday((prev) => prev ? { ...prev, attendance: { ...(prev.attendance || { id: 0, repId: 0, date: prev.date, startAt: new Date().toISOString(), status: "ACTIVE" }), endAt: new Date().toISOString() } as any } : prev);
        toast.warning("تم حفظ إنهاء اليوم محلياً وستتم المزامنة عند عودة الاتصال");
      } else {
        toast.error(error instanceof Error ? error.message : "تعذّر تسجيل الانصراف");
      }
    }
  };

  const handleUpdateMerchantLocation = async (merchant: Merchant) => {
    if (isPreview) {
      toast.info("هذه معاينة للقراءة فقط");
      return;
    }
    if (!repGps?.isReal) {
      toast.error("لازم GPS حي قبل تحديث موقع المعرض");
      return;
    }
    if (!window.confirm(`تحديث موقع «${merchant.businessName}» إلى موقعك الحالي؟`)) return;
    const payload = { merchantId: Number(merchant.id), gps: gpsPayload(repGps) };
    try {
      const updated = await repApi.updateMerchantLocation(payload);
      setMerchants((prev) =>
        prev.map((m) =>
          m.id === merchant.id
            ? { ...m, latitude: updated.latitude, longitude: updated.longitude }
            : m
        )
      );
      toast.success("تم تحديث موقع المعرض من الميدان ✅");
    } catch (error) {
      if (shouldQueueError(error)) {
        enqueue("merchant_location", payload, makeClientId("merchant-location"));
        refreshQueue();
        toast.warning("لا يوجد اتصال — تم حفظ تحديث الموقع في سجل المزامنة");
      } else {
        toast.error(error instanceof Error ? error.message : "تعذّر تحديث الموقع");
      }
    }
  };

  const openCheckIn = useCallback(
    async (merchant: Merchant) => {
      if (isPreview) {
        toast.info("هذه معاينة للقراءة فقط");
        return;
      }
      if (!repGps?.isReal) {
        toast.error("الـ GPS غير مفعّل — لا يمكن بدء زيارة موثّقة");
        return;
      }
      const clientId = visitClientId(String(merchant.id));
      try {
        await repApi.checkIn({ clientId, merchantId: Number(merchant.id), gps: gpsPayload(repGps) });
        setCheckInClientId(clientId);
        setCheckInMerchant(merchant);
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "تعذّر بدء الزيارة");
      }
    },
    [isPreview, repGps, visitClientId]
  );

  const handleOpenFromHome = (merchant: Merchant) => {
    const existing = merchants.find((m) => m.id === merchant.id) || merchant;
    openCheckIn(existing);
    setActiveBottomTab("route");
  };

  const repCustomFields = customFields.filter((f) => f.showToRep);

  const notifications = useMemo(
    () => buildRepNotifications({ today, queueStats, gps: repGps, cash: cashSummary }),
    // queueItems يُحدّث عند كل تغيير في الطابور؛ getQueueStats يقرأ localStorage مباشرة.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [today, queueItems, repGps, cashSummary]
  );
  const unreadNotifications = notifications.filter((n) => !readNotificationIds.has(n.id)).length;

  const markAllNotificationsRead = () => {
    const ids = notifications.map((n) => n.id);
    markNotificationsRead(ids);
    setReadNotificationIds(new Set([...readNotificationIds, ...ids]));
  };

  return (
    <div
      className={`min-h-screen bg-slate-50 text-slate-900 pb-20 select-none max-w-md mx-auto relative shadow-2xl border-x border-slate-200 ${
        repPrefs.largeText ? "text-[16px]" : ""
      }`}
      dir="rtl"
    >
      {/* 1. Sticky Glass Header */}
      <StickyGlassHeader
        repName={repName}
        totalMerchants={totalMerchants}
        visitedCount={visitedCount}
        onBackToAdmin={onBackToAdmin}
        backLabel={backLabel}
        onLogout={onLogout}
        onOpenSettings={isPreview ? undefined : () => setShowSettings(true)}
        gps={repGps}
        pendingSync={queueStats.pending}
        onOpenSync={() => setShowSyncCenter(true)}
        notificationCount={unreadNotifications}
        onOpenNotifications={() => setShowNotifications(true)}
      />

      {/* 2. Main Content Body Based on Bottom Tab */}
      <main className="px-4 py-3">
        {authResolved && !serverMode && (
          <div className="mb-3 flex items-start gap-2 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              غير متصل بالسيرفر — العرض للقراءة فقط وأي تسجيل مرفوض. {connectionError || "أعد المحاولة لاحقاً"}
            </span>
          </div>
        )}
        {isPreview && (
          <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-bold">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>معاينة للقراءة فقط ببيانات المندوب المحدد — أي زر تسجيل أو تعديل غير مُفعّل.</span>
          </div>
        )}
        {activeBottomTab === "home" && (
          <RepTodayHome
            repName={repName}
            gps={repGps}
            today={today}
            loading={loadingToday || !authResolved}
            onStartDay={handleStartDay}
            onEndDay={() => setShowDaySummary(true)}
            onOpenMerchant={handleOpenFromHome}
            onGoRoute={() => setActiveBottomTab("route")}
            syncStats={queueStats}
            isSyncing={isSyncing}
            onSyncNow={() => void syncQueue()}
            lastGpsAt={lastGpsAt}
            lastPingAt={lastPingAt}
          />
        )}

        {activeBottomTab === "route" && (
          <div className="space-y-3">
            {/* Search & Zone Filters (scrollable for max map/card room) */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-3 shadow-2xs space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="ابحث باسم المعرض أو الشارع أو الهاتف..."
                  className="w-full pl-3 pr-9 py-2 text-xs bg-slate-50 border border-slate-200/80 rounded-xl focus:bg-white focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15 focus:outline-none transition-all placeholder:text-slate-400"
                />
              </div>
              <div className="overflow-x-auto scrollbar-none flex items-center gap-1.5 text-xs whitespace-nowrap">
                {pills.map((pill) => {
                  const isSelected = selectedPill === pill;
                  return (
                    <button
                      key={pill}
                      type="button"
                      onClick={() => setSelectedPill(pill)}
                      className={`px-3 py-1.5 rounded-full font-bold transition-colors flex items-center gap-1 shrink-0 active:scale-95 ${
                        isSelected
                          ? "bg-blue-600 text-white shadow-sm shadow-blue-500/25"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200 border border-slate-200/60"
                      }`}
                    >
                      {pill !== "الكل" && <MapPin className="w-2.5 h-2.5 opacity-70" />}
                      {pill}
                    </button>
                  );
                })}
              </div>
            </div>

            {repGps && !repGps.isReal && repGps.error && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-medium">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{repGps.error} — الترتيب بالأقرب معطّل</span>
              </div>
            )}
            {repGps?.isReal && (
              <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">
                <Navigation className="w-3 h-3" />
                <span>موقعك الحي: ±{repGps.accuracy}م</span>
              </div>
            )}

            {publishedRouteActive && (
              <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 text-[11px] font-bold">
                <Route className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  خط اليوم: {today?.route?.title || "خط السير اليومي"} — الترتيب ده اللي الإدارة اعتمدته ({today?.route?.total} معرض).
                </span>
              </div>
            )}

            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-bold text-slate-700">
                قائمة خط السير ({sortedMerchants.length} معرض
                {publishedRouteActive ? " • بترتيب الإدارة" : repGps?.isReal ? " مرتبة بالأقرب لك" : ""}):
              </span>
              <button
                type="button"
                onClick={() => setIsMapView(!isMapView)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-xl bg-white border border-slate-200 text-xs font-bold text-blue-600 shadow-2xs hover:bg-slate-50"
              >
                {isMapView ? (
                  <>
                    <ListFilter className="w-3.5 h-3.5" />
                    <span>عرض الكروت</span>
                  </>
                ) : (
                  <>
                    <Map className="w-3.5 h-3.5" />
                    <span>عرض الخريطة</span>
                  </>
                )}
              </button>
            </div>

            {isMapView && (
              <div className="h-72 rounded-2xl overflow-hidden border border-slate-200 shadow-xs mb-3">
                <MerchantMap
                  merchants={sortedMerchants.map((item) => item.merchant)}
                  hoveredMerchantId={null}
                  selectedMerchantId={null}
                  onSelectMerchant={(m) => setDetailModalMerchant(m)}
                  onOpenDetails={(m) => setDetailModalMerchant(m)}
                />
              </div>
            )}

            <div className="space-y-3">
              {sortedMerchants.map(({ merchant, distance }, index) => (
                <MerchantRouteCard
                  key={merchant.id}
                  merchant={merchant}
                  distanceMeters={distance}
                  isClosest={!publishedRouteActive && index === 0}
                  isVisitedToday={visitedIds.has(String(merchant.id))}
                  repCustomFields={repCustomFields}
                  onCheckIn={openCheckIn}
                  onOpenDetails={(m) => setDetailModalMerchant(m)}
                />
              ))}

              {sortedMerchants.length === 0 && (
                <div className="p-10 text-center bg-white rounded-3xl border border-slate-200 text-slate-400 text-xs">
                  لا توجد معارض تطابق هذا الفلتر في خط السير.
                </div>
              )}
            </div>
          </div>
        )}

        {activeBottomTab === "custody" && (
          <RepCustodyTab
            repGps={repGps}
            maxCashLimit={repIdentity?.maxCustodyLimit ?? 0}
            readOnly={isPreview}
            previewRepId={previewRepId}
            onQueueChanged={refreshQueue}
          />
        )}

        {activeBottomTab === "orders" && (
          <RepOrdersTab
            repGps={repGps}
            serverMode={serverMode}
            readOnly={isPreview}
            onQueueChanged={refreshQueue}
          />
        )}

        {activeBottomTab === "add_shop" && (
          <AddShopTab
            zones={zones}
            customFields={customFields}
            onAddMerchant={handleAddMerchantFromStreet}
            onCancel={() => setActiveBottomTab("route")}
          />
        )}
      </main>

      {/* 3. Floating Bottom Navigation Bar */}
      <FloatingBottomNav
        activeTab={activeBottomTab}
        onTabChange={(tab) => {
          if (isPreview && tab === "add_shop") {
            toast.info("هذه معاينة للقراءة فقط");
            return;
          }
          setActiveBottomTab(tab);
        }}
        ordersBadgeCount={today?.stats.repOrdersPending ?? today?.stats.orders ?? 0}
      />

      {/* 4. Check-In Sliding Bottom Sheet */}
      <CheckInBottomSheet
        merchant={checkInMerchant}
        customFields={repCustomFields}
        isOpen={Boolean(checkInMerchant)}
        onClose={() => {
          setCheckInMerchant(null);
          setCheckInClientId(undefined);
        }}
        onSaveVisit={handleSaveVisit}
        onGoCustody={() => setActiveBottomTab("custody")}
        onGoOrders={() => setActiveBottomTab("orders")}
        clientId={checkInClientId}
      />

      {/* 5. Merchant Detail Modal */}
      <MerchantDetailModal
        merchant={detailModalMerchant}
        customFields={customFields}
        isOpen={Boolean(detailModalMerchant)}
        onClose={() => setDetailModalMerchant(null)}
        onAddVisit={async (mId, visit) => {
          await handleSaveVisit(mId, visit);
        }}
        onUpdateStatus={(mId, status) => {
          setMerchants((prev) =>
            prev.map((m) => (m.id === mId ? { ...m, status } : m))
          );
          setDetailModalMerchant((curr) => (curr && curr.id === mId ? { ...curr, status } : curr));
        }}
        enableQuickHistory={serverMode}
        repGps={repGps}
        onUpdateLocation={handleUpdateMerchantLocation}
        readOnly={isPreview}
      />

      {/* 6. Rep Self-Service Settings & Full Page Controls */}
      <RepSettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        currentUser={currentUser}
        repIdentity={repIdentity}
        onSaved={(newName) => {
          setRepIdentity((prev) => (prev ? { ...prev, name: newName } : prev));
        }}
        gps={repGps}
        lastGpsAt={lastGpsAt}
        lastPingAt={lastPingAt}
        gpsRefreshing={gpsRefreshing}
        onRetryGps={handleRetryGps}
        prefs={repPrefs}
        onChangePrefs={updateRepPrefs}
        serverMode={serverMode}
        pendingSyncCount={queueStats.pending}
        onRefreshAll={async () => {
          await Promise.allSettled([loadToday(), loadMerchants(), loadCashSummary(), loadZones(), loadCustomFields()]);
          toast.success("تم تحديث كل بيانات الصفحة من السيرفر ✅");
        }}
        onOpenSync={() => setShowSyncCenter(true)}
        onNavigateTab={(tab) => setActiveBottomTab(tab)}
        onLogout={onLogout}
      />

      <RepSyncCenter
        open={showSyncCenter}
        onClose={() => setShowSyncCenter(false)}
        items={queueItems}
        isSyncing={isSyncing}
        onSyncNow={() => void syncQueue()}
        onRetryFailed={() => { retryFailedItems(); refreshQueue(); void syncQueue(); }}
        onClearSynced={() => { clearSyncedItems(); refreshQueue(); }}
      />

      <RepDaySummaryModal
        open={showDaySummary}
        onClose={() => setShowDaySummary(false)}
        onConfirm={handleEndDay}
        today={today}
        queueStats={queueStats}
        cash={cashSummary}
        repName={repName}
      />

      <RepNotificationsSheet
        open={showNotifications}
        onClose={() => setShowNotifications(false)}
        notifications={notifications}
        readIds={readNotificationIds}
        onMarkAllRead={markAllNotificationsRead}
      />
    </div>
  );
};
