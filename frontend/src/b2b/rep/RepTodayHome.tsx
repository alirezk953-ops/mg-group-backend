import React, { useEffect, useState } from "react";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  CircleDot,
  Clock3,
  LogIn,
  LogOut,
  MapPin,
  Package,
  Route,
  Store,
  Wallet,
} from "lucide-react";
import type { Merchant } from "../types";
import type { RepToday } from "../services/repApi";

interface RepTodayHomeProps {
  repName: string;
  gps: { isReal: boolean; accuracy: number; error?: string; lat?: number; lng?: number } | null;
  today: RepToday | null;
  loading: boolean;
  onStartDay: () => void;
  onEndDay: () => void;
  onOpenMerchant: (merchant: Merchant) => void;
  onGoRoute: () => void;
  syncStats?: { pending: number; failed: number; lastSyncedAt: string | null };
  isSyncing?: boolean;
  onSyncNow?: () => void;
  lastGpsAt?: string | null;
  lastPingAt?: string | null;
}

const StatCard: React.FC<{
  label: string;
  value: string | number;
  Icon: typeof MapPin;
  tone: string;
}> = ({ label, value, Icon, tone }) => (
  <div className="bg-white rounded-2xl border border-slate-200/90 p-3 shadow-xs">
    <div className={`w-8 h-8 rounded-xl flex items-center justify-center ${tone}`}>
      <Icon className="w-4 h-4" />
    </div>
    <p className="mt-2 text-[10px] font-bold text-slate-500">{label}</p>
    <p className="text-lg font-black text-slate-900 b2b-tabular-nums leading-tight">{value}</p>
  </div>
);

