import React from "react";
import { motion } from "framer-motion";
import { Bell, Navigation2, ArrowRight, CheckCircle2, LogOut, RefreshCw, Settings } from "lucide-react";

interface StickyGlassHeaderProps {
  repName: string;
  totalMerchants: number;
  visitedCount: number;
  onBackToAdmin?: () => void;
  backLabel?: string;
  onLogout?: () => void;
  onOpenSettings?: () => void;
  gps?: { isReal: boolean; accuracy: number; error?: string } | null;
  pendingSync?: number;
  onOpenSync?: () => void;
  notificationCount?: number;
  onOpenNotifications?: () => void;
}

export const StickyGlassHeader: React.FC<StickyGlassHeaderProps> = ({
  repName,
  totalMerchants,
  visitedCount,
  onBackToAdmin,
  backLabel = "العودة للإدارة",
  onLogout,
  onOpenSettings,
  gps,
  pendingSync = 0,
  onOpenSync,
  notificationCount = 0,
  onOpenNotifications,
}) => {
  const progressPercent =
    totalMerchants > 0 ? Math.round((visitedCount / totalMerchants) * 100) : 0;

  // Rep avatar initials
  const initials = repName
    .split(" ")
    .slice(0, 2)
    .map((n) => n[0])
    .join("");

  return (
    <header
      className="sticky top-0 z-40 bg-white/92 backdrop-blur-xl border-b border-slate-200/60"
      style={{ boxShadow: "0 1px 12px rgba(15,23,42,0.07)" }}
      dir="rtl"
    >
      {/* ── Top Bar: Rep info + GPS ── */}
      <div className="px-4 pt-3 pb-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {onBackToAdmin && (
            <button
              type="button"
              onClick={onBackToAdmin}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors active:scale-95 shrink-0"
              title={backLabel}
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          )}

          {/* Avatar circle */}
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shadow-md shadow-blue-500/25 shrink-0">
            <span className="text-white font-black text-sm leading-none">{initials}</span>
          </div>

          <div className="leading-tight">
            <span className="font-black text-slate-900 text-sm block">{repName}</span>
            <span className="text-[11px] text-slate-400 font-medium">مندوب ميداني • B2B</span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Live GPS — النقر يفتح إعدادات الـ GPS والتحكم بالصفحة */}
          <button
            type="button"
            onClick={onOpenSettings}
            disabled={!onOpenSettings}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full shadow-xs border transition-transform active:scale-95 ${
              gps?.isReal
                ? "bg-emerald-50 border-emerald-200/80 text-emerald-800"
                : gps?.error
                  ? "bg-amber-50 border-amber-200 text-amber-800"
                  : "bg-slate-100 border-slate-200 text-slate-500"
            }`}
            title={gps?.error || (gps?.isReal ? `دقة ±${gps.accuracy}م — اضغط للتحكم` : "اضغط لتشغيل/فحص GPS")}
          >
            <Navigation2 className="w-3.5 h-3.5" />
            <span className="text-[11px] font-black">
              {gps?.isReal ? `GPS ±${gps.accuracy}م` : gps?.error ? "GPS مغلق" : "GPS..."}
            </span>
          </button>
          {onOpenNotifications && (
            <button
              type="button"
              onClick={onOpenNotifications}
              className="relative p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors active:scale-95"
              title="التنبيهات"
            >
              <Bell className="w-4 h-4" />
              {notificationCount > 0 && (
                <span className="absolute -top-1 -left-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">
                  {notificationCount}
                </span>
              )}
            </button>
          )}
          {onOpenSync && (
            <button
              type="button"
              onClick={onOpenSync}
              className="relative p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors active:scale-95"
              title="سجل المزامنة"
            >
              <RefreshCw className="w-4 h-4" />
              {pendingSync > 0 && <span className="absolute -top-1 -left-1 min-w-[16px] h-4 px-1 rounded-full bg-amber-500 text-white text-[9px] font-black flex items-center justify-center">{pendingSync}</span>}
            </button>
          )}
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors active:scale-95"
              title="إعدادات الملف الشخصي"
            >
              <Settings className="w-4 h-4" />
            </button>
          )}
          {onLogout && !onOpenSettings && (
            <button
              type="button"
              onClick={onLogout}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 transition-colors active:scale-95"
              title="تسجيل الخروج / تغيير الحساب"
            >
              <LogOut className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* ── Daily Progress Bar ── */}
      <div className="px-4 pb-2.5">
        <div className="flex items-center justify-between mb-1">
          <span className="text-[11px] text-slate-600 flex items-center gap-1.5 font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            تمت زيارة{" "}
            <strong className="text-slate-900 b2b-tabular-nums font-black">{visitedCount}</strong>
            {" "}من{" "}
            <strong className="text-slate-900 b2b-tabular-nums font-black">{totalMerchants}</strong>
            {" "}معرض
          </span>
          <span className="text-[11px] font-black text-blue-600 b2b-tabular-nums">{progressPercent}%</span>
        </div>

        <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${progressPercent}%` }}
            transition={{ duration: 1.1, ease: [0.34, 1.56, 0.64, 1] }}
            className="h-full rounded-full relative overflow-hidden"
            style={{ background: "linear-gradient(90deg, #2563EB 0%, #10B981 100%)" }}
          >
            {/* Shimmer sweep */}
            <div
              className="absolute inset-0"
              style={{
                background:
                  "linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.35) 50%, transparent 100%)",
                animation: "b2b-shimmer 2s ease-in-out infinite",
              }}
            />
          </motion.div>
        </div>
      </div>
    </header>
  );
};
