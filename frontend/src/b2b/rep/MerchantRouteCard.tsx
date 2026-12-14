import React, { useState } from "react";
import { motion } from "framer-motion";
import type { Merchant, CustomFieldDefinition } from "../types";
import { formatDistance } from "./repUtils";
import {
  Navigation2,
  Phone,
  MessageCircle,
  ClipboardCheck,
  MapPin,
  Star,
  CheckCircle2,
  ChevronLeft,
  Clock,
} from "lucide-react";

interface MerchantRouteCardProps {
  merchant: Merchant;
  distanceMeters: number;
  isClosest: boolean;
  isVisitedToday?: boolean;
  repCustomFields: CustomFieldDefinition[];
  onCheckIn: (merchant: Merchant) => void;
  onOpenDetails: (merchant: Merchant) => void;
}

function formatArabicVisitDate(raw?: string): string {
  if (!raw) return "";
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleDateString("ar-EG", { month: "short", day: "numeric" });
}

export const MerchantRouteCard: React.FC<MerchantRouteCardProps> = ({
  merchant,
  distanceMeters,
  isClosest,
  isVisitedToday: isVisitedTodayProp,
  repCustomFields,
  onCheckIn,
  onOpenDetails,
}) => {
  const [isHovered, setIsHovered] = useState(false);

  const getGoogleMapsUrl = (lat: number, lng: number) =>
    `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

  const getWhatsAppLink = (phone: string) => {
    const clean = phone.replace(/[^0-9]/g, "");
    const formatted =
      clean.startsWith("01") && clean.length === 11 ? "2" + clean : clean;
    return `https://wa.me/${formatted}`;
  };

  const isVisitedToday =
    isVisitedTodayProp ?? merchant.visits.some((v) => v.timestamp.includes("اليوم"));

  type StatusKey = "ACTIVE" | "FOLLOW_UP" | "WHATSAPP_LEAD" | "INACTIVE" | "NEW";

  const statusConfig: Record<
    StatusKey,
    {
      label: string;
      dot: string;
      textColor: string;
      badgeBg: string;
    }
  > = {
    ACTIVE: {
      label: "نشط",
      dot: "bg-emerald-500",
      textColor: "text-emerald-700",
      badgeBg: "bg-emerald-50 border-emerald-200",
    },
    FOLLOW_UP: {
      label: "متابعة",
      dot: "bg-amber-500",
      textColor: "text-amber-700",
      badgeBg: "bg-amber-50 border-amber-200",
    },
    WHATSAPP_LEAD: {
      label: "واتساب",
      dot: "bg-blue-500",
      textColor: "text-blue-700",
      badgeBg: "bg-blue-50 border-blue-200",
    },
    INACTIVE: {
      label: "غير نشط",
      dot: "bg-slate-400",
      textColor: "text-slate-600",
      badgeBg: "bg-slate-50 border-slate-200",
    },
    NEW: {
      label: "جديد",
      dot: "bg-indigo-500",
      textColor: "text-indigo-700",
      badgeBg: "bg-indigo-50 border-indigo-200",
    },
  };

  const sc = statusConfig[merchant.status as StatusKey] ?? statusConfig.INACTIVE;

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 16, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.95 }}
      transition={{ duration: 0.28, ease: [0.34, 1.56, 0.64, 1] }}
      onHoverStart={() => setIsHovered(true)}
      onHoverEnd={() => setIsHovered(false)}
      style={{
        boxShadow: isHovered
          ? "0 10px 32px -5px rgba(37,99,235,0.14), 0 4px 10px -3px rgba(15,23,42,0.08)"
          : "0 1px 4px rgba(15,23,42,0.06)",
        transition: "box-shadow 0.25s ease",
      }}
      className={`relative bg-white rounded-2xl border overflow-hidden ${
        isVisitedToday
          ? "border-emerald-200/80"
          : isClosest
          ? "border-blue-300 ring-2 ring-blue-500/10"
          : "border-slate-200/70 hover:border-slate-300/80"
      }`}
      dir="rtl"
    >
      {/* Top colour strip */}
      {isClosest && !isVisitedToday && (
        <div className="h-[3px] w-full bg-gradient-to-r from-blue-500 to-indigo-500" />
      )}
      {isVisitedToday && (
        <div className="h-[3px] w-full bg-gradient-to-r from-emerald-400 to-teal-500" />
      )}

      <div className="p-4">
        {/* ── Row 1: Distance badges + Status pill ── */}
        <div className="flex items-start justify-between gap-2 mb-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-black b2b-tabular-nums border ${
                isClosest
                  ? "bg-blue-600 text-white border-blue-600 shadow-sm shadow-blue-500/30"
                  : "bg-blue-50 text-blue-700 border-blue-200"
              }`}
            >
              <MapPin className="w-3 h-3" />
              {formatDistance(distanceMeters)}
            </span>

            {isClosest && (
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-black bg-amber-400 text-amber-900">
                <Star className="w-2.5 h-2.5" />
                الأقرب ليك
              </span>
            )}

            {isVisitedToday && (
              <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                <CheckCircle2 className="w-2.5 h-2.5 text-emerald-600" />
                تمت الزيارة
              </span>
            )}
          </div>

          {/* Status badge */}
          <div
            className={`flex items-center gap-1 px-2 py-1 rounded-full border text-[11px] font-bold shrink-0 ${sc.badgeBg} ${sc.textColor}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${sc.dot}`} />
            {sc.label}
          </div>
        </div>

        {/* ── Row 2: Business Info ── */}
        <div
          className="mb-3 cursor-pointer select-none"
          onClick={() => onOpenDetails(merchant)}
        >
          <h3
            className={`text-base font-black leading-snug mb-0.5 transition-colors ${
              isVisitedToday
                ? "text-slate-400 line-through decoration-slate-300"
                : "text-slate-900 hover:text-blue-600"
            }`}
          >
            {merchant.businessName}
          </h3>

          <p className="text-xs text-slate-500 flex items-center gap-1 font-medium">
            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
            {merchant.zoneName} • {merchant.subZoneName}
          </p>

          <p className="text-xs text-slate-400 mt-0.5 truncate">
            صاحب المحل:{" "}
            <span className="text-slate-600 font-semibold">{merchant.ownerName}</span>
            {merchant.lastVisitDate && (
              <span className="mr-2 text-slate-400 inline-flex items-center gap-0.5">
                <Clock className="w-2.5 h-2.5" />
                {" "}آخر زيارة: {formatArabicVisitDate(merchant.lastVisitDate)}
              </span>
            )}
          </p>

          {/* Custom field capsules */}
          {repCustomFields.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap mt-2">
              {repCustomFields.map((field) => {
                const val = merchant.customFieldValues?.[field.key];
                if (val === undefined || val === "") return null;
                return (
                  <span
                    key={field.id}
                    className="inline-flex items-center px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-slate-100 text-slate-700 border border-slate-200/60 b2b-tabular-nums"
                  >
                    <span className="text-slate-400 ml-1">{field.label}:</span>
                    {String(val)}
                  </span>
                );
              })}
            </div>
          )}
        </div>

        {/* ── Row 3: Action Buttons (thumb zone) ── */}
        <div className="flex items-center gap-2 pt-3 border-t border-slate-100">
          {/* Primary Navigate */}
          {merchant.latitude !== null && merchant.longitude !== null ? (
            <a
              href={getGoogleMapsUrl(merchant.latitude, merchant.longitude)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold text-xs shadow-sm shadow-blue-500/25 active:scale-98 transition-all"
            >
              <Navigation2 className="w-3.5 h-3.5 stroke-[2.2]" />
              انطلق بالخريطة
            </a>
          ) : (
            <span className="flex-1 flex items-center justify-center py-2.5 rounded-xl bg-slate-100 text-slate-500 font-bold text-xs">
              الموقع غير مسجّل للمعرض
            </span>
          )}

          {/* Call */}
          <a
            href={`tel:${merchant.phone}`}
            className="w-10 h-10 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center active:scale-95 transition-all"
            title="اتصال مباشر"
          >
            <Phone className="w-4 h-4 text-slate-600 stroke-[1.75]" />
          </a>

          {/* WhatsApp */}
          <a
            href={getWhatsAppLink(merchant.whatsappPhone || merchant.phone)}
            target="_blank"
            rel="noopener noreferrer"
            className="w-10 h-10 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 flex items-center justify-center active:scale-95 transition-all"
            title="واتساب"
          >
            <MessageCircle className="w-4 h-4 text-emerald-600 stroke-[1.75]" />
          </a>

          {/* Check-in */}
          <motion.button
            type="button"
            whileTap={{ scale: 0.9 }}
            onClick={() => onCheckIn(merchant)}
            className={`flex items-center gap-1 py-2.5 px-3.5 rounded-xl font-bold text-xs shadow-xs active:scale-98 transition-all ${
              isVisitedToday
                ? "bg-emerald-600 text-white hover:bg-emerald-700"
                : "bg-slate-900 text-white hover:bg-slate-800"
            }`}
          >
            <ClipboardCheck className="w-3.5 h-3.5 stroke-[2]" />
            {isVisitedToday ? "تحديث" : "تسجيل"}
            <ChevronLeft className="w-3 h-3 opacity-60" />
          </motion.button>
        </div>
      </div>
    </motion.div>
  );
};
