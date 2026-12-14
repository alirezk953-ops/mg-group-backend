import React, { useEffect, useState } from "react";
import { Clock3, Package, RefreshCw, MapPin } from "lucide-react";
import { repApi, type MerchantHistory } from "../services/repApi";

interface Props {
  merchantId: string | number;
  enabled?: boolean;
}

/** سجل سريع للعميل داخل تفاصيل المعرض: آخر زيارات وأوردرات هذا المندوب فقط. */
export const RepQuickHistory: React.FC<Props> = ({ merchantId, enabled = false }) => {
  const [data, setData] = useState<MerchantHistory | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = React.useCallback(async () => {
    if (!enabled) return;
    setLoading(true);
    setError("");
    try {
      setData(await repApi.merchantHistory(merchantId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر تحميل سجل العميل");
    } finally {
      setLoading(false);
    }
  }, [enabled, merchantId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!enabled) return null;

  return (
    <section className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-3 space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="text-xs font-black text-indigo-900 flex items-center gap-1.5">
          <RefreshCw className="w-3.5 h-3.5" /> سجل سريع للعميل
        </h4>
        <button type="button" onClick={() => void load()} className="text-[10px] font-bold text-indigo-700">
          تحديث
        </button>
      </div>

      {loading ? (
        <div className="h-20 rounded-xl bg-white/70 animate-pulse" />
      ) : error ? (
        <p className="text-[11px] text-rose-700">{error}</p>
      ) : data ? (
        <>
          <div className="grid grid-cols-3 gap-2 text-center">
            <MiniStat label="زيارات" value={data.summary.totalVisits} />
            <MiniStat label="أوردرات" value={data.summary.totalOrders} />
            <MiniStat label="قيمة الأوردرات" value={`${Math.round(data.summary.totalOrderValue)} ج.م`} />
          </div>
          {data.merchant.notes && (
            <p className="text-[11px] text-slate-600 bg-white/70 rounded-lg p-2">ملاحظة: {data.merchant.notes}</p>
          )}
          {data.summary.nextVisitAt && (
            <p className="text-[11px] font-bold text-amber-800 flex items-center gap-1.5">
              <Clock3 className="w-3.5 h-3.5" /> المتابعة القادمة:{" "}
              {new Date(data.summary.nextVisitAt).toLocaleDateString("ar-EG")}
            </p>
          )}
          <div className="space-y-1.5">
            {data.visits.slice(0, 3).map((v) => (
              <div key={v.id} className="flex items-center justify-between gap-2 bg-white rounded-lg px-2.5 py-1.5 text-[11px]">
                <span className="flex items-center gap-1.5 text-slate-700">
                  <MapPin className="w-3 h-3 text-blue-500" />
                  {new Date(v.visitedAt).toLocaleDateString("ar-EG")}
                  {v.photoUrl && (
                    <a href={v.photoUrl} target="_blank" rel="noreferrer" className="text-blue-600 underline">
                      إثبات
                    </a>
                  )}
                </span>
                <span className="font-bold text-slate-900">{outcomeLabel(v.outcome)}</span>
              </div>
            ))}
            {data.orders.slice(0, 3).map((o) => (
              <div key={o.id} className="flex items-center justify-between gap-2 bg-white rounded-lg px-2.5 py-1.5 text-[11px]">
                <span className="flex items-center gap-1.5 text-slate-700">
                  <Package className="w-3 h-3 text-emerald-500" />
                  أوردر {o.id}
                </span>
                <span className="font-bold text-slate-900">{o.amount} ج.م</span>
              </div>
            ))}
            {data.visits.length === 0 && data.orders.length === 0 && (
              <p className="text-[11px] text-slate-500 py-2 text-center">لا يوجد سجل سابق لهذا العميل.</p>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
};

function MiniStat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl bg-white border border-indigo-100 p-2">
      <p className="text-[10px] text-slate-500">{label}</p>
      <p className="text-xs font-black text-slate-900 b2b-tabular-nums">{value}</p>
    </div>
  );
}

function outcomeLabel(outcome: string) {
  const labels: Record<string, string> = {
    ORDER_PLACED: "أوردر",
    INTERESTED: "مهتم",
    FOLLOW_UP: "متابعة",
    SHOP_CLOSED: "مقفول",
    NOT_INTERESTED: "غير مهتم",
  };
  return labels[outcome] || outcome;
}
