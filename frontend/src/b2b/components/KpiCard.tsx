import React from "react";
import { motion } from "framer-motion";
import type { LucideIcon } from "lucide-react";

interface KpiCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: LucideIcon;
  color: "blue" | "emerald" | "amber" | "rose" | "indigo" | "violet";
  trend?: { value: number; label: string };
  isAlert?: boolean;
}

const COLOR_MAP = {
  blue: {
    bg: "bg-blue-50",
    border: "border-blue-100",
    iconBg: "bg-blue-100",
    iconText: "text-blue-600",
    valueText: "text-blue-700",
    accent: "from-blue-500 to-indigo-500",
    trendText: "text-blue-600",
  },
  emerald: {
    bg: "bg-emerald-50",
    border: "border-emerald-100",
    iconBg: "bg-emerald-100",
    iconText: "text-emerald-600",
    valueText: "text-emerald-700",
    accent: "from-emerald-400 to-teal-500",
    trendText: "text-emerald-600",
  },
  amber: {
    bg: "bg-amber-50",
    border: "border-amber-100",
    iconBg: "bg-amber-100",
    iconText: "text-amber-600",
    valueText: "text-amber-700",
    accent: "from-amber-400 to-orange-500",
    trendText: "text-amber-600",
  },
  rose: {
    bg: "bg-rose-50",
    border: "border-rose-100",
    iconBg: "bg-rose-100",
    iconText: "text-rose-600",
    valueText: "text-rose-700",
    accent: "from-rose-400 to-pink-500",
    trendText: "text-rose-600",
  },
  indigo: {
    bg: "bg-indigo-50",
    border: "border-indigo-100",
    iconBg: "bg-indigo-100",
    iconText: "text-indigo-600",
    valueText: "text-indigo-700",
    accent: "from-indigo-400 to-blue-500",
    trendText: "text-indigo-600",
  },
  violet: {
    bg: "bg-violet-50",
    border: "border-violet-100",
    iconBg: "bg-violet-100",
    iconText: "text-violet-600",
    valueText: "text-violet-700",
    accent: "from-violet-400 to-purple-500",
    trendText: "text-violet-600",
  },
};

export const KpiCard: React.FC<KpiCardProps> = ({
  title,
  value,
  subtitle,
  icon: Icon,
  color,
  trend,
  isAlert = false,
}) => {
  const c = COLOR_MAP[color];

  return (
    <motion.div
      initial={{ opacity: 0, y: 12, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.3, ease: [0.34, 1.56, 0.64, 1] }}
      whileHover={{ y: -2, boxShadow: "0 8px 24px -4px rgba(15,23,42,0.1)" }}
      className={`relative bg-white rounded-2xl border p-4 overflow-hidden transition-shadow ${
        isAlert ? "border-amber-300 ring-2 ring-amber-500/15" : `border-slate-200/80 ${c.border}`
      }`}
      dir="rtl"
    >
      {/* Top colour accent strip */}
      <div className={`absolute top-0 right-0 left-0 h-0.5 bg-gradient-to-r ${c.accent}`} />

      <div className="flex items-start justify-between gap-3">
        {/* Text */}
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-500 truncate mb-1">{title}</p>
          <motion.p
            key={String(value)}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className={`text-2xl font-black b2b-tabular-nums ${c.valueText} leading-none`}
          >
            {value}
          </motion.p>
          {subtitle && (
            <p className="text-[11px] text-slate-400 mt-1 font-medium truncate">{subtitle}</p>
          )}
          {trend && (
            <p className={`text-[11px] font-bold mt-1.5 ${c.trendText}`}>
              {trend.value > 0 ? "↑" : "↓"} {Math.abs(trend.value)} {trend.label}
            </p>
          )}
        </div>

        {/* Icon */}
        <div
          className={`w-11 h-11 rounded-xl ${c.iconBg} flex items-center justify-center shrink-0 ${
            isAlert ? "animate-pulse" : ""
          }`}
        >
          <Icon className={`w-5 h-5 ${c.iconText} stroke-[1.75]`} />
        </div>
      </div>

      {isAlert && (
        <div className="mt-2 flex items-center gap-1">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
          <span className="text-[11px] text-amber-700 font-bold">يحتاج مراجعة</span>
        </div>
      )}
    </motion.div>
  );
};
