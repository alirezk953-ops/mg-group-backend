import React, { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import type { Merchant, VisitRecord, VisitOutcome, CustomFieldDefinition } from "../types";
import { 
  X, 
  MapPin, 
  Clock, 
  AlertCircle, 
  FileText, 
  Plus,
  ShoppingCart,
  RefreshCw,
  Crosshair
} from "lucide-react";
import { RepQuickHistory } from "../rep/RepQuickHistory";

interface MerchantDetailModalProps {
  merchant: Merchant | null;
  customFields: CustomFieldDefinition[];
  isOpen: boolean;
  onClose: () => void;
  onAddVisit: (merchantId: string, visit: Omit<VisitRecord, "id">) => void | Promise<void>;
  onUpdateStatus: (merchantId: string, newStatus: Merchant["status"]) => void;
  enableQuickHistory?: boolean;
  repGps?: { lat: number; lng: number; accuracy: number; isReal: boolean } | null;
  onUpdateLocation?: (merchant: Merchant) => void | Promise<void>;
  readOnly?: boolean;
  allowVisitLogging?: boolean;
}

export const MerchantDetailModal: React.FC<MerchantDetailModalProps> = ({
  merchant,
  customFields,
  isOpen,
  onClose,
  onAddVisit,
  onUpdateStatus,
  enableQuickHistory = false,
  repGps,
  onUpdateLocation,
  readOnly = false,
  allowVisitLogging = true,
}) => {
  const [showAddVisitForm, setShowAddVisitForm] = useState(false);
  const [updatingLocation, setUpdatingLocation] = useState(false);
  const [repName, setRepName] = useState("إبراهيم محمود");
  const [outcome, setOutcome] = useState<VisitOutcome>("ORDER_PLACED");
  const [notes, setNotes] = useState("");
  const [orderAmount, setOrderAmount] = useState<string>("");

  if (!isOpen || !merchant) return null;

  const handleSaveVisit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onAddVisit(merchant.id, {
      merchantId: merchant.id,
      repName,
      timestamp: new Date().toISOString(),
      outcome,
      notes: notes.trim(),
      orderAmount: orderAmount ? parseFloat(orderAmount) : undefined,
    });
    setNotes("");
    setOrderAmount("");
    setShowAddVisitForm(false);
  };

  const getOutcomeDetails = (out: VisitOutcome) => {
    switch (out) {
      case "ORDER_PLACED":
        return {
          label: "طلب أوردر جملة",
          icon: ShoppingCart,
          color: "bg-emerald-100 text-emerald-800 border-emerald-300",
        };
      case "INTERESTED":
        return {
          label: "مهتم / متابعة",
          icon: AlertCircle,
          color: "bg-amber-100 text-amber-800 border-amber-300",
        };
      case "SHOP_CLOSED":
        return {
          label: "المحل مقفول",
          icon: Clock,
          color: "bg-slate-100 text-slate-700 border-slate-300",
        };
      case "NOT_INTERESTED":
        return {
          label: "غير مهتم حالياً",
          icon: X,
          color: "bg-rose-100 text-rose-800 border-rose-300",
        };
      case "FOLLOW_UP":
        return {
          label: "زيارة متابعة",
          icon: RefreshCw,
          color: "bg-indigo-100 text-indigo-800 border-indigo-300",
        };
      default:
        return {
          label: "زيارة",
          icon: FileText,
          color: "bg-slate-100 text-slate-700 border-slate-300",
        };
    }
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="relative w-full max-w-3xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col"
          dir="rtl"
        >
          {/* Header */}
          <div className="p-6 border-b border-slate-100 flex items-start justify-between bg-slate-50/70">
            <div>
              <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                <span className="inline-flex items-center gap-1 px-3 py-1 rounded-lg text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                  <MapPin className="w-3.5 h-3.5" />
                  {merchant.zoneName} — {merchant.subZoneName}
                </span>
                <span className="text-xs text-slate-400">كود: #{merchant.id}</span>
              </div>
              <h2 className="text-xl font-bold text-slate-900">{merchant.businessName}</h2>
              <p className="text-xs text-slate-500 mt-1">
                المسؤول: <strong className="text-slate-800">{merchant.ownerName}</strong> • {merchant.phone}
              </p>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Content Body */}
          <div className="p-6 overflow-y-auto space-y-6 flex-1">
            {/* Quick Metrics Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/70">
                <span className="text-[11px] text-slate-400 font-semibold block">إجمالي الطلبات</span>
                <span className="text-lg font-extrabold text-slate-900 b2b-tabular-nums">
                  {merchant.totalOrdersCount} طلبية
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-emerald-50/60 border border-emerald-200/70">
                <span className="text-[11px] text-emerald-600 font-semibold block">إجمالي المسحوبات</span>
                <span className="text-lg font-extrabold text-emerald-800 b2b-tabular-nums">
                  {merchant.totalSpent.toLocaleString("ar-EG")} ج.م
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-blue-50/60 border border-blue-200/70">
                <span className="text-[11px] text-blue-600 font-semibold block">عدد الزيارات</span>
                <span className="text-lg font-extrabold text-blue-800 b2b-tabular-nums">
                  {merchant.visits.length} زيارة
                </span>
              </div>
              <div className="p-3 rounded-2xl bg-amber-50/60 border border-amber-200/70">
                <span className="text-[11px] text-amber-700 font-semibold block">حالة التاجر</span>
                {readOnly ? (
                  <span className="mt-1 block text-xs font-black text-amber-900">{merchant.status}</span>
                ) : (
                  <select
                    value={merchant.status}
                    onChange={(e) => onUpdateStatus(merchant.id, e.target.value as any)}
                    className="mt-1 w-full text-xs font-bold rounded-lg border border-amber-300 bg-white py-1 px-2 text-amber-900 focus:outline-hidden"
                  >
                    <option value="ACTIVE">تاجر نشط</option>
                    <option value="FOLLOW_UP">يحتاج متابعة</option>
                    <option value="WHATSAPP_LEAD">وارد واتساب</option>
                    <option value="CLOSED">المحل مقفول</option>
                  </select>
                )}
              </div>
            </div>

            {enableQuickHistory && onUpdateLocation && (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={readOnly || updatingLocation || !repGps?.isReal}
                  onClick={async () => {
                    setUpdatingLocation(true);
                    try {
                      await onUpdateLocation(merchant);
                    } finally {
                      setUpdatingLocation(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1.5 disabled:opacity-50"
                  title={repGps?.isReal ? `دقة ±${repGps.accuracy}م` : "GPS غير مفعّل"}
                >
                  <Crosshair className="w-3.5 h-3.5" />
                  {updatingLocation ? "جارٍ التحديث..." : "حدّث موقع المعرض لموقعي"}
                </button>
                {merchant.latitude != null && merchant.longitude != null && (
                  <span className="text-[10px] text-slate-400" dir="ltr">
                    {merchant.latitude.toFixed(5)}, {merchant.longitude.toFixed(5)}
                  </span>
                )}
              </div>
            )}

            <div className="mt-3">
              <RepQuickHistory merchantId={merchant.id} enabled={enableQuickHistory} />
            </div>

            {/* Custom Dynamic Fields Values */}
            <div className="bg-slate-50/70 rounded-2xl p-4 border border-slate-200/70">
              <h3 className="text-xs font-bold text-slate-700 mb-3 flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-blue-600" />
                بيانات الحقول المخصصة للمعرض
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                {customFields.map((field) => {
                  const val = merchant.customFieldValues?.[field.key];
                  return (
                    <div key={field.id} className="bg-white p-2.5 rounded-xl border border-slate-200/70">
                      <span className="text-slate-400 block text-[11px] font-medium">{field.label}</span>
                      <span className="text-slate-800 font-semibold mt-0.5 block b2b-tabular-nums">
                        {val !== undefined && val !== "" ? String(val) : "غير محدد"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Visit History Section */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                  <Clock className="w-4 h-4 text-blue-600" />
                  سجل الزيارات الميدانية ({merchant.visits.length})
                </h3>

                {!readOnly && allowVisitLogging && (
                  <button
                    type="button"
                    onClick={() => setShowAddVisitForm(!showAddVisitForm)}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>تسجيل زيارة جديدة</span>
                  </button>
                )}
              </div>

              {/* Form to log a visit */}
              {showAddVisitForm && (
                <form
                  onSubmit={handleSaveVisit}
                  className="bg-blue-50/40 border border-blue-200 rounded-2xl p-4 mb-4 space-y-3 animate-in fade-in zoom-in-95"
                >
                  <h4 className="text-xs font-bold text-blue-900">تسجيل نتيجة زيارة جديدة لهذا المعرض</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-slate-600 block mb-1">المندوب</label>
                      <input
                        type="text"
                        value={repName}
                        onChange={(e) => setRepName(e.target.value)}
                        required
                        className="w-full text-xs p-2 rounded-xl border border-slate-300 bg-white"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-slate-600 block mb-1">نتيجة الزيارة</label>
                      <select
                        value={outcome}
                        onChange={(e) => setOutcome(e.target.value as any)}
                        className="w-full text-xs p-2 rounded-xl border border-slate-300 bg-white"
                      >
                        <option value="ORDER_PLACED">🛒 طلب أوردر</option>
                        <option value="INTERESTED">🔥 مهتم / متابعة</option>
                        <option value="SHOP_CLOSED">🔒 المحل مقفول</option>
                        <option value="NOT_INTERESTED">❌ غير مهتم</option>
                      </select>
                    </div>
                    {outcome === "ORDER_PLACED" && (
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600 block mb-1">قيمة الأوردر (ج.م)</label>
                        <input
                          type="number"
                          value={orderAmount}
                          onChange={(e) => setOrderAmount(e.target.value)}
                          placeholder="مثال: 15000"
                          className="w-full text-xs p-2 rounded-xl border border-slate-300 bg-white"
                        />
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">ملاحظات الزيارة</label>
                    <textarea
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      rows={2}
                      placeholder="سجل أهم ما دار مع التاجر..."
                      className="w-full text-xs p-2 rounded-xl border border-slate-300 bg-white"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowAddVisitForm(false)}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                    >
                      إلغاء
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700"
                    >
                      حفظ الزيارة
                    </button>
                  </div>
                </form>
              )}

              {/* Visit Timeline */}
              {merchant.visits.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200/60 text-slate-400 text-xs">
                  لا توجد زيارات مسجلة لهذا المعرض حتى الآن.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {merchant.visits.map((visit) => {
                    const badge = getOutcomeDetails(visit.outcome);
                    const Icon = badge.icon;

                    return (
                      <div
                        key={visit.id}
                        className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs flex items-start justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${badge.color}`}
                            >
                              <Icon className="w-3 h-3" />
                              {badge.label}
                            </span>
                            <span className="text-xs font-semibold text-slate-700">
                              بواسطة: {visit.repName}
                            </span>
                            <span className="text-[11px] text-slate-400 b2b-tabular-nums">
                              {visit.timestamp}
                            </span>
                          </div>

                          {visit.notes && (
                            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                              {visit.notes}
                            </p>
                          )}
                          {visit.nextVisitAt && (
                            <p className="text-[11px] text-amber-700 mt-1">المتابعة القادمة: {new Date(visit.nextVisitAt).toLocaleDateString("ar-EG")}</p>
                          )}
                          {(visit.photoUrl || visit.signatureUrl) && (
                            <div className="flex items-center gap-3 mt-1">
                              {visit.photoUrl && (
                                <a href={visit.photoUrl} target="_blank" rel="noreferrer" className="text-[11px] text-blue-600 underline inline-block">
                                  عرض صورة الزيارة
                                </a>
                              )}
                              {visit.signatureUrl && (
                                <a href={visit.signatureUrl} target="_blank" rel="noreferrer" className="text-[11px] text-emerald-700 underline inline-block">
                                  عرض توقيع العميل
                                </a>
                              )}
                            </div>
                          )}
                        </div>

                        {visit.orderAmount && (
                          <div className="text-left flex-shrink-0">
                            <span className="text-[10px] text-slate-400 block font-medium">قيمة الطلب</span>
                            <span className="text-sm font-extrabold text-emerald-600 b2b-tabular-nums">
                              +{visit.orderAmount.toLocaleString("ar-EG")} ج.م
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="p-4 border-t border-slate-100 bg-slate-50/50 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors"
            >
              إغلاق
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
