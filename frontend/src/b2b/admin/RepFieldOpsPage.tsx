import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { MapContainer, Marker, Popup, TileLayer, useMap, useMapEvents } from "react-leaflet";
import L from "leaflet";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Crosshair,
  MapPinned,
  Maximize2,
  Minus,
  Navigation,
  Package,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Store,
  Users,
  Wallet,
} from "lucide-react";
import {
  repAdminApi,
  type AdminRepOrder,
  type AdminZone,
  type RouteMerchantOption,
  type TrackingResponse,
} from "../services/repAdminApi";
import "../styles/b2b.css";

type SubTab = "distribution" | "tracking" | "orders";

function pin(color: string, label: string) {
  return L.divIcon({
    className: "b2b-leaflet-marker",
    html: `<div style="width:30px;height:30px;border-radius:9999px;background:${color};color:#fff;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;font:bold 12px sans-serif">${label}</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -14],
  });
}

/** يضبط الخريطة مرة واحدة على النقاط المتاحة، وبعدها القرار للمستخدم. */
const FitPoints: React.FC<{ points: Array<[number, number]> }> = ({ points }) => {
  const map = useMap();
  const fittedRef = useRef(false);
  const key = points.map((p) => p.join(",")).join("|");
  useEffect(() => {
    if (!key || fittedRef.current) return;
    const coords = key.split("|").map((pair) => pair.split(",").map(Number) as [number, number]);
    if (coords.length === 1) map.setView(coords[0], 13);
    else map.fitBounds(L.latLngBounds(coords), { padding: [40, 40] });
    fittedRef.current = true;
  }, [key, map]);
  return null;
};

/** يعرّف الصفحة بمثيل الخريطة عشان أزرار التكبير/التصغير وعرض الكل تشتغل. */
const MapBridge: React.FC<{ onReady: (map: L.Map) => void }> = ({ onReady }) => {
  const map = useMap();
  useEffect(() => {
    onReady(map);
  }, [map, onReady]);
  return null;
};

/** النقر على الخريطة يحوّل الموقع لمعرض مختار بدل التخمين. */
const MapClickToPick: React.FC<{
  enabled: boolean;
  onPick: (lat: number, lng: number) => void;
}> = ({ enabled, onPick }) => {
  const map = useMapEvents({
    click(event: L.LeafletMouseEvent) {
      if (enabled) onPick(event.latlng.lat, event.latlng.lng);
    },
  });
  useEffect(() => {
    const container = map.getContainer();
    container.style.cursor = enabled ? "crosshair" : "";
    return () => {
      container.style.cursor = "";
    };
  }, [enabled, map]);
  return null;
};

const timeLabel = (value: string | null) =>
  value
    ? new Date(value).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })
    : "لا يوجد";

const OUTCOME_LABEL: Record<string, string> = {
  ORDER_PLACED: "أوردر",
  INTERESTED: "مهتم",
  SHOP_CLOSED: "مغلق",
  NOT_INTERESTED: "غير مهتم",
  FOLLOW_UP: "متابعة",
};

export function RepFieldOpsPage() {
  const [subTab, setSubTab] = useState<SubTab>("distribution");

  return (
    <div dir="rtl" className="space-y-6 pb-12 font-sans">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
            <MapPinned className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-black text-white">توزيع المعارض والتتبع المباشر للمناديب</h1>
            <p className="text-slate-400 text-xs mt-0.5">
              حدد موقع كل معرض، وزّعه على المندوب، وتابع مكانه وشغله اليومي من السيرفر فقط.
            </p>
          </div>
        </div>
        <div className="flex gap-1.5 bg-slate-950/70 p-1.5 rounded-2xl border border-slate-800">
          <button
            type="button"
            onClick={() => setSubTab("distribution")}
            className={`px-4 py-2.5 rounded-xl text-xs font-black transition-all ${
              subTab === "distribution" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Store className="w-4 h-4 inline-block ml-1.5" />
            توزيع المعارض والمناطق
          </button>
          <button
            type="button"
            onClick={() => setSubTab("tracking")}
            className={`px-4 py-2.5 rounded-xl text-xs font-black transition-all ${
              subTab === "tracking" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Radio className="w-4 h-4 inline-block ml-1.5" />
            التتبع المباشر
          </button>
          <button
            type="button"
            onClick={() => setSubTab("orders")}
            className={`px-4 py-2.5 rounded-xl text-xs font-black transition-all ${
              subTab === "orders" ? "bg-amber-600 text-white" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Package className="w-4 h-4 inline-block ml-1.5" />
            أوردرات المندوبين
          </button>
        </div>
      </div>

      {subTab === "distribution" ? (
        <DistributionPanel />
      ) : subTab === "tracking" ? (
        <TrackingPanel />
      ) : (
        <RepOrdersAdminPanel />
      )}
    </div>
  );
}

/* ─────────────────────────── 1) التوزيع والموقع ─────────────────────────── */

function DistributionPanel() {
  const [zones, setZones] = useState<AdminZone[]>([]);
  const [reps, setReps] = useState<Array<{ id: number; name: string }>>([]);
  const [merchants, setMerchants] = useState<RouteMerchantOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [zoneId, setZoneId] = useState<number | "">("");
  const [subZoneId, setSubZoneId] = useState<number | "">("");
  const [zoneRepId, setZoneRepId] = useState<number | "">("");
  const [onlyUnassigned, setOnlyUnassigned] = useState(true);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkRepId, setBulkRepId] = useState<number | "">("");
  const [gpsDraft, setGpsDraft] = useState<Record<number, { lat: string; lng: string }>>({});
  const [mapTargetId, setMapTargetId] = useState<number | null>(null);
  const [mapInstance, setMapInstance] = useState<L.Map | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [zRes, rRes, mRes] = await Promise.all([
        repAdminApi.zones(),
        repAdminApi.reps(),
        repAdminApi.routeMerchants("", 500),
      ]);
      setZones(zRes);
      setReps(rRes);
      setMerchants(mRes);
      if (!zoneId && zRes.length) setZoneId(zRes[0].id);
      if (!zoneRepId && rRes.length) setZoneRepId(rRes[0].id);
      if (!bulkRepId && rRes.length) setBulkRepId(rRes[0].id);
    } catch (err: any) {
      toast.error(err?.message || "فشل تحميل بيانات التوزيع");
    } finally {
      setLoading(false);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load();
  }, [load]);

  const activeZone = zones.find((z) => z.id === Number(zoneId)) || null;

  const filtered = useMemo(() => {
    const zoneName = activeZone?.name.toLowerCase() || "";
    return merchants.filter((m) => {
      if (zoneName && !m.zoneName?.toLowerCase().includes(zoneName)) return false;
      if (!search.trim()) return true;
      return [m.businessName, m.phone, m.address, m.assignedRepName]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(search.trim().toLowerCase());
    });
  }, [merchants, search, activeZone]);

  const draftFor = useCallback(
    (m: RouteMerchantOption) => {
      const saved = gpsDraft[m.id];
      if (saved) return saved;
      return {
        lat: m.latitude !== null && m.latitude !== undefined ? String(m.latitude) : "",
        lng: m.longitude !== null && m.longitude !== undefined ? String(m.longitude) : "",
      };
    },
    [gpsDraft]
  );

  const markerRows = useMemo(
    () =>
      filtered.map((merchant) => {
        const draft = draftFor(merchant);
        const lat = draft.lat.trim() === "" ? Number.NaN : Number(draft.lat);
        const lng = draft.lng.trim() === "" ? Number.NaN : Number(draft.lng);
        const point =
          Number.isFinite(lat) && Number.isFinite(lng) ? ([lat, lng] as [number, number]) : null;
        return { merchant, point };
      }),
    [filtered, draftFor]
  );

  const mapPoints = useMemo(
    () => markerRows.map((row) => row.point).filter((p): p is [number, number] => p !== null),
    [markerRows]
  );

  const mapTarget = mapTargetId !== null ? merchants.find((m) => m.id === mapTargetId) || null : null;

  const fitAllPoints = () => {
    if (!mapPoints.length || !mapInstance) {
      toast.info("لا توجد مواقع GPS محفوظة بعد");
      return;
    }
    mapInstance.stop();
    mapInstance.fitBounds(L.latLngBounds(mapPoints), { padding: [40, 40] });
  };

  const focusMerchant = (merchant: RouteMerchantOption) => {
    setMapTargetId(merchant.id);
    const draft = draftFor(merchant);
    const lat = Number(draft.lat);
    const lng = Number(draft.lng);
    if (draft.lat.trim() && draft.lng.trim() && Number.isFinite(lat) && Number.isFinite(lng)) {
      mapInstance?.stop();
      mapInstance?.flyTo([lat, lng], 15, { duration: 0.7 });
    } else {
      toast.info("المعرض مالوش موقع محفوظ — اضغط على الخريطة لتحديده");
    }
  };

  const pickOnMap = (lat: number, lng: number) => {
    if (mapTargetId === null) {
      toast.info("اختار معرض من الجدول واضغط «خريطة» الأول");
      return;
    }
    setGpsDraft((prev) => ({
      ...prev,
      [mapTargetId]: { lat: lat.toFixed(6), lng: lng.toFixed(6) },
    }));
    toast.info("تم تحديد الدبوس على الخريطة — راجع الإحداثيات واضغط حفظ");
  };

  const dragMarker = (merchant: RouteMerchantOption, latlng: L.LatLng) => {
    setMapTargetId(merchant.id);
    setGpsDraft((prev) => ({
      ...prev,
      [merchant.id]: { lat: latlng.lat.toFixed(6), lng: latlng.lng.toFixed(6) },
    }));
    toast.info("تم تحريك الدبوس — اضغط حفظ لتثبيت الموقع");
  };

  const toggle = (id: number) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const saveGps = async (m: RouteMerchantOption) => {
    const draft = draftFor(m);
    if (!draft.lat.trim() && !draft.lng.trim()) {
      // زر "مسح الموقع" يستدعي هذه الدالة بـ clear=true بشكل صريح.
      return;
    }
    setBusy(true);
    try {
      await repAdminApi.setMerchantGps(m.id, Number(draft.lat), Number(draft.lng));
      toast.success(`تم حفظ موقع ${m.businessName}`);
      await load();
    } catch (err: any) {
      toast.error(err?.message || "فشل حفظ الموقع");
    } finally {
      setBusy(false);
    }
  };

  const clearGps = async (m: RouteMerchantOption) => {
    setBusy(true);
    try {
      await repAdminApi.setMerchantGps(m.id, null, null);
      toast.success("تم مسح الموقع");
      await load();
    } catch (err: any) {
      toast.error(err?.message || "فشل مسح الموقع");
    } finally {
      setBusy(false);
    }
  };

  const assignSelected = async (repId: number | null) => {
    if (selected.size === 0) return toast.error("اختر معارض أولاً");
    setBusy(true);
    try {
      const res = await repAdminApi.assignMerchants([...selected], repId);
      toast.success(`تم إسناد ${res.updated} معرض ${repId === null ? "بدون مندوب" : "للمندوب"}`);
      setSelected(new Set());
      await load();
    } catch (err: any) {
      toast.error(err?.message || "فشل الإسناد");
    } finally {
      setBusy(false);
    }
  };

  const assignZone = async () => {
    if (!zoneId) return toast.error("اختر المنطقة أولاً");
    setBusy(true);
    try {
      const res = await repAdminApi.assignZone({
        zoneId: Number(zoneId),
        subZoneId: subZoneId === "" ? null : Number(subZoneId),
        repId: zoneRepId === "" ? null : Number(zoneRepId),
        onlyUnassigned,
      });
      toast.success(`تم توزيع ${res.updated} معرض على المندوب`);
      await load();
    } catch (err: any) {
      toast.error(err?.message || "فشل توزيع المنطقة");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* بطاقة المنطقة وسحب الموقع على الخريطة */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-1 bg-white border border-slate-200 rounded-3xl p-5 space-y-4 shadow-xs">
          <h2 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <MapPinned className="w-4 h-4 text-indigo-600" />
            توزيع منطقة كاملة على مندوب
          </h2>
          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">المنطقة</label>
            <select
              value={zoneId}
              onChange={(e) => {
                setZoneId(e.target.value ? Number(e.target.value) : "");
                setSubZoneId("");
              }}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
            >
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name} — {z.city}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">منطقة فرعية (اختياري)</label>
            <select
              value={subZoneId}
              onChange={(e) => setSubZoneId(e.target.value ? Number(e.target.value) : "")}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
            >
              <option value="">كل المنطقة الفرعية</option>
              {(activeZone?.subZones || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] font-bold text-slate-600 block mb-1">المندوب</label>
            <select
              value={zoneRepId}
              onChange={(e) => setZoneRepId(e.target.value ? Number(e.target.value) : "")}
              className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
            >
              <option value="">بدون مندوب (إلغاء الإسناد)</option>
              {reps.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-[11px] font-bold text-slate-700">
            <input
              type="checkbox"
              checked={onlyUnassigned}
              onChange={(e) => setOnlyUnassigned(e.target.checked)}
              className="accent-indigo-600"
            />
            غير المعيّنة فقط (لا تلمس معارض لها مندوب بالفعل)
          </label>
          {zones.length === 0 && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-[11px] text-amber-800 leading-relaxed">
              لا توجد مناطق مسجّلة في السيرفر بعد. استخدم جدول المعارض أدناه لتحديد المعارض وإسنادها للمندوب،
              أو أضف المناطق من تبويب «التجار والمناطق» أولاً.
            </div>
          )}
          <button
            type="button"
            disabled={busy || !zoneId}
            onClick={assignZone}
            className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black disabled:opacity-50"
          >
            توزيع المنطقة الآن
          </button>
          {activeZone && (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-[11px] text-slate-600 space-y-1">
              <div>معارض المنطقة: <b>{activeZone.merchantCount}</b></div>
              <div>لها موقع GPS: <b className="text-emerald-700">{activeZone.gpsCount}</b></div>
              <div>بدون مندوب: <b className="text-amber-700">{activeZone.unassignedCount}</b></div>
              <div>
                مركز المنطقة (من إحداثيات معارضها):{" "}
                <b dir="ltr" className="font-mono">
                  {activeZone.center
                    ? `${activeZone.center.lat.toFixed(5)}, ${activeZone.center.lng.toFixed(5)}`
                    : "غير محسوب — أضف موقع معرض أولاً"}
                </b>
              </div>
            </div>
          )}
        </div>

        <div className="lg:col-span-2 relative h-[420px] bg-slate-100 rounded-3xl overflow-hidden border border-slate-200">
          <MapContainer
            center={[26.8, 30.8]}
            zoom={7}
            zoomControl={false}
            scrollWheelZoom
            className="b2b-map-container h-full w-full"
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>'
              url="https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png"
            />
            <MapBridge onReady={setMapInstance} />
            <FitPoints points={mapPoints} />
            <MapClickToPick enabled={mapTargetId !== null} onPick={pickOnMap} />
            {markerRows.map(({ merchant: m, point }) =>
              point ? (
                <Marker
                  key={m.id}
                  position={point}
                  draggable={mapTargetId === m.id}
                  eventHandlers={{
                    dragend: (event: L.DragEndEvent) =>
                      dragMarker(m, (event.target as L.Marker).getLatLng()),
                    click: () => setMapTargetId(m.id),
                  }}
                  icon={pin(
                    mapTargetId === m.id ? "#dc2626" : m.assignedRepId ? "#4f46e5" : "#f59e0b",
                    mapTargetId === m.id ? "◉" : m.assignedRepId ? "م" : "؟"
                  )}
                >
                  <Popup className="b2b-popup">
                    <div className="text-right text-xs p-2 min-w-40 space-y-1">
                      <b>{m.businessName}</b>
                      <div className="text-slate-500">
                        {m.assignedRepName || "بدون مندوب"} — {m.zoneName || "بدون منطقة"}
                      </div>
                      <div className="text-slate-400" dir="ltr">
                        {point[0].toFixed(5)}, {point[1].toFixed(5)}
                      </div>
                      <button
                        type="button"
                        onClick={() => focusMerchant(m)}
                        className="mt-1 px-2 py-1 rounded-lg bg-indigo-600 text-white text-[10px] font-bold"
                      >
                        تعديل الموقع على الخريطة
                      </button>
                    </div>
                  </Popup>
                </Marker>
              ) : null
            )}
          </MapContainer>

          <div className="absolute top-3 right-3 z-[500] flex items-center gap-1.5 rounded-xl bg-white/95 border border-slate-200 p-1.5 shadow-lg">
            <button
              type="button"
              onClick={fitAllPoints}
              className="px-2.5 py-1.5 rounded-lg text-[10px] font-black text-slate-700 hover:bg-slate-100 flex items-center gap-1"
              title="عرض كل النقاط"
            >
              <Maximize2 className="w-3.5 h-3.5" /> عرض الكل
            </button>
            <button
              type="button"
              onClick={() => {
                mapInstance?.stop();
                mapInstance?.zoomIn();
              }}
              className="w-7 h-7 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center"
              title="تكبير"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                mapInstance?.stop();
                mapInstance?.zoomOut();
              }}
              className="w-7 h-7 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center"
              title="تصغير"
            >
              <Minus className="w-4 h-4" />
            </button>
          </div>

          <div className="absolute bottom-3 right-3 left-3 z-[500] rounded-xl bg-white/95 border border-slate-200 px-3 py-2 shadow-lg text-[11px] text-slate-700 flex items-center justify-between gap-2">
            {mapTarget ? (
              <span>
                تحديد موقع: <b className="text-rose-600">{mapTarget.businessName}</b> — اضغط على الخريطة
                أو اسحب الدبوس الأحمر، ثم اضغط حفظ.
              </span>
            ) : (
              <span className="flex items-center gap-1.5">
                <Crosshair className="w-3.5 h-3.5 text-indigo-600" />
                اختار معرض من الجدول واضغط «خريطة» عشان تحدد موقعه بنفسك.
              </span>
            )}
            {mapTarget && (
              <button
                type="button"
                onClick={() => setMapTargetId(null)}
                className="shrink-0 px-2 py-1 rounded-lg bg-slate-100 text-slate-600 text-[10px] font-bold"
              >
                إلغاء التحديد
              </button>
            )}
          </div>
        </div>
      </div>

      {/* جدول المعارض */}
      <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-xs space-y-4">
        <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
          <div className="relative w-full md:max-w-sm">
            <Search className="w-4 h-4 absolute right-3 top-3 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث باسم المعرض أو التليفون..."
              className="w-full bg-slate-50 border border-slate-200 rounded-xl pr-9 pl-3 py-2 text-xs"
            />
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-bold text-slate-600">إسناد المحدد ({selected.size}):</span>
            <select
              value={bulkRepId}
              onChange={(e) => setBulkRepId(e.target.value ? Number(e.target.value) : "")}
              className="bg-slate-50 border border-slate-200 rounded-xl px-2 py-2 text-xs font-bold"
            >
              <option value="">بدون مندوب</option>
              {reps.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy || selected.size === 0}
              onClick={() => assignSelected(bulkRepId === "" ? null : Number(bulkRepId))}
              className="px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold disabled:opacity-50"
            >
              إسناد المحدد
            </button>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-xs text-slate-500">جارٍ التحميل...</div>
        ) : filtered.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">لا يوجد معارض مطابقة.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-[11px] min-w-[900px]">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-bold">
                  <th className="py-2 px-2">#</th>
                  <th className="py-2 px-2">المعرض</th>
                  <th className="py-2 px-2">المنطقة</th>
                  <th className="py-2 px-2">المندوب الحالي</th>
                  <th className="py-2 px-2">موقع النزول (GPS)</th>
                  <th className="py-2 px-2 text-center">تعديل الموقع</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((m) => {
                  const draft = draftFor(m);
                  return (
                    <tr
                      key={m.id}
                      className={mapTargetId === m.id ? "bg-rose-50/50" : "hover:bg-slate-50/70"}
                    >
                      <td className="py-2 px-2">
                        <input
                          type="checkbox"
                          checked={selected.has(m.id)}
                          onChange={() => toggle(m.id)}
                          className="accent-indigo-600"
                        />
                      </td>
                      <td className="py-2 px-2 font-bold text-slate-800">{m.businessName}</td>
                      <td className="py-2 px-2 text-slate-500">{m.zoneName || "—"}</td>
                      <td className="py-2 px-2">
                        {m.assignedRepId ? (
                          <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold">
                            {m.assignedRepName || `#${m.assignedRepId}`}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-700 border border-amber-200 font-bold">
                            غير معيّن
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-2" dir="ltr">
                        {draft.lat.trim() && draft.lng.trim() ? (
                          <div className="flex flex-col gap-0.5">
                            <span className="font-mono text-emerald-700">
                              {draft.lat}, {draft.lng}
                            </span>
                            {gpsDraft[m.id] && (
                              <span className="font-sans text-[9px] text-amber-600">مسودة — اضغط حفظ</span>
                            )}
                          </div>
                        ) : (
                          <span className="font-sans text-rose-600">الموقع غير مسجّل</span>
                        )}
                      </td>
                      <td className="py-2 px-2">
                        <div className="flex flex-col gap-1">
                          <button
                            type="button"
                            onClick={() => focusMerchant(m)}
                            className={`self-start px-2 py-1 rounded-lg text-[10px] font-bold flex items-center gap-1 ${
                              mapTargetId === m.id
                                ? "bg-rose-600 text-white"
                                : "bg-indigo-50 text-indigo-700 border border-indigo-200"
                            }`}
                            title="عرض المعرض على الخريطة وتحديد موقعه"
                          >
                            <Crosshair className="w-3 h-3" />
                            {mapTargetId === m.id ? "محدد على الخريطة" : "خريطة"}
                          </button>
                          <div className="flex items-center gap-1" dir="ltr">
                          <input
                            value={draft.lat}
                            onChange={(e) =>
                              setGpsDraft((p) => ({ ...p, [m.id]: { ...draft, lat: e.target.value } }))
                            }
                            placeholder="lat"
                            className="w-24 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-mono"
                          />
                          <input
                            value={draft.lng}
                            onChange={(e) =>
                              setGpsDraft((p) => ({ ...p, [m.id]: { ...draft, lng: e.target.value } }))
                            }
                            placeholder="lng"
                            className="w-24 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 font-mono"
                          />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => saveGps(m)}
                            className="px-2 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                            title="حفظ الموقع"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => clearGps(m)}
                            className="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 font-bold"
                            title="مسح الموقع"
                          >
                            مسح
                          </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ─────────────────────────── 2) التتبع المباشر ──────────────────────────── */

function TrackingPanel() {
  const [data, setData] = useState<TrackingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [auto, setAuto] = useState(true);

  const load = useCallback(async () => {
    try {
      setData(await repAdminApi.tracking());
    } catch (err: any) {
      toast.error(err?.message || "فشل جلب التتبع المباشر");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    if (!auto) return;
    const timer = window.setInterval(load, 15000);
    return () => window.clearInterval(timer);
  }, [load, auto]);

  const reps = data?.reps || [];
  const points = useMemo(
    () =>
      reps
        .filter((r) => r.gps)
        .map((r) => [r.gps!.lat, r.gps!.lng] as [number, number]),
    [reps]
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: "منديبين في الميدان الآن", value: data?.totals.online ?? 0, icon: Radio, color: "text-emerald-500" },
          { label: "زيارات اليوم", value: data?.totals.visits ?? 0, icon: Users, color: "text-indigo-500" },
          { label: "أوردرات اليوم", value: data?.totals.orders ?? 0, icon: Package, color: "text-violet-500" },
          { label: "تحصيل اليوم (ج.م)", value: (data?.totals.collection ?? 0).toLocaleString(), icon: Wallet, color: "text-amber-500" },
        ].map((k) => (
          <div key={k.label} className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500">
              <span>{k.label}</span>
              <k.icon className={`w-4 h-4 ${k.color}`} />
            </div>
            <div className="text-xl font-black text-slate-900 mt-1">{k.value}</div>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between bg-white border border-slate-200 rounded-2xl px-4 py-3 shadow-xs">
        <div className="text-[11px] text-slate-600 flex items-center gap-2">
          <Clock className="w-4 h-4 text-slate-400" />
          آخر تحديث من السيرفر: <b dir="ltr">{data ? timeLabel(data.serverTime) : "—"}</b>
          <span className="text-slate-400">({data?.date})</span>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-600">
            <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="accent-emerald-600" />
            تحديث كل 15 ثانية
          </label>
          <button
            type="button"
            onClick={load}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            تحديث
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="h-[460px] bg-slate-100 rounded-3xl overflow-hidden border border-slate-200">
          {points.length === 0 ? (
            <div className="h-full flex items-center justify-center text-center text-xs text-slate-500 p-8">
              لم يرسل أي مندوب موقعه بعد. الموقع يظهر تلقائياً عندما يفتح المندوب تطبيقه ويسمح بالـ GPS.
            </div>
          ) : (
            <MapContainer
              center={[26.8, 30.8]}
              zoom={6}
              scrollWheelZoom
              className="b2b-map-container h-full w-full"
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>'
                url="https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png"
              />
              <FitPoints points={points} />
              {reps.filter((r) => r.gps).map((r) => (
                <Marker
                  key={r.id}
                  position={[r.gps!.lat, r.gps!.lng]}
                  icon={pin(r.gps!.isOnline ? "#059669" : "#64748b", r.name.charAt(0))}
                >
                  <Popup className="b2b-popup">
                    <div className="text-right text-xs p-2 min-w-48 space-y-1">
                      <b>{r.name}</b>
                      <div className="text-slate-500">{r.gps!.isOnline ? "متصل الآن" : "آخر موقع مسجّل"}</div>
                      <div>زيارات اليوم: {r.today.visits} — أوردرات: {r.today.orders}</div>
                      <div>الكاش في الحوزة: {r.today.cashInHand.toLocaleString()} ج.م</div>
                      {r.lastVisit && <div>آخر زيارة: {r.lastVisit.merchantName}</div>}
                    </div>
                  </Popup>
                </Marker>
              ))}
            </MapContainer>
          )}
        </div>

        <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-xs overflow-x-auto">
          <h2 className="text-sm font-black text-slate-900 mb-4 flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-600" />
            حالة كل مندوب اليوم
          </h2>
          {reps.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">لا يوجد مناديب مسجّلون.</div>
          ) : (
            <table className="w-full text-right text-[11px] min-w-[560px]">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-bold">
                  <th className="py-2 px-1">المندوب</th>
                  <th className="py-2 px-1">الموقع / آخر ظهور</th>
                  <th className="py-2 px-1">اليوم</th>
                  <th className="py-2 px-1">آخر نشاط</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reps.map((r) => (
                  <tr key={r.id} className="align-top">
                    <td className="py-2.5 px-1">
                      <div className="font-bold text-slate-800">{r.name}</div>
                      <div className="text-slate-400" dir="ltr">@{r.username}</div>
                      {r.custody && (
                        <div className="mt-1 text-[10px] text-indigo-600 font-bold">
                          عهدة #{r.custody.id} — {r.custody.totalValue.toLocaleString()} ج.م
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-1">
                      {r.gps ? (
                        <>
                          <div className={`font-bold ${r.gps.isOnline ? "text-emerald-600" : "text-slate-500"}`}>
                            {r.gps.isOnline ? "متصل الآن" : "آخر موقع"}
                          </div>
                          <div className="text-slate-500" dir="ltr">
                            {r.gps.lat.toFixed(4)}, {r.gps.lng.toFixed(4)}
                          </div>
                          <div className="text-slate-400">الساعة {timeLabel(r.gps.timestamp)}</div>
                          {r.gps.timestamp &&
                            Date.now() - new Date(r.gps.timestamp).getTime() > 5 * 60_000 && (
                              <div className="mt-1 text-[10px] font-bold text-rose-600 flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" />
                                إشارة GPS قديمة — اطلب من المندوب إعادة فتح التطبيق
                              </div>
                            )}
                          <a
                            href={`https://maps.google.com/?q=${r.gps.lat},${r.gps.lng}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-indigo-600 font-bold flex items-center gap-1 mt-1"
                          >
                            <Navigation className="w-3 h-3" /> فتح الخريطة
                          </a>
                        </>
                      ) : (
                        <span className="text-rose-600">لم يرسل موقعاً بعد</span>
                      )}
                    </td>
                    <td className="py-2.5 px-1">
                      <div>زيارات: <b>{r.today.visits}</b></div>
                      <div>أوردرات: <b>{r.today.orders}</b></div>
                      <div>تحصيل: <b>{r.today.collection.toLocaleString()}</b></div>
                      {r.today.pending !== null && <div>متبقّي خط: <b>{r.today.pending}</b></div>}
                    </td>
                    <td className="py-2.5 px-1">
                      {r.lastVisit ? (
                        <>
                          <div className="font-bold text-slate-700">{r.lastVisit.merchantName}</div>
                          <div className="text-slate-500">{OUTCOME_LABEL[r.lastVisit.outcome] || r.lastVisit.outcome}</div>
                          <div className="text-slate-400">{timeLabel(r.lastVisit.visitedAt)}</div>
                          {r.lastVisit.gpsVerified && (
                            <div className="text-emerald-600 text-[10px] font-bold">GPS موثّق</div>
                          )}
                        </>
                      ) : (
                        <span className="text-slate-400">لا زيارات اليوم</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─────────────────────────── 3) أوردرات المندوبين ─────────────────────────── */

function RepOrdersAdminPanel() {
  const [orders, setOrders] = useState<AdminRepOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setOrders(await repAdminApi.repOrders(statusFilter || undefined));
    } catch (err: any) {
      toast.error(err?.message || "فشل تحميل أوردرات المناديب");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleStatus = async (order: AdminRepOrder) => {
    const next = order.status === "COMPLETED" ? "PENDING" : "COMPLETED";
    setBusyId(order.id);
    try {
      await repAdminApi.updateRepOrderStatus(order.id, next);
      toast.success(next === "COMPLETED" ? "تم إغلاق الأوردر كمكتمل ✅" : "تمت إعادة الأوردر لقيد التسليم");
      await load();
    } catch (err: any) {
      toast.error(err?.message || "تعذر تحديث حالة الأوردر");
    } finally {
      setBusyId(null);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter((o) =>
      [o.merchant.businessName, o.merchant.phone, o.rep.name, o.itemsText, String(o.id)]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [orders, search]);

  return (
    <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-black text-slate-900">أوردرات المندوبين المسجلة من الميدان</h2>
          <p className="text-xs text-slate-500">متابعة وتحديث حالة تسليم وتحصيل طلبيات الميدان</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="بحث بالمعرض أو المندوب..."
              className="pr-8 pl-3 py-1.5 rounded-xl border border-slate-200 text-xs bg-slate-50"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold bg-white"
          >
            <option value="">كل الحالات</option>
            <option value="PENDING">قيد التسليم</option>
            <option value="COMPLETED">مكتمل</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            تحديث
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-400">
          {loading ? "جارٍ التحميل..." : "لا توجد أوردرات ميدانية مطابقة."}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2.5 px-2">#</th>
                <th className="py-2.5 px-2">المعرض</th>
                <th className="py-2.5 px-2">المندوب</th>
                <th className="py-2.5 px-2">الأصناف</th>
                <th className="py-2.5 px-2">القيمة</th>
                <th className="py-2.5 px-2">التاريخ</th>
                <th className="py-2.5 px-2">الحالة</th>
                <th className="py-2.5 px-2">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((o) => {
                const done = o.status === "COMPLETED";
                return (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-2 font-mono text-slate-500">#{o.id}</td>
                    <td className="py-2.5 px-2">
                      <div className="font-bold text-slate-900">{o.merchant.businessName}</div>
                      <div className="text-[11px] text-slate-400">{o.merchant.phone}</div>
                    </td>
                    <td className="py-2.5 px-2 font-bold text-slate-700">{o.rep.name}</td>
                    <td className="py-2.5 px-2 text-slate-600 max-w-xs">{o.itemsText || "—"}</td>
                    <td className="py-2.5 px-2 font-black text-slate-900">
                      {o.amount.toLocaleString("ar-EG")} ج.م
                    </td>
                    <td className="py-2.5 px-2 text-slate-500">
                      <div>{o.orderDate}</div>
                      <div className="text-[10px]">{timeLabel(o.createdAt)}</div>
                    </td>
                    <td className="py-2.5 px-2">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black ${
                          done ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {done ? "مكتمل" : "قيد التسليم"}
                      </span>
                    </td>
                    <td className="py-2.5 px-2">
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() => void toggleStatus(o)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold text-white disabled:opacity-50 ${
                          done ? "bg-slate-600 hover:bg-slate-700" : "bg-emerald-600 hover:bg-emerald-700"
                        }`}
                      >
                        {done ? "إعادة للقيد" : "تأكيد الاكتمال"}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
