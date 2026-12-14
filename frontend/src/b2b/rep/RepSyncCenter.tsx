import React from "react";
import { AlertTriangle, CheckCircle2, Clock3, RefreshCw, Trash2, WifiOff } from "lucide-react";
import type { OfflineQueueItem } from "./repOfflineQueue";

interface Props {
  open: boolean;
  onClose: () => void;
  items: OfflineQueueItem[];
  isSyncing: boolean;
  onSyncNow: () => void;
  onRetryFailed: () => void;
  onClearSynced: () => void;
}

const typeLabel: Record<string, string> = {
  visit: "زيارة",
  order: "أوردر",
  attendance_start: "بدء اليوم",
  attendance_end: "إنهاء اليوم",
  cash_handover: "توريد نقدية",
  merchant_location: "تحديث موقع معرض",
};

export const RepSyncCenter: React.FC<Props> = ({ open, onClose, items, isSyncing, onSyncNow, onRetryFailed, onClearSynced }) => {
  if (!open) return null;
  const pending = items.filter((i) => i.status === "pending" || i.status === "syncing").length;
  const failed = items.filter((i) => i.status === "failed").length;
  return (
    <div className="fixed inset-0 z-[70] bg-slate-900/50 flex items-end justify-center p-3" dir="rtl">
      <div className="w-full max-w-md bg-white rounded-3xl p-4 max-h-[85vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">سجل المزامنة</h3>
            <p className="text-[11px] text-slate-500">العمليات المحفوظة محلياً تُرسل تلقائياً عند عودة الاتصال</p>
          </div>
          <button type="button" onClick={onClose} className="text-xs font-bold text-slate-500">إغلاق</button>
        </div>

        <div className="grid grid-cols-3 gap-2 mb-3">
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-2 text-center"><div className="text-lg font-black text-amber-700">{pending}</div><div className="text-[10px] text-amber-700">معلق</div></div>
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-2 text-center"><div className="text-lg font-black text-rose-700">{failed}</div><div className="text-[10px] text-rose-700">فشل</div></div>
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2 text-center"><div className="text-lg font-black text-emerald-700">{items.filter(i=>i.status==="synced").length}</div><div className="text-[10px] text-emerald-700">تمت</div></div>
        </div>

        <div className="flex gap-2 mb-3">
          <button type="button" onClick={onSyncNow} disabled={isSyncing} className="flex-1 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold disabled:opacity-50 inline-flex items-center justify-center gap-1"><RefreshCw className={`w-3.5 h-3.5 ${isSyncing?"animate-spin":""}`} />{isSyncing?"جارٍ المزامنة":"مزامنة الآن"}</button>
          <button type="button" onClick={onRetryFailed} className="px-3 py-2 rounded-xl bg-amber-100 text-amber-800 text-xs font-bold">إعادة الفشل</button>
          <button type="button" onClick={onClearSynced} className="px-3 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold"><Trash2 className="w-3.5 h-3.5" /></button>
        </div>

        <div className="space-y-2">
          {items.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">لا توجد عمليات في السجل</div>
          ) : items.slice(0, 50).map((item) => (
            <div key={item.id} className="rounded-xl border border-slate-200 p-3 bg-slate-50/60">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                  {item.status === "synced" ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : item.status === "failed" ? <AlertTriangle className="w-4 h-4 text-rose-500" /> : item.status === "syncing" ? <RefreshCw className="w-4 h-4 text-blue-500 animate-spin" /> : <Clock3 className="w-4 h-4 text-amber-500" />}
                  {typeLabel[item.type] || item.type}
                </div>
                <span className="text-[10px] text-slate-400">{new Date(item.createdAt).toLocaleString("ar-EG")}</span>
              </div>
              <div className="text-[10px] text-slate-500 mt-1">محاولات: {item.attempts} {item.error ? `• ${item.error}` : ""}</div>
              {!navigator.onLine && item.status !== "synced" && <div className="text-[10px] text-amber-700 mt-1 inline-flex items-center gap-1"><WifiOff className="w-3 h-3" />بانتظار الاتصال</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};