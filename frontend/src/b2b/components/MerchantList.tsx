import React from "react";
import { motion } from "framer-motion";
import type { Merchant } from "../types";
import {
  Building2,
  MapPin,
  Clock,
  Phone,
  MessageCircle,
  Edit3,
  History,
  ChevronLeft,
  MessageSquare,
  TrendingUp,
  Trash2,
} from "lucide-react";

interface MerchantListProps {
  merchants: Merchant[];
  hoveredMerchantId: string | null;
  selectedMerchantId: string | null;
  onHoverMerchant: (id: string | null) => void;
  onSelectMerchant: (merchant: Merchant) => void;
  onOpenDetails: (merchant: Merchant) => void;
  onEditMerchant: (merchant: Merchant) => void;
  onDeleteMerchant: (merchant: Merchant) => void;
}

type StatusKey = "ACTIVE" | "FOLLOW_UP" | "CLOSED" | "WHATSAPP_LEAD" | "INACTIVE" | "NEW";

const STATUS_CONFIG: Record<
  StatusKey,
  { label: string; dot: string; badge: string; text: string }
> = {
  ACTIVE: {
    label: "تاجر نشط",
    dot: "bg-emerald-500",
    badge: "bg-emerald-50 border-emerald-200",
    text: "text-emerald-700",
  },
  FOLLOW_UP: {
    label: "يحتاج متابعة",
    dot: "bg-amber-500",
    badge: "bg-amber-50 border-amber-200",
    text: "text-amber-700",
  },
  WHATSAPP_LEAD: {
    label: "وارد واتساب",
    dot: "bg-blue-500 animate-pulse",
    badge: "bg-amber-50 border-amber-300",
    text: "text-amber-800",
  },
  CLOSED: {
    label: "مغلق",
    dot: "bg-slate-400",
    badge: "bg-slate-100 border-slate-200",
    text: "text-slate-600",
  },
  INACTIVE: {
    label: "غير نشط",
    dot: "bg-slate-400",
    badge: "bg-slate-100 border-slate-200",
    text: "text-slate-600",
  },
  NEW: {
    label: "جديد",
    dot: "bg-indigo-500",
    badge: "bg-indigo-50 border-indigo-200",
    text: "text-indigo-700",
  },
};

const getWhatsAppLink = (phone: string) => {
  const clean = phone.replace(/[^0-9]/g, "");
  const formatted = clean.startsWith("01") && clean.length === 11 ? "2" + clean : clean;
  return `https://wa.me/${formatted}`;
};

