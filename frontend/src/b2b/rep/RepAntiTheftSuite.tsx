import { useState } from "react";
import { MapPin, Lock, DollarSign } from "lucide-react";
import { toast } from "sonner";

export type HandoverMethod = "INSTAPAY" | "VODAFONE_CASH" | "TREASURY";

interface AntiTheftProps {
  repGps?: { lat: number; lng: number; accuracy: number; isReal: boolean } | null;
  cashInHand: number;
  pendingHandoverAmount?: number;
  maxCashLimit?: number;
  onHandover?: (payload: {
    amount: number;
    method: HandoverMethod;
    reference: string;
  }) => Promise<void>;
}

/** شريط مكافحة السرقة: الحد من إعدادات المندوب في DB، والتوريد لا يُخصم إلا بعد اعتماد الإدارة. */
export function RepAntiTheftSuite({
  repGps,
  cashInHand,
  pendingHandoverAmount = 0,
  maxCashLimit = 0,
  onHandover,
}: AntiTheftProps) {
  const [showHandoverModal, setShowHandoverModal] = useState(false);
  const [handoverAmount, setHandoverAmount] = useState("");
  const [handoverMethod, setHandoverMethod] = useState<HandoverMethod>("INSTAPAY");
  const [receiptReference, setReceiptReference] = useState("");
  const [saving, setSaving] = useState(false);

  const hasLimit = maxCashLimit > 0;
  const cashWarning = hasLimit && cashInHand >= maxCashLimit * 0.8;
  const cashLimitExceeded = hasLimit && cashInHand >= maxCashLimit;

  const submitHandover = async () => {
    const amount = Number(handoverAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("يرجى إدخال مبلغ صحيح");
      return;
    }
    if (!receiptReference.trim()) {
      toast.error("يرجى إدخال رقم الإيصال أو مرجع التحويل");
      return;
    }
    if (!repGps?.isReal) {
      toast.error("لازم GPS حي لتأكيد التوريد");
      return;
    }
    if (!onHandover) {
      toast.error("السيرفر غير متصل — لم يُسجّل أي توريد");
      return;
    }
    setSaving(true);
    try {
      await onHandover({ amount, method: handoverMethod, reference: receiptReference.trim() });
      setShowHandoverModal(false);
      setHandoverAmount("");
      setReceiptReference("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر تسجيل التوريد");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 font-sans">
      <div
        className={`p-3.5 rounded-2xl border transition-all ${
          cashLimitExceeded
            ? "bg-rose-50 border-rose-300 shadow-sm"
            : cashWarning
            ? "bg-amber-50 border-amber-300"
            : "bg-slate-900 border-slate-800 text-white"
        }`}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div
              className={`p-2 rounded-xl ${
                cashLimitExceeded
                  ? "bg-rose-100 text-rose-700"
                  : cashWarning
                  ? "bg-amber-100 text-amber-800"
                  : "bg-indigo-500/20 text-indigo-400"
              }`}
            >
              <DollarSign className="w-4 h-4" />
            </div>
            <div>
              <div
                className={`text-xs font-bold ${
                  cashLimitExceeded ? "text-rose-950" : cashWarning ? "text-amber-950" : "text-slate-200"
                }`}
              >
                الكاش في حوزتك حالياً
              </div>
              <div
                className={`text-base font-black ${
                  cashLimitExceeded ? "text-rose-700" : cashWarning ? "text-amber-700" : "text-emerald-400"
                }`}
              >
                {cashInHand.toLocaleString("ar-EG")} ج.م{" "}
                <span className="text-[10px] font-normal opacity-70">
                  (السقف المضبوط إدارياً: {hasLimit ? `${maxCashLimit.toLocaleString("ar-EG")} ج.م` : "غير معروف"})
                </span>
              </div>
              {pendingHandoverAmount > 0 && (
                <div className="text-[10px] font-bold text-amber-400 mt-0.5">
                  ⏳ توريدات قيد مراجعة الإدارة: {pendingHandoverAmount.toLocaleString("ar-EG")} ج.م (تُخصم بعد الاعتماد)
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowHandoverModal(true)}
            disabled={!onHandover}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-xs disabled:opacity-50 ${
              cashLimitExceeded
                ? "bg-rose-600 hover:bg-rose-700 text-white animate-pulse"
                : "bg-indigo-600 hover:bg-indigo-700 text-white"
            }`}
          >
            توريد كاش
          </button>
        </div>

        {cashLimitExceeded && (
          <div className="mt-2.5 pt-2 border-t border-rose-200/80 flex items-center gap-1.5 text-[11px] font-bold text-rose-800">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>تنبيه أمني: تجاوزت سقف الكاش — البيع الجديد ممنوع في السيرفر لحد ما تورد المبلغ.</span>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between p-3 rounded-2xl bg-white border border-slate-200 text-xs shadow-2xs">
        <div className="flex items-center gap-2">
          <div
            className={`p-1.5 rounded-lg ${
              repGps?.isReal ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"
            }`}
          >
            <MapPin className="w-4 h-4" />
          </div>
          <div>
            <span className="font-bold text-slate-800 block">حالة التحقق الجغرافي (Anti-Spoof GPS)</span>
            <span className="text-[11px] text-slate-500">
              {!repGps?.isReal
                ? "إذن الموقع غير مفعّل أو جاري الالتقاط ⚠️"
                : repGps.accuracy > 150
                  ? `الدقة ${repGps.accuracy}م — أعلى من الحد المسموح (150م). تحرك لمكان مفتوح ⚠️`
                  : `الموقع الجغرافي حي ومؤكد ✅ (دقة ±${repGps.accuracy}م)`}
            </span>
          </div>
        </div>
        <span
          className={`px-2.5 py-1 rounded-full text-[10px] font-bold ${
            !repGps?.isReal || repGps.accuracy > 150
              ? "bg-rose-100 text-rose-800 border border-rose-200"
              : "bg-emerald-100 text-emerald-800 border border-emerald-200"
          }`}
        >
          {!repGps?.isReal ? "مغلق أمنياً" : repGps.accuracy > 150 ? "دقة منخفضة" : "جاهز للبيع"}
        </span>
      </div>

      {showHandoverModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl p-5 max-w-sm w-full space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h3 className="text-sm font-bold text-slate-900">إثبات توريد كاش للإدارة</h3>
              <button
                type="button"
                onClick={() => setShowHandoverModal(false)}
                className="text-xs text-slate-400 hover:text-slate-600 font-bold"
              >
                إلغاء
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-slate-700 font-bold block mb-1">المبلغ المورد (ج.م) *</label>
                <input
                  type="number"
                  min="1"
                  placeholder="مثال: 15000"
                  value={handoverAmount}
                  onChange={(e) => setHandoverAmount(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-sm font-bold text-slate-900"
                />
              </div>

              <div>
                <label className="text-slate-700 font-bold block mb-1">طريقة التوريد *</label>
                <select
                  value={handoverMethod}
                  onChange={(e) => setHandoverMethod(e.target.value as HandoverMethod)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 font-bold text-slate-800"
                >
                  <option value="INSTAPAY">تحويل إنستاباي (InstaPay)</option>
                  <option value="VODAFONE_CASH">فودافون كاش (Vodafone Cash)</option>
                  <option value="TREASURY">توريد يدوي لخزنة الفرع</option>
                </select>
              </div>

              <div>
                <label className="text-slate-700 font-bold block mb-1">رقم الإيصال / مرجع التحويل *</label>
                <input
                  type="text"
                  placeholder="رقم العملية أو اسم المستلم"
                  value={receiptReference}
                  onChange={(e) => setReceiptReference(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-slate-800"
                />
              </div>

              <button
                type="button"
                onClick={() => void submitHandover()}
                disabled={saving}
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-300 text-white font-bold text-xs shadow-sm mt-2"
              >
                {saving ? "جارٍ الإرسال..." : "تأكيد وإرسال إشعار للإدارة"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
