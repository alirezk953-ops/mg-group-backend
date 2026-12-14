import React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  LogOut,
  Package,
  MapPin,
  Wallet,
  X,
} from "lucide-react";
import type { RepToday } from "../services/repApi";

interface Props {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  today: RepToday | null;
  queueStats: { pending: number; failed: number; lastSyncedAt: string | null };
  cash: { cashInHand: number; maxCashLimit: number } | null;
  repName: string;
}

const time = (value?: string | null) =>
  value ? new Date(value).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }) : "—";

export const RepDaySummaryModal: React.FC<Props> = ({
  open,
  onClose,
  onConfirm,
  today,
  queueStats,
  cash,
  repName,
}) => {
  if (!open) return null;
  const stats = today?.stats;
  const finished = Boolean(today?.attendance?.endAt);
  const followUps = today?.visits.filter(
    (v) => v.nextVisitAt && new Date(v.nextVisitAt).getTime() > Date.now()
  ).length ?? 0;
  const warnings: string[] = [];
  if ((stats?.pending ?? 0) > 0) warnings.push(`${stats!.pending} معرض لم تُزر بعد`);
  if (queueStats.pending > 0) warnings.push(`${queueStats.pending} عملية تنتظر المزامنة`);
  if (queueStats.failed > 0) warnings.push(`${queueStats.failed} عملية فشلت`);
  if (cash && cash.maxCashLimit > 0 && cash.cashInHand >= cash.maxCashLimit * 0.8) {
    warnings.push(`الكاش ${Math.round(cash.cashInHand)} ج.م قريب من السقف ${Math.round(cash.maxCashLimit)} ج.م`);
  }

  return (
    <div className="fixed inset-0 z-[80] bg-slate-900/60 flex items-center justify-center p-4" dir="rtl">
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl overflow-hidden max-h-[90vh] overflow-y-auto">
        <div className="bg-gradient-to-br from-blue-600 to-indigo-700 text-white p-5 flex items-start justify-between">
          <div>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-white/15">{today?.date || "اليوم"}</span>
            <h3 className="text-lg font-black mt-2">ملخص نهاية اليوم</h3>
            <p className="text-[11px] text-blue-100 mt-1">{repName} — راجع أرقامك قبل الانصراف</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg bg-white/10 hover:bg-white/20">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <SummaryTile label="الزيارات" value={stats?.visits ?? 0} Icon={MapPin} tone="bg-blue-50 text-blue-700" />
            <SummaryTile label="الأوردرات" value={stats?.orders ?? 0} Icon={Package} tone="bg-emerald-50 text-emerald-700" />
            <SummaryTile
              label="التحصيل"
              value={`${Math.round(stats?.collection ?? 0)} ج.م`}
              Icon={Wallet}
              tone="bg-amber-50 text-amber-700"
            />
            <SummaryTile label="متبقّي" value={stats?.pending ?? 0} Icon={CheckCircle2} tone="bg-indigo-50 text-indigo-700" />
          </div>

          <div className="rounded-2xl border border-slate-200 p-3 text-[11px] space-y-2">
            <Row label="بداية اليوم" value={time(today?.attendance?.startAt)} />
            <Row label="الانصراف" value={finished ? time(today?.attendance?.endAt) : "لم يُسجّل بعد"} />
            <Row label="الكاش في الحوزة" value={`${Math.round(cash?.cashInHand ?? 0)} / ${Math.round(cash?.maxCashLimit ?? 0)} ج.م`} />
            <Row label="متابعات مجدولة" value={String(followUps)} />
            <Row label="آخر مزامنة" value={queueStats.lastSyncedAt ? time(queueStats.lastSyncedAt) : "لا توجد"} />
          </div>

          {warnings.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3">
              <p className="text-xs font-black text-amber-900 flex items-center gap-1.5 mb-1.5">
                <AlertTriangle className="w-4 h-4" /> تنبيهات قبل الإنهاء
              </p>
              <ul className="list-disc list-inside text-[11px] text-amber-800 space-y-1">
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {finished ? (
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3 text-center text-xs font-black text-emerald-800 flex items-center justify-center gap-2">
              <CheckCircle2 className="w-4 h-4" /> تم تسجيل انصرافك بالفعل
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void onConfirm()}
              className="w-full py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-2 shadow-lg shadow-blue-600/20"
            >
              <LogOut className="w-4 h-4" /> تأكيد إنهاء اليوم
            </button>
          )}
          {warnings.length > 0 && !finished && (
            <p className="text-center text-[10px] text-slate-500">
              سيُسجّل الانصراف في السيرفر بوقت وموقع حقيقيين حتى مع وجود تنبيهات.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

const SummaryTile: React.FC<{
  label: string;
  value: string | number;
  Icon: typeof MapPin;
  tone: string;
}> = ({ label, value, Icon, tone }) => (
  <div className="rounded-2xl border border-slate-200 p-3">
    <div className={`w-7 h-7 rounded-lg flex items-center justify-center ${tone}`}>
      <Icon className="w-3.5 h-3.5" />
    </div>
    <p className="text-[10px] text-slate-500 mt-2 font-bold">{label}</p>
    <p className="text-base font-black text-slate-900 b2b-tabular-nums">{value}</p>
  </div>
);

const Row: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-center justify-between gap-2">
    <span className="text-slate-500">{label}</span>
    <span className="font-black text-slate-900 flex items-center gap-1">
      <Clock3 className="w-3 h-3 text-slate-400" /> {value}
    </span>
  </div>
);