export const MerchantList: React.FC<MerchantListProps> = ({
  merchants,
  hoveredMerchantId,
  selectedMerchantId,
  onHoverMerchant,
  onSelectMerchant,
  onOpenDetails,
  onEditMerchant,
  onDeleteMerchant,
}) => {
  if (merchants.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 p-14 text-center shadow-sm">
        <Building2 className="w-12 h-12 text-slate-200 mx-auto mb-3" />
        <h3 className="text-sm font-bold text-slate-700">لا توجد معارض تطابق بحثك</h3>
        <p className="text-xs text-slate-400 mt-1 max-w-xs mx-auto">
          جرب تغيير معايير البحث أو اختيار منطقة أخرى
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 max-h-[800px] overflow-y-auto scrollbar-none pb-2">
      {merchants.map((merchant, idx) => {
        const isHovered = hoveredMerchantId === merchant.id;
        const isSelected = selectedMerchantId === merchant.id;
        const statusKey = (merchant.isWhatsAppLead ? "WHATSAPP_LEAD" : merchant.status) as StatusKey;
        const sc = STATUS_CONFIG[statusKey] ?? STATUS_CONFIG.INACTIVE;

        return (
          <motion.div
            key={merchant.id}
            layout
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: idx * 0.03 }}
            onMouseEnter={() => onHoverMerchant(merchant.id)}
            onMouseLeave={() => onHoverMerchant(null)}
            onClick={() => onSelectMerchant(merchant)}
            style={{
              boxShadow:
                isSelected || isHovered
                  ? "0 6px 20px -4px rgba(37,99,235,0.14), 0 2px 8px rgba(15,23,42,0.07)"
                  : "0 1px 3px rgba(15,23,42,0.05)",
            }}
            className={`relative bg-white rounded-2xl border p-4 cursor-pointer transition-colors ${
              isSelected
                ? "border-blue-500 ring-2 ring-blue-500/15"
                : isHovered
                ? "border-blue-300"
                : "border-slate-200/80 hover:border-slate-300"
            }`}
            dir="rtl"
          >
            {/* WhatsApp lead indicator strip */}
            {merchant.isWhatsAppLead && (
              <div className="absolute top-0 right-0 left-0 h-0.5 rounded-t-2xl bg-gradient-to-r from-amber-400 to-orange-400" />
            )}

            {/* ── Header: Name + Status ── */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-black text-slate-900 hover:text-blue-600 transition-colors truncate">
                    {merchant.businessName}
                  </h3>
                  {merchant.isWhatsAppLead && (
                    <span className="shrink-0 p-1 rounded-lg bg-amber-100 text-amber-700" title="وارد واتساب">
                      <MessageSquare className="w-3 h-3" />
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                  <span className="font-semibold text-slate-700">{merchant.ownerName}</span>
                  <span className="text-slate-300">•</span>
                  <span className="flex items-center gap-0.5 font-mono b2b-tabular-nums">
                    <Phone className="w-2.5 h-2.5 text-slate-400" />
                    {merchant.phone || "بدون رقم — أدخله بالتعديل"}
                  </span>
                </p>
              </div>

              {/* Status Badge */}
              <div
                className={`flex items-center gap-1 px-2 py-1 rounded-full border text-[11px] font-bold shrink-0 ${sc.badge} ${sc.text}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${sc.dot}`} />
                {sc.label}
              </div>
            </div>

            {/* ── Zone Chips ── */}
            <div className="flex items-center gap-1.5 mt-3 flex-wrap">
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-100">
                <MapPin className="w-3 h-3 text-blue-500" />
                {merchant.zoneName}
              </span>
              <span className="inline-flex items-center px-2 py-1 rounded-lg text-xs font-medium bg-slate-50 text-slate-600 border border-slate-200/60">
                {merchant.subZoneName}
              </span>
              {merchant.customFieldValues?.business_type && (
                <span className="inline-flex items-center px-2 py-1 rounded-lg text-xs font-medium bg-indigo-50 text-indigo-700 border border-indigo-100">
                  {merchant.customFieldValues.business_type}
                </span>
              )}
            </div>

            {/* ── Stats Row ── */}
            <div className="flex items-center gap-3 mt-2.5 text-[11px] text-slate-500">
              {merchant.totalOrdersCount > 0 && (
                <span className="flex items-center gap-1 font-semibold text-emerald-700">
                  <TrendingUp className="w-3 h-3" />
                  {merchant.totalOrdersCount} أوردر
                </span>
              )}
              {merchant.totalSpent > 0 && (
                <span className="font-bold text-slate-600 b2b-tabular-nums">
                  {merchant.totalSpent.toLocaleString("ar-EG")} ج.م
                </span>
              )}
            </div>

            {/* ── WhatsApp Lead Note ── */}
            {merchant.leadNotes && (
              <div className="mt-2.5 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                <strong className="font-black block mb-0.5 text-[11px]">رسالة الواتساب:</strong>
                <p className="line-clamp-2 text-[11px] leading-relaxed">{merchant.leadNotes}</p>
              </div>
            )}

            {/* ── Footer: Last Visit + Actions ── */}
            <div className="mt-3.5 pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span>
                  آخر زيارة:{" "}
                  <strong className="text-slate-700 font-bold">
                    {merchant.lastVisitDate || "لم تسجل"}
                  </strong>
                </span>
              </div>

              <div
                className="flex items-center gap-1.5"
                onClick={(e) => e.stopPropagation()}
              >
                {/* WhatsApp */}
                {(merchant.whatsappPhone || merchant.phone) && (
                  <a
                    href={getWhatsAppLink(merchant.whatsappPhone || merchant.phone)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-2 rounded-xl border border-emerald-200 text-emerald-600 hover:bg-emerald-50 transition-colors"
                    title="واتساب"
                  >
                    <MessageCircle className="w-3.5 h-3.5 stroke-[1.75]" />
                  </a>
                )}

                {/* Edit */}
                <button
                  type="button"
                  onClick={() => onEditMerchant(merchant)}
                  className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 transition-colors"
                  title="تعديل"
                >
                  <Edit3 className="w-3.5 h-3.5 stroke-[1.75]" />
                </button>

                <button
                  type="button"
                  onClick={() => onDeleteMerchant(merchant)}
                  className="p-2 rounded-xl border border-rose-200 text-rose-600 hover:bg-rose-50 transition-colors"
                  title="حذف / أرشفة التاجر"
                  aria-label={`حذف التاجر ${merchant.businessName}`}
                >
                  <Trash2 className="w-3.5 h-3.5 stroke-[1.75]" />
                </button>

                {/* Visit History */}
                <button
                  type="button"
                  onClick={() => onOpenDetails(merchant)}
                  className="flex items-center gap-1 py-2 px-3 rounded-xl bg-slate-900 hover:bg-blue-600 text-white text-xs font-bold transition-colors shadow-xs"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>زيارات ({merchant.visits.length})</span>
                  <ChevronLeft className="w-3 h-3 opacity-60" />
                </button>
              </div>
            </div>
          </motion.div>
        );
      })}
    </div>
  );
};
