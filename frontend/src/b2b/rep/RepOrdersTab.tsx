import React, { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  Package,
  Search,
  Plus,
  CheckCircle2,
  Clock,
  Phone,
  X,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import {
  repApi,
  makeClientId,
  type RepOrdersResponse,
  type RepOrderRecord,
  type GpsPayload,
} from "../services/repApi";
import { enqueue, makeOrderOptimistic, shouldQueueError } from "./repOfflineQueue";

interface RepGps {
  lat: number;
  lng: number;
  accuracy: number;
  isReal: boolean;
}

interface RepOrdersTabProps {
  repGps: RepGps | null;
  serverMode: boolean;
  readOnly?: boolean;
  onQueueChanged?: () => void;
}

interface EligibleMerchant {
  merchantId: number;
  visitId: number;
  label: string;
}

const gpsPayload = (gps: RepGps | null): GpsPayload =>
  gps?.isReal
    ? {
        latitude: gps.lat,
        longitude: gps.lng,
        accuracy: gps.accuracy,
        timestamp: new Date().toISOString(),
      }
    : {};

/** أوردرات الميدان: كل القراءة والكتابة من السيرفر. لا توجد أرقام أو حالات محلية. */
export const RepOrdersTab: React.FC<RepOrdersTabProps> = ({ repGps, serverMode, readOnly = false, onQueueChanged }) => {
  const [data, setData] = useState<RepOrdersResponse | null>(null);
  const [eligible, setEligible] = useState<EligibleMerchant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filterStatus, setFilterStatus] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedKey, setSelectedKey] = useState("");
  const [orderAmount, setOrderAmount] = useState("");
  const [itemsNote, setItemsNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [orderClientId, setOrderClientId] = useState(() => makeClientId("order"));
  const [optimisticOrders, setOptimisticOrders] = useState<RepOrderRecord[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [orders, today] = await Promise.all([repApi.orders(), repApi.today()]);
      setData(orders);
      const names = new Map<number, string>();
      // أسماء المعارض من زيارات اليوم؛ الأوردر نفسه لازم مرتبط بزيارة موثقة.
      today.visits.forEach((v) => {
        if (v.merchantServerId && v.merchantName) names.set(v.merchantServerId, v.merchantName);
      });
      setEligible(
        today.visits
          .filter((v) => v.gpsVerified && v.merchantServerId)
          .map((v) => ({
            merchantId: v.merchantServerId,
            visitId: Number(v.id),
            label: names.get(v.merchantServerId) || `معرض #${v.merchantServerId}`,
          }))
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "تعذّر تحميل الأوردرات";
      setError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (serverMode) void load();
    else setLoading(false);
  }, [serverMode, load]);

  const serverOrders = data?.orders ?? [];
  const serverClientIds = new Set(serverOrders.map((o) => o.clientId));
  // بعد المزامنة يظهر الأوردر من السيرفر؛ نخفي النسخة المحلية حتى ما يتكررش في القائمة.
  const orders = [...serverOrders, ...optimisticOrders.filter((o) => !serverClientIds.has(o.clientId))];
  const stats = data?.stats ?? {
    pending: 0,
    collected: 0,
    collection: 0,
    cashInHand: 0,
    maxCashLimit: 0,
  };

  const filtered = useMemo(
    () =>
      orders.filter((o) => {
        const q = search.trim().toLowerCase();
        const matchSearch =
          !q ||
          [o.merchantName, o.merchantPhone, o.subZone, o.id].filter(Boolean).join(" ").toLowerCase().includes(q);
        if (!matchSearch) return false;
        if (filterStatus === "PENDING" && o.status !== "PENDING_DELIVERY") return false;
        if (filterStatus === "COLLECTED" && o.status !== "COLLECTED") return false;
        return true;
      }),
    [orders, search, filterStatus]
  );

  const openCreateModal = () => {
    setOrderClientId(makeClientId("order"));
    setOrderAmount("");
    setItemsNote("");
    setShowCreateModal(true);
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) {
      toast.info("هذه معاينة للقراءة فقط");
      return;
    }
    if (!serverMode) {
      toast.error("لا يوجد اتصال بالسيرفر — لم يُنشأ أي أوردر");
      return;
    }
    if (!repGps?.isReal) {
      toast.error("لازم تسمح بالـ GPS قبل تسجيل أوردر");
      return;
    }
    const chosen = eligible.find((m) => String(m.merchantId) === selectedKey);
    const amount = Number(orderAmount);
    if (!chosen || !Number.isFinite(amount) || amount <= 0) {
      toast.error("اختر معرضاً بزيارة موثّقة وأدخل مبلغاً صحيحاً");
      return;
    }

    const clientId = orderClientId || makeClientId("order");
    const payload = {
      clientId,
      merchantId: chosen.merchantId,
      visitId: chosen.visitId,
      amount,
      itemsText: itemsNote.trim() || undefined,
      gps: gpsPayload(repGps),
    };

    setSaving(true);
    try {
      await repApi.createOrder(payload);
      toast.success("تم تسجيل الأوردر في السيرفر ✅");
      setShowCreateModal(false);
      setOrderAmount("");
      setItemsNote("");
      await load();
    } catch (err) {
      if (shouldQueueError(err)) {
        enqueue("order", payload, clientId);
        setOptimisticOrders((prev) => [
          makeOrderOptimistic({ ...payload, merchantName: chosen.label }),
          ...prev.filter((o) => o.clientId !== clientId),
        ]);
        onQueueChanged?.();
        toast.warning("لا يوجد اتصال — الأوردر في سجل المزامنة وسيُرسل تلقائياً");
        setShowCreateModal(false);
        setOrderAmount("");
        setItemsNote("");
      } else {
        toast.error(err instanceof Error ? err.message : "تعذّر تسجيل الأوردر");
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-4 pb-28 max-w-lg mx-auto space-y-4" dir="rtl">
      {!serverMode && (
        <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-semibold">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>بدون سيرفر لا تُعرض ولا تُنشأ أوردرات — لا يوجد وضع تجريبي.</span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white rounded-3xl border border-slate-200/90 p-4 shadow-2xs">
          <span className="text-[11px] text-slate-500 font-semibold block">طلبيات قيد التسليم</span>
          <div className="text-2xl font-extrabold text-amber-600 mt-1 b2b-tabular-nums">
            {stats.pending} طلبية
          </div>
          <span className="text-[10px] text-slate-400 mt-0.5 block">مسجّلة في السيرفر اليوم</span>
        </div>
        <div className="bg-white rounded-3xl border border-slate-200/90 p-4 shadow-2xs">
          <span className="text-[11px] text-slate-500 font-semibold block">تحصيل اليوم (من العهدة)</span>
          <div className="text-2xl font-extrabold text-emerald-600 mt-1 b2b-tabular-nums">
            {stats.collection.toLocaleString("ar-EG")} <span className="text-xs">ج.م</span>
          </div>
          <span className="text-[10px] text-slate-400 mt-0.5 block">
            الكاش في الحوزة: {stats.cashInHand.toLocaleString("ar-EG")} / {stats.maxCashLimit.toLocaleString("ar-EG")}
          </span>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/90 p-3 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث بالمعرض أو رقم الأوردر..."
              className="w-full pl-3 pr-8 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-hidden"
            />
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            title="تحديث من السيرفر"
            className="p-2 rounded-xl border border-slate-200 text-slate-500 hover:bg-slate-50 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            disabled={readOnly || !serverMode || eligible.length === 0}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-bold text-xs shadow-xs shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            أوردر جديد
          </button>
        </div>

        <div className="flex items-center gap-1.5 text-xs pt-1 border-t border-slate-100">
          {[
            { id: "ALL", label: `الكل (${orders.length})` },
            { id: "PENDING", label: `قيد التسليم (${stats.pending})` },
            { id: "COLLECTED", label: `مكتمل (${orders.length - stats.pending})` },
          ].map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setFilterStatus(pill.id)}
              className={`px-3 py-1 rounded-lg font-bold transition-colors ${
                filterStatus === pill.id
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
          {error}
        </div>
      )}

      <div className="space-y-3">
        {filtered.map((order) => {
          const isCollected = order.status === "COLLECTED";
          return (
            <div
              key={order.id}
              className={`bg-white rounded-2xl border p-4 shadow-2xs space-y-3 transition-all ${
                isCollected ? "border-emerald-200 bg-emerald-50/10" : "border-slate-200/90"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-400">#{order.id}</span>
                    <span className="text-[11px] px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-medium">
                      {order.subZone || "—"}
                    </span>
                  </div>
                  <h4 className="text-sm font-extrabold text-slate-900 mt-1">{order.merchantName}</h4>
                </div>
                <div className="text-left shrink-0">
                  <span className="text-[10px] text-slate-400 block font-medium">المبلغ</span>
                  <span className="text-base font-extrabold text-slate-900 b2b-tabular-nums">
                    {order.totalAmount.toLocaleString("ar-EG")} ج.م
                  </span>
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs text-slate-600">
                <p className="line-clamp-2">{order.itemsText || "بدون تفاصيل أصناف"}</p>
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-slate-100 gap-2">
                <span className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  {order.time}
                </span>
                <div className="flex items-center gap-2">
                  <a
                    href={`tel:${order.merchantPhone}`}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
                    title="اتصال بالتاجر"
                  >
                    <Phone className="w-3.5 h-3.5" />
                  </a>
                  <span
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold ${
                      isCollected ? "bg-emerald-600 text-white" : "bg-amber-500 text-white"
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {isCollected ? "مكتمل ✓" : "قيد التسليم"}
                  </span>
                </div>
              </div>
            </div>
          );
        })}

        {filtered.length === 0 && !loading && (
          <div className="p-8 text-center bg-white rounded-2xl border border-slate-200 text-slate-400 text-xs">
            لا توجد أوردرات مسجّلة اليوم.
          </div>
        )}
      </div>

      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white rounded-3xl p-5 shadow-2xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                <Package className="w-4 h-4 text-blue-600" />
                تسجيل أوردر جديد في السيرفر
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateOrder} className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">المعرض (بزيارة موثّقة اليوم)</label>
                <select
                  required
                  value={selectedKey}
                  onChange={(e) => setSelectedKey(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-200 bg-white"
                >
                  <option value="">اختر المعرض</option>
                  {eligible.map((m) => (
                    <option key={`${m.visitId}-${m.merchantId}`} value={m.merchantId}>
                      {m.label}
                    </option>
                  ))}
                </select>
                {eligible.length === 0 && (
                  <p className="text-[11px] text-rose-600 mt-1">سجّل زيارة بموقع موثّق أولاً.</p>
                )}
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">إجمالي قيمة الطلبية (ج.م)</label>
                <input
                  type="number"
                  required
                  min="1"
                  value={orderAmount}
                  onChange={(e) => setOrderAmount(e.target.value)}
                  placeholder="مثال: 22000"
                  className="w-full p-2.5 rounded-xl border border-slate-200 font-mono font-bold"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">تفاصيل البضاعة والأصناف</label>
                <textarea
                  rows={3}
                  value={itemsNote}
                  onChange={(e) => setItemsNote(e.target.value)}
                  placeholder="مثال: 10 خلاط تورنيدو + 4 دفاية زيت..."
                  className="w-full p-2.5 rounded-xl border border-slate-200"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 font-bold"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-bold"
                >
                  {saving ? "جارٍ الحفظ..." : "حفظ في السيرفر"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
