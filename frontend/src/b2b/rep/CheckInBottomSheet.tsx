import React, { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import { imageFileToCompressedDataUrl } from "./repImage";
import type { CustomFieldDefinition, Merchant, VisitOutcome, VisitRecord } from "../types";
import {
  X,
  ShoppingCart,
  Flame,
  Lock,
  XCircle,
  Check,
  DollarSign,
  FileText,
  RefreshCw,
  AlertTriangle,
  PenLine,
  Eraser,
} from "lucide-react";

interface CheckInBottomSheetProps {
  merchant: Merchant | null;
  customFields?: CustomFieldDefinition[];
  isOpen: boolean;
  onClose: () => void;
  onSaveVisit: (
    merchantId: string,
    visit: Omit<VisitRecord, "id"> & {
      signatureUrl?: string;
      customFieldValues?: Record<string, unknown>;
      orderItemsText?: string;
    }
  ) => void | Promise<void | { clientId?: string }>;
  onGoCustody?: () => void;
  onGoOrders?: () => void;
  /** clientId المُستخدم في الطلب؛ يُعرض كرمز استلام QR بعد الحفظ. */
  clientId?: string;
}

const QUICK_NOTES = [
  "طلب عينات",
  "السعر أعلى من المتوقع",
  "المسؤول غير موجود",
  "محتاج عرض سعر",
  "هيتواصل لاحقاً",
];

const OUTCOMES: Array<{
  id: VisitOutcome;
  label: string;
  sublabel: string;
  emoji: string;
  Icon: typeof ShoppingCart;
  activeBorder: string;
  activeBg: string;
  iconBg: string;
  iconColor: string;
}> = [
  {
    id: "ORDER_PLACED",
    label: "طلب أوردر",
    sublabel: "تم تحرير طلبية",
    emoji: "🛒",
    Icon: ShoppingCart,
    activeBorder: "border-emerald-500 ring-2 ring-emerald-500/20",
    activeBg: "bg-emerald-50",
    iconBg: "bg-emerald-100",
    iconColor: "text-emerald-600",
  },
  {
    id: "INTERESTED",
    label: "مهتم / متابعة",
    sublabel: "يحتاج متابعة",
    emoji: "🔥",
    Icon: Flame,
    activeBorder: "border-amber-500 ring-2 ring-amber-500/20",
    activeBg: "bg-amber-50",
    iconBg: "bg-amber-100",
    iconColor: "text-amber-600",
  },
  {
    id: "FOLLOW_UP",
    label: "متابعة",
    sublabel: "زيارة ثانية اليوم",
    emoji: "🔁",
    Icon: RefreshCw,
    activeBorder: "border-indigo-500 ring-2 ring-indigo-500/20",
    activeBg: "bg-indigo-50",
    iconBg: "bg-indigo-100",
    iconColor: "text-indigo-600",
  },
  {
    id: "SHOP_CLOSED",
    label: "المحل مقفول",
    sublabel: "مغلق وقت الزيارة",
    emoji: "🔒",
    Icon: Lock,
    activeBorder: "border-slate-400 ring-2 ring-slate-400/20",
    activeBg: "bg-slate-100",
    iconBg: "bg-slate-200",
    iconColor: "text-slate-600",
  },
  {
    id: "NOT_INTERESTED",
    label: "غير مهتم",
    sublabel: "لا يرغب حالياً",
    emoji: "❌",
    Icon: XCircle,
    activeBorder: "border-rose-500 ring-2 ring-rose-500/20",
    activeBg: "bg-rose-50",
    iconBg: "bg-rose-100",
    iconColor: "text-rose-600",
  },
];

export const CheckInBottomSheet: React.FC<CheckInBottomSheetProps> = ({
  merchant,
  customFields = [],
  isOpen,
  onClose,
  onSaveVisit,
  onGoCustody,
  onGoOrders,
  clientId,
}) => {
  const [selectedOutcome, setSelectedOutcome] = useState<VisitOutcome>("ORDER_PLACED");
  const [notes, setNotes] = useState("");
  const [orderAmount, setOrderAmount] = useState("");
  const [orderItemsText, setOrderItemsText] = useState("");
  const [nextVisitAt, setNextVisitAt] = useState("");
  const [customValues, setCustomValues] = useState<Record<string, any>>({});
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>();
  const [photoName, setPhotoName] = useState("");
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | undefined>();
  const [receipt, setReceipt] = useState<{ reference: string; merchantName: string } | null>(null);
  const signatureRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [isSavedSuccessfully, setIsSavedSuccessfully] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  // كل معرض يبدأ بنموذج نظيف: لا تنتقل ملاحظة/مبلغ/نتيجة من زيارة سابقة.
  useEffect(() => {
    setSelectedOutcome("ORDER_PLACED");
    setNotes("");
    setOrderAmount("");
    setOrderItemsText("");
    setNextVisitAt("");
    setCustomValues(merchant?.customFieldValues ? { ...merchant.customFieldValues } : {});
    setPhotoDataUrl(undefined);
    setPhotoName("");
    setSignatureDataUrl(undefined);
    setReceipt(null);
    setErrorMsg("");
    setIsSavedSuccessfully(false);
    const canvas = signatureRef.current;
    if (canvas) canvas.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
  }, [merchant?.id, merchant?.customFieldValues, isOpen]);

  if (!isOpen || !merchant) return null;

  const handleSave = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setErrorMsg("");

    try {
      // timestamp يستخدم ISO حقيقي؛ السيرفر هو من يحدد وقت الزيارة النهائي.
      const savedResult = await onSaveVisit(merchant.id, {
        merchantId: merchant.id,
        repName: "",
        timestamp: new Date().toISOString(),
        outcome: selectedOutcome,
        notes: notes.trim(),
        orderAmount: orderAmount ? parseFloat(orderAmount) : undefined,
        orderItemsText: orderItemsText.trim() || undefined,
        nextVisitAt: nextVisitAt ? new Date(`${nextVisitAt}T12:00:00`).toISOString() : undefined,
        photoUrl: photoDataUrl,
        signatureUrl: signatureDataUrl,
        customFieldValues: Object.keys(customValues).length > 0 ? customValues : undefined,
      } as any);
      setIsSavedSuccessfully(true);
      setReceipt({
        reference: (savedResult && savedResult.clientId) || clientId || `visit-${Date.now()}`,
        merchantName: merchant.businessName,
      });
      // لا نغلق تلقائياً: اترك رمز الاستلام ظاهراً حتى يصوّره المندوب أو يغلقه بنفسه.
    } catch (error) {
      const message = error instanceof Error ? error.message : "تعذّر تسجيل الزيارة";
      setErrorMsg(message);
      toast.error(message);
    } finally {
      setIsSaving(false);
    }
  };

  const signaturePoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / rect.height) * e.currentTarget.height,
    };
  };

  const startSignature = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const p = signaturePoint(e);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };

  const moveSignature = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    const p = signaturePoint(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };

  const finishSignature = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    setSignatureDataUrl(e.currentTarget.toDataURL("image/png"));
  };

  const clearSignature = () => {
    const canvas = signatureRef.current;
    canvas?.getContext("2d")?.clearRect(0, 0, canvas.width, canvas.height);
    setSignatureDataUrl(undefined);
  };

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-end justify-center">
        {/* Backdrop */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm"
          onClick={onClose}
        />

        {/* Sheet */}
        <motion.div
          initial={{ y: "100%" }}
          animate={{ y: 0 }}
          exit={{ y: "100%" }}
          transition={{ type: "spring", damping: 30, stiffness: 320 }}
          className="relative w-full max-w-lg bg-white rounded-t-3xl shadow-2xl z-10 max-h-[90vh] overflow-y-auto"
          dir="rtl"
        >
          {/* Pull handle */}
          <div className="w-12 h-1.5 bg-slate-200 rounded-full mx-auto mt-3 mb-1" />

          {/* Header */}
          <div className="px-5 pt-3 pb-4 border-b border-slate-100 flex items-start justify-between gap-3">
            <div>
              <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 mb-1.5">
                تسجيل زيارة ميدانية
              </span>
              <h3 className="text-base font-black text-slate-900 leading-tight">
                {merchant.businessName}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {merchant.ownerName} • {merchant.zoneName} ({merchant.subZoneName})
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors mt-0.5"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body */}
          <div className="p-5">
            {isSavedSuccessfully ? (
              /* ── Success State ── */
              <motion.div
                initial={{ scale: 0.8, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                className="py-6 text-center space-y-3"
              >
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: [0, 1.3, 1] }}
                  transition={{ duration: 0.5, times: [0, 0.6, 1] }}
                  className="w-16 h-16 bg-emerald-500 text-white rounded-full flex items-center justify-center mx-auto shadow-xl shadow-emerald-500/35"
                >
                  <Check className="w-9 h-9 stroke-[3]" />
                </motion.div>
                <div>
                  <h4 className="text-lg font-black text-slate-900">تم تسجيل الزيارة!</h4>
                  <p className="text-[11px] text-slate-500 mt-1">{receipt?.merchantName}</p>
                </div>
                {receipt && (
                  <div className="mx-auto w-fit rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
                    <QRCodeSVG value={`${window.location.origin}/api/field/visit-receipt/${encodeURIComponent(receipt.reference)}`} size={112} level="M" />
                    <p className="text-[10px] font-bold text-slate-600 mt-2" dir="ltr">
                      {receipt.reference.slice(0, 42)}
                    </p>
                    <p className="text-[10px] text-slate-400">رمز استلام الزيارة</p>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {selectedOutcome === "ORDER_PLACED" && onGoCustody && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onGoCustody();
                      }}
                      className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                    >
                      صرف فاتورة من العهدة
                    </button>
                  )}
                  {selectedOutcome === "ORDER_PLACED" && onGoOrders && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onGoOrders();
                      }}
                      className="px-4 py-2 rounded-xl bg-blue-50 text-blue-700 border border-blue-200 text-xs font-bold hover:bg-blue-100"
                    >
                      عرض الأوردرات
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800"
                  >
                    تم، إغلاق
                  </button>
                </div>
              </motion.div>
            ) : (
              <div className="space-y-5">
                {/* ── Outcome Grid ── */}
                <div>
                  <label className="text-xs font-black text-slate-700 block mb-2.5">
                    اختر نتيجة الزيارة بلمسة واحدة:
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    {OUTCOMES.map((item) => {
                      const isSelected = selectedOutcome === item.id;
                      const Icon = item.Icon;
                      return (
                        <motion.button
                          key={item.id}
                          type="button"
                          whileTap={{ scale: 0.95 }}
                          onClick={() => setSelectedOutcome(item.id)}
                          className={`p-3.5 rounded-2xl border-2 text-right transition-all flex items-start gap-2.5 ${
                            isSelected
                              ? `${item.activeBorder} ${item.activeBg}`
                              : "border-slate-200 bg-white hover:bg-slate-50 hover:border-slate-300"
                          }`}
                        >
                          <div
                            className={`p-2 rounded-xl shrink-0 ${item.iconBg} ${
                              isSelected ? "" : "opacity-70"
                            }`}
                          >
                            <Icon className={`w-5 h-5 ${item.iconColor}`} />
                          </div>
                          <div className="min-w-0 pt-0.5">
                            <span className="font-black text-xs text-slate-900 block">
                              {item.emoji} {item.label}
                            </span>
                            <span className="text-[10px] text-slate-400 block mt-0.5">
                              {item.sublabel}
                            </span>
                          </div>
                        </motion.button>
                      );
                    })}
                  </div>
                </div>

                {/* ── Order Amount (conditional) ── */}
                <AnimatePresence>
                  {selectedOutcome === "ORDER_PLACED" && (
                    <motion.div
                      initial={{ opacity: 0, height: 0, marginTop: 0 }}
                      animate={{ opacity: 1, height: "auto", marginTop: 0 }}
                      exit={{ opacity: 0, height: 0 }}
                      className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 space-y-2.5 overflow-hidden"
                    >
                      <label className="text-xs font-black text-emerald-900 flex items-center gap-1.5">
                        <DollarSign className="w-3.5 h-3.5 text-emerald-600" />
                        قيمة طلبية التوصيل/الجملة (ج.م) — اختياري
                      </label>
                      <input
                        type="number"
                        value={orderAmount}
                        onChange={(e) => setOrderAmount(e.target.value)}
                        placeholder="مثال: 12000"
                        className="w-full p-2.5 rounded-xl border border-emerald-300 bg-white text-sm font-black text-emerald-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 b2b-tabular-nums"
                      />
                      {Number(orderAmount) > 0 && (
                        <input
                          type="text"
                          value={orderItemsText}
                          onChange={(e) => setOrderItemsText(e.target.value)}
                          placeholder="أصناف الطلبية (مثال: 5 خلاط + 2 هاند بلندر)"
                          className="w-full p-2.5 rounded-xl border border-emerald-200 bg-white text-xs text-emerald-950 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                        />
                      )}
                      <span className="text-[11px] text-emerald-800 leading-relaxed block">
                        إدخال قيمة هنا يسجّل أوردر توصيل تلقائياً في تبويب الأوردرات بعد حفظ الزيارة — أو اتركه فارغاً لو هتصرف فاتورة فورية من العهدة.
                      </span>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* ── Quick Notes ── */}
                <div>
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5 mb-1.5">
                    <FileText className="w-3.5 h-3.5 text-slate-400" />
                    ملاحظة سريعة (اختياري)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="مثال: طلب عينات، هيتصل بكرة..."
                    className="w-full p-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs focus:bg-white focus:border-blue-400 focus:ring-2 focus:ring-blue-500/15 focus:outline-none transition-all"
                  />
                  <div className="flex flex-wrap gap-1.5 mt-2">
                    {QUICK_NOTES.map((label) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => setNotes((prev) => (prev ? `${prev}، ${label}` : label))}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-[10px] font-bold text-slate-600 border border-slate-200"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-xs font-bold text-slate-700 block mb-1.5">موعد المتابعة القادمة</span>
                    <input
                      type="date"
                      value={nextVisitAt}
                      onChange={(e) => setNextVisitAt(e.target.value)}
                      className="w-full p-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-bold text-slate-700 block mb-1.5">إثبات صورة (اختياري)</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          const dataUrl = await imageFileToCompressedDataUrl(file);
                          setPhotoDataUrl(dataUrl);
                          setPhotoName(file.name);
                        } catch (err) {
                          toast.error(err instanceof Error ? err.message : "تعذّر تجهيز الصورة");
                        }
                      }}
                      className="w-full p-2 rounded-xl border border-slate-200 text-[11px] bg-white"
                    />
                    {photoName && <span className="text-[10px] text-emerald-700 mt-1 block">تم إرفاق: {photoName}</span>}
                  </label>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                      <PenLine className="w-3.5 h-3.5 text-slate-400" />
                      توقيع العميل (اختياري — يُحفظ كإثبات استلام)
                    </span>
                    <button type="button" onClick={clearSignature} className="text-[10px] font-bold text-slate-500 flex items-center gap-1">
                      <Eraser className="w-3 h-3" /> مسح
                    </button>
                  </div>
                  <canvas
                    ref={signatureRef}
                    width={600}
                    height={140}
                    onPointerDown={startSignature}
                    onPointerMove={moveSignature}
                    onPointerUp={finishSignature}
                    onPointerCancel={finishSignature}
                    className="w-full h-24 rounded-xl border border-dashed border-slate-300 bg-white touch-none"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">إن لم ترفق صورة، يُرسل التوقيع كإثبات للزيارة.</p>
                </div>

                {customFields.length > 0 && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                    <div className="text-xs font-black text-slate-700">بيانات إضافية للمعرض</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {customFields.map((field) => {
                        const val = customValues[field.key] ?? "";
                        return (
                          <div key={field.id}>
                            <label className="text-[11px] font-bold text-slate-600 block mb-1">
                              {field.label}
                            </label>
                            {field.type === "select" ? (
                              <select
                                value={val}
                                onChange={(e) => setCustomValues((p) => ({ ...p, [field.key]: e.target.value }))}
                                className="w-full p-2 rounded-xl border border-slate-200 bg-white text-xs"
                              >
                                <option value="">-- اختر --</option>
                                {field.options?.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
                                value={val}
                                onChange={(e) => setCustomValues((p) => ({ ...p, [field.key]: e.target.value }))}
                                placeholder={field.placeholder || ""}
                                className="w-full p-2 rounded-xl border border-slate-200 bg-white text-xs"
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {errorMsg && (
                  <div className="flex items-start gap-2 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-bold">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* ── Save Button ── */}
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={handleSave}
                  disabled={isSaving}
                  className="w-full py-4 rounded-2xl bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-indigo-700 disabled:opacity-60 text-white font-black text-sm shadow-lg shadow-blue-500/30 transition-all flex items-center justify-center gap-2"
                >
                  <Check className="w-5 h-5 stroke-[2.5]" />
                  {isSaving ? "جارٍ الإرسال للسيرفر..." : "تأكيد وحفظ الزيارة"}
                </motion.button>
              </div>
            )}
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