export const RepTodayHome: React.FC<RepTodayHomeProps> = ({
  repName,
  gps,
  today,
  loading,
  onStartDay,
  onEndDay,
  onOpenMerchant,
  onGoRoute,
  syncStats,
  isSyncing,
  onSyncNow,
  lastGpsAt,
  lastPingAt,
}) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const ageLabel = (iso?: string | null) => {
    if (!iso) return "لا توجد إشارة بعد";
    const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
    if (seconds < 60) return `منذ ${seconds} ثانية`;
    const minutes = Math.round(seconds / 60);
    if (minutes < 60) return `منذ ${minutes} دقيقة`;
    return `منذ ${Math.round(minutes / 60)} ساعة`;
  };

  const attendance = today?.attendance ?? null;
  const started = Boolean(attendance?.startAt);
  const finished = Boolean(attendance?.endAt);
  const stats = today?.stats;

  const gpsLabel = gps?.isReal
    ? `موقعك مفعّل (±${gps.accuracy}م)`
    : gps?.error
      ? "GPS غير مفعّل — لن تُحتسب زيارة بموقع غير حقيقي"
      : "جارٍ تحديد موقعك...";

  return (
    <div className="space-y-3" dir="rtl">
      <div className="rounded-3xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white p-5 shadow-lg shadow-blue-600/20">
        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-white/15">
          {today?.date || "يوم العمل"}
        </span>
        <h2 className="text-lg font-black mt-2">صباح الخير، {repName}</h2>
        <p className="text-[11px] text-blue-100 mt-1">
          كل زيارة وتحصيل بتسجّل في السيرفر بوقت وموقع حقيقي.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {finished ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-400/20 border border-emerald-300/40 text-[11px] font-bold">
              <CheckCircle2 className="w-4 h-4" />
              انتهى يومك
            </span>
          ) : started ? (
            <>
              <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-400/20 border border-emerald-300/40 text-[11px] font-bold">
                <CircleDot className="w-4 h-4" />
                بدأت يومك
              </span>
              {today?.dueMerchants?.[0] && (
                <motion.button
                  whileTap={{ scale: 0.96 }}
                  type="button"
                  onClick={() => onOpenMerchant(today.dueMerchants[0])}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-400 text-slate-950 text-[11px] font-black shadow-sm"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  زيارة المعرض التالي
                </motion.button>
              )}
              <motion.button
                whileTap={{ scale: 0.96 }}
                type="button"
                onClick={onEndDay}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white text-blue-700 text-[11px] font-black"
              >
                <LogOut className="w-4 h-4" />
                أنهي يومي
              </motion.button>
            </>
          ) : (
            <motion.button
              whileTap={{ scale: 0.96 }}
              type="button"
              onClick={onStartDay}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-white text-blue-700 text-xs font-black shadow-md"
            >
              <LogIn className="w-4 h-4" />
              ابدأ يومك
            </motion.button>
          )}
        </div>
      </div>

      <div
        className={`flex items-center gap-2 px-3 py-2 rounded-xl text-[11px] font-bold border ${
          gps?.isReal
            ? "bg-emerald-50 border-emerald-200 text-emerald-800"
            : "bg-amber-50 border-amber-200 text-amber-800"
        }`}
      >
        <MapPin className="w-3.5 h-3.5 shrink-0" />
        <span>{gpsLabel}</span>
      </div>

      {(lastGpsAt || lastPingAt) && (
        <div
          className={`px-3 py-2 rounded-xl text-[11px] font-bold border ${
            lastPingAt && now - new Date(lastPingAt).getTime() > 2 * 60_000
              ? "bg-rose-50 border-rose-200 text-rose-800"
              : "bg-slate-50 border-slate-200 text-slate-600"
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>آخر إحداثيات: {ageLabel(lastGpsAt)}</span>
            <span>آخر إرسال للسيرفر: {ageLabel(lastPingAt)}</span>
          </div>
          {lastPingAt && now - new Date(lastPingAt).getTime() > 2 * 60_000 && (
            <span className="block mt-1">التتبع الحي قديم — أعد فتح التطبيق أو تحرك قليلاً لتحديث الإشارة.</span>
          )}
        </div>
      )}

      {(syncStats?.pending || syncStats?.failed) ? (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-[11px] font-bold border bg-amber-50 border-amber-200 text-amber-800">
          <span>
            مزامنة معلقة: {syncStats?.pending || 0} {syncStats?.failed ? `• فشل: ${syncStats.failed}` : ""}
          </span>
          {onSyncNow && (
            <button type="button" onClick={onSyncNow} disabled={isSyncing} className="text-amber-900 underline disabled:opacity-50">
              {isSyncing ? "جارٍ المزامنة..." : "مزامنة الآن"}
            </button>
          )}
        </div>
      ) : null}

      <div
        className={`flex items-center gap-2 px-3 py-2 rounded-xl text-[11px] font-bold border ${
          today?.route
            ? "bg-indigo-50 border-indigo-200 text-indigo-800"
            : "bg-slate-50 border-slate-200 text-slate-600"
        }`}
      >
        <Route className="w-3.5 h-3.5 shrink-0" />
        <span>
          {today?.route
            ? `خط اليوم${today.route.title ? `: ${today.route.title}` : ""} — ${today.route.total} معرض بترتيب الإدارة`
            : "لم ينشر لك خط سير اليوم بعد — المعارض المتاحة للزيارة تظهر أدناه"}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <StatCard label="زيارات اليوم" value={stats?.visits ?? 0} Icon={MapPin} tone="bg-blue-50 text-blue-600" />
        <StatCard label="أوردرات اليوم" value={stats?.orders ?? 0} Icon={Package} tone="bg-emerald-50 text-emerald-600" />
        <StatCard
          label="تحصيل اليوم"
          value={`${Math.round(stats?.collection ?? 0)} ج.م`}
          Icon={Wallet}
          tone="bg-amber-50 text-amber-600"
        />
        <StatCard label="معارض متبقية" value={stats?.pending ?? 0} Icon={Store} tone="bg-indigo-50 text-indigo-600" />
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/90 p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
            <Clock3 className="w-4 h-4 text-blue-600" />
            معارض لازم زيارتها اليوم
          </h3>
          <button
            type="button"
            onClick={onGoRoute}
            className="text-[11px] font-bold text-blue-600 hover:underline"
          >
            كل خط السير
          </button>
        </div>

        {loading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : today?.dueMerchants?.length ? (
          <div className="space-y-2">
            {today.dueMerchants.map((merchant) => (
              <button
                key={merchant.id}
                type="button"
                onClick={() => onOpenMerchant(merchant)}
                className="w-full flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/50 transition-colors text-right"
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-slate-900 truncate">{merchant.businessName}</p>
                  <p className="text-[10px] text-slate-500 truncate">
                    {merchant.zoneName} {merchant.subZoneName ? `• ${merchant.subZoneName}` : ""}
                  </p>
                </div>
                <span className="text-[10px] font-black text-blue-600 shrink-0">زيارة ←</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="py-6 text-center text-[11px] text-slate-400">
            مفيش معارض مستنيّة زيارة اليوم 👍
          </p>
        )}
      </div>
    </div>
  );
};
