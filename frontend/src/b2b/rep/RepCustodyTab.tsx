import React, { useState, useEffect, useCallback, useMemo } from "react";
import { toast } from "sonner";
import { RepAntiTheftSuite, type HandoverMethod } from "./RepAntiTheftSuite";
import { repApi, makeClientId } from "../services/repApi";
import { enqueue, shouldQueueError } from "./repOfflineQueue";
import {
  Briefcase,
  CheckCircle2,
  Search,
  PackageCheck,
  QrCode,
  AlertTriangle,
  Plus,
  Minus,
  RotateCcw,
  ShieldAlert,
  RefreshCw,
} from "lucide-react";

interface RepGpsProp {
  lat: number;
  lng: number;
  accuracy: number;
  isReal: boolean;
}

interface CustodyItem {
  loadId: number;
  productId: number;
  name: string;
  category: string;
  requiresSerial: boolean;
  priceAtIssue: number;
  issuedQty: number;
  soldQty: number;
  returnedQty: number;
  damagedQty: number;
  remainingQty: number;
  availableUnits: Array<{ id: number; serialNumber: string }>;
}

interface PendingLoad {
  id: number;
  loadDate: string;
  totalValue: number;
  itemsCount: number;
  items: Array<{
    productId: number;
    name: string;
    quantity: number;
    priceAtIssue: number;
    serialNumber?: string | null;
  }>;
}

interface CustodySummary {
  totalIssuedValue: number;
  totalSalesCash: number;
  cashInHand: number;
  pendingHandoverAmount?: number;
  maxCashLimit: number;
  totalSoldCount: number;
  totalReturnedCount: number;
  totalDamagedCount: number;
  totalRemainingQty: number;
}

interface RecentSale {
  ledgerId: number;
  loadId: number;
  productName: string;
  quantity: number;
  executedPrice: number;
  priceAtIssue: number;
  serialNumber?: string | null;
  serverCreatedAt: string;
}

interface RepCustodyTabProps {
  repGps: RepGpsProp | null;
  maxCashLimit: number;
  readOnly?: boolean;
  /** معاينة الأدمن: السيرفر يسمح بقراءة عهدة مندوب آخر بهذا المعرّف فقط. */
  previewRepId?: number;
  onQueueChanged?: () => void;
}

function getAuthHeaders(): HeadersInit {
  const token = localStorage.getItem("erp_token");
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export const RepCustodyTab: React.FC<RepCustodyTabProps> = ({
  repGps,
  maxCashLimit,
  readOnly = false,
  previewRepId,
  onQueueChanged,
}) => {
  const [loading, setLoading] = useState(true);
  const [pendingLoads, setPendingLoads] = useState<PendingLoad[]>([]);
  const [items, setItems] = useState<CustodyItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [summary, setSummary] = useState<CustodySummary>({
    totalIssuedValue: 0,
    totalSalesCash: 0,
    cashInHand: 0,
    maxCashLimit,
    totalSoldCount: 0,
    totalReturnedCount: 0,
    totalDamagedCount: 0,
    totalRemainingQty: 0,
  });
  const [recentSales, setRecentSales] = useState<RecentSale[]>([]);

  const [selectedCategory, setSelectedCategory] = useState<string>("الكل");
  const [searchTerm, setSearchTerm] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);

  // نافذة تسجيل حركة على صنف من العهدة
  const [activeItem, setActiveItem] = useState<CustodyItem | null>(null);
  const [movementType, setMovementType] = useState<"sale" | "return" | "damaged">("sale");
  const [quantity, setQuantity] = useState<number>(1);
  const [executedPrice, setExecutedPrice] = useState<string>("");
  const [selectedUnitId, setSelectedUnitId] = useState<number | null>(null);
  const [notes, setNotes] = useState<string>("");

  // عرض QR لإثبات البيع بدون واتساب
  const [proofUrl, setProofUrl] = useState<string | null>(null);

  // فاتورة بيع واحدة بعدة أصناف
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [invoiceRows, setInvoiceRows] = useState<
    Array<{ productId: number; quantity: number; executedPrice: string }>
  >([]);
  const [invoiceNotes, setInvoiceNotes] = useState("");
  const [invoiceProofUrl, setInvoiceProofUrl] = useState<string | null>(null);

  const fetchCustody = useCallback(async () => {
    try {
      const query = readOnly && previewRepId ? `?repId=${previewRepId}` : "";
      const res = await fetch(`/api/rep/my-custody${query}`, { headers: getAuthHeaders() });
      if (!res.ok) {
        setLoading(false);
        return;
      }
      const json = await res.json();
      if (json?.success && json.data) {
        setPendingLoads(json.data.pendingConfirmLoads || []);
        setItems(json.data.items || []);
        setCategories(json.data.categories || []);
        if (json.data.summary) {
          setSummary({
            ...json.data.summary,
            cashInHand: Number(json.data.summary.cashInHand ?? json.data.summary.totalSalesCash ?? 0),
            pendingHandoverAmount: Number(json.data.summary.pendingHandoverAmount ?? 0),
            maxCashLimit: Number(json.data.summary.maxCashLimit ?? maxCashLimit ?? 0),
          });
        }
        setRecentSales(json.data.recentSales || []);
      }
    } catch (err) {
      console.warn("Failed to load rep custody:", err);
    } finally {
      setLoading(false);
    }
  }, [maxCashLimit, previewRepId, readOnly]);

  useEffect(() => {
    fetchCustody();
  }, [fetchCustody]);

  const handleConfirmLoad = async (loadId: number) => {
    if (readOnly) return toast.info("هذه معاينة للقراءة فقط");
    setSubmitting(true);
    try {
      const res = await fetch(`/api/rep/loads/${loadId}/confirm`, {
        method: "POST",
        headers: getAuthHeaders(),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "تعذر تأكيد الاستلام");
      toast.success(`تم تأكيد استلام الحمولة #${loadId} ودخولها عهدتك بنجاح ✅`);
      await fetchCustody();
    } catch (err: any) {
      toast.error(err?.message || "تعذر تأكيد الاستلام");
    } finally {
      setSubmitting(false);
    }
  };

  const openMovementModal = (item: CustodyItem, type: "sale" | "return" | "damaged") => {
    setActiveItem(item);
    setMovementType(type);
    setQuantity(1);
    setExecutedPrice(String(item.priceAtIssue || 0));
    setSelectedUnitId(item.requiresSerial ? (item.availableUnits[0]?.id ?? null) : null);
    setNotes("");
  };

  const handleRecordMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return toast.info("هذه معاينة للقراءة فقط");
    if (!activeItem) return;

    // الفحص النهائي في السيرفر؛ هنا تنبيه سريع فقط حتى لا يضيع وقت المندوب.
    if (
      movementType === "sale" &&
      summary.maxCashLimit > 0 &&
      summary.cashInHand >= summary.maxCashLimit
    ) {
      toast.error(
        `تم قفل البيع أمنياً: السقف ${summary.maxCashLimit.toLocaleString("ar-EG")} ج.م. وردّ الكاش أولاً.`
      );
      return;
    }

    if (activeItem.requiresSerial && !selectedUnitId) {
      toast.error("يرجى اختيار السيريال من القائمة بلمسة واحدة");
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        loadId: activeItem.loadId,
        productId: activeItem.productId,
        movementType,
        quantity: activeItem.requiresSerial ? 1 : quantity,
        unitId: activeItem.requiresSerial ? selectedUnitId : null,
        executedPrice: movementType === "sale" ? Number(executedPrice) : null,
        gpsLat: repGps?.isReal ? repGps.lat : null,
        gpsLng: repGps?.isReal ? repGps.lng : null,
        gpsAccuracy: repGps?.isReal ? repGps.accuracy : null,
        notes: notes.trim() || null,
      };

      const res = await fetch("/api/rep/movements", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "تعذر تسجيل الحركة");

      const flags: string[] = json.data?.flags || [];
      if (flags.length > 0) {
        toast.warning(`تم الحفظ مع تنبيه رقابي (${flags.join("، ")})`);
      } else {
        toast.success("تم تسجيل الحركة وتحديث رصيد عهدتك فوراً ✅");
      }

      if (movementType === "sale" && json.data?.entry?.id) {
        setProofUrl(json.data.proofUrl || (json.data.entry?.id ? `/api/custody/proof/${json.data.entry.id}` : null));
      }

      setActiveItem(null);
      await fetchCustody();
    } catch (err: any) {
      toast.error(err?.message || "تعذر تسجيل الحركة");
    } finally {
      setSubmitting(false);
    }
  };

  const openInvoiceModal = () => {
    const first = items.find((i) => !i.requiresSerial && i.remainingQty > 0) || items[0];
    setInvoiceRows(
      first
        ? [{ productId: first.productId, quantity: 1, executedPrice: String(first.priceAtIssue || 0) }]
        : []
    );
    setInvoiceNotes("");
    setShowInvoiceModal(true);
  };

  const handleRecordInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return toast.info("هذه معاينة للقراءة فقط");
    if (invoiceRows.length === 0) return toast.error("أضف صنفاً واحداً على الأقل");
    const payload = {
      items: invoiceRows.map((r) => ({
        loadId: items.find((i) => i.productId === r.productId)?.loadId,
        productId: r.productId,
        quantity: r.quantity,
        executedPrice: Number(r.executedPrice),
      })),
      notes: invoiceNotes.trim() || null,
      gpsLat: repGps?.isReal ? repGps.lat : null,
      gpsLng: repGps?.isReal ? repGps.lng : null,
      gpsAccuracy: repGps?.isReal ? repGps.accuracy : null,
    };
    if (payload.items.some((i) => !i.loadId)) return toast.error("اختر صنفاً صالحاً من العهدة");

    setSubmitting(true);
    try {
      const res = await fetch("/api/rep/sale-invoice", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "تعذر تسجيل فاتورة البيع");
      toast.success("تم تسجيل الفاتورة وإثباتها بنجاح ✅");
      setShowInvoiceModal(false);
      setInvoiceProofUrl(json.data.proofUrl || (json.data.saleId ? `/api/custody/sale-proof/${json.data.saleId}/invoice` : null));
      await fetchCustody();
    } catch (err: any) {
      toast.error(err?.message || "تعذر تسجيل فاتورة البيع");
    } finally {
      setSubmitting(false);
    }
  };

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      const matchCat = selectedCategory === "الكل" || item.category === selectedCategory;
      const matchSearch =
        !searchTerm.trim() ||
        item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        item.availableUnits.some((u) =>
          u.serialNumber.toLowerCase().includes(searchTerm.toLowerCase())
        );
      return matchCat && matchSearch;
    });
  }, [items, selectedCategory, searchTerm]);

  return (
    <div className="space-y-3 pb-6" dir="rtl">
      {/* 0. Anti-Theft Protection Suite (Cash Radar & GPS Lock) */}
      <RepAntiTheftSuite
        repGps={repGps}
        cashInHand={summary.cashInHand}
        pendingHandoverAmount={summary.pendingHandoverAmount}
        maxCashLimit={summary.maxCashLimit}
        onHandover={async ({ amount, method, reference }) => {
          if (readOnly) throw new Error("هذه معاينة للقراءة فقط");
          if (!repGps?.isReal) throw new Error("لازم GPS حي قبل تأكيد التوريد");
          const clientId = makeClientId("cash-handover");
          const payload = {
            clientId,
            amount,
            method: method as HandoverMethod,
            reference,
            gps: {
              latitude: repGps.lat,
              longitude: repGps.lng,
              accuracy: repGps.accuracy,
              timestamp: new Date().toISOString(),
            },
          };
          try {
            await repApi.createCashHandover(payload);
            toast.success("تم إرسال التوريد للإدارة — يُخصم من الكاش فور الاعتماد ✅");
          } catch (err) {
            if (!shouldQueueError(err)) throw err;
            enqueue("cash_handover", payload, clientId);
            onQueueChanged?.();
            toast.warning("لا يوجد اتصال — التوريد في سجل المزامنة وسيُرسل تلقائياً");
          }
          await fetchCustody();
        }}
      />
      {/* 1. بطاقة تأكيد استلام حمولة جديدة (status = 'open') */}
      {pendingLoads.map((load) => (
        <div
          key={load.id}
          className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 shadow-sm space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
              <div>
                <h3 className="text-xs font-extrabold text-amber-950">
                  حمولة جديدة بانتظار تأكيد استلامك (#<bdi dir="ltr">{load.id}</bdi>)
                </h3>
                <p className="text-[11px] text-amber-800">
                  {load.itemsCount} قطعة • القيمة المعتمدة: {load.totalValue.toLocaleString("ar-EG")} ج.م
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handleConfirmLoad(load.id)}
              className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm disabled:opacity-50"
            >
              <PackageCheck className="w-4 h-4" />
              <span>تأكيد الاستلام</span>
            </button>
          </div>

          <div className="bg-white/80 rounded-xl p-2.5 space-y-1 max-h-32 overflow-y-auto text-[11px] text-slate-700">
            {load.items.map((it, idx) => (
              <div key={idx} className="flex justify-between gap-2">
                <span>
                  <bdi dir="auto">{it.name}</bdi>{" "}
                  {it.serialNumber && (
                    <span className="font-mono text-[10px] text-indigo-700">
                      (<bdi dir="ltr">{it.serialNumber}</bdi>)
                    </span>
                  )}
                </span>
                <span className="font-bold shrink-0">×{it.quantity}</span>
              </div>
            ))}
          </div>
        </div>
      ))}

      {/* 2. ملخص الوردية / التسوية اليومية للمندوب */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <Briefcase className="w-4 h-4 text-blue-600" />
            <h2 className="text-xs font-extrabold text-slate-800">ملخص عهدة الوردية الحالية</h2>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={openInvoiceModal}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              فاتورة متعددة
            </button>
            <button
              type="button"
              onClick={fetchCustody}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              title="تحديث العهدة"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-2 text-center">
          <div className="p-2 rounded-xl bg-blue-50 border border-blue-100">
            <span className="text-[10px] text-blue-700 block">المتبقي</span>
            <span className="text-sm font-black text-blue-900">{summary.totalRemainingQty}</span>
          </div>
          <div className="p-2 rounded-xl bg-emerald-50 border border-emerald-100">
            <span className="text-[10px] text-emerald-700 block">المباع</span>
            <span className="text-sm font-black text-emerald-900">{summary.totalSoldCount}</span>
          </div>
          <div className="p-2 rounded-xl bg-amber-50 border border-amber-100">
            <span className="text-[10px] text-amber-700 block">مرتجع/تالف</span>
            <span className="text-sm font-black text-amber-900">
              {summary.totalReturnedCount + summary.totalDamagedCount}
            </span>
          </div>
          <div className="p-2 rounded-xl bg-indigo-50 border border-indigo-100">
            <span className="text-[10px] text-indigo-700 block">الكاش</span>
            <span className="text-xs font-black text-indigo-900">
              {summary.totalSalesCash.toLocaleString("ar-EG")}
            </span>
          </div>
        </div>
      </div>

      {/* 3. بحث سريع + شريط فلترة بالتصنيفات (تصنيفات حمولته فقط) */}
      <div className="space-y-2">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="ابحث في أصناف حمولتك أو بالسيريال..."
            className="w-full pr-9 pl-3 py-2.5 rounded-xl bg-white border border-slate-200 text-xs focus:outline-hidden focus:border-blue-500"
          />
        </div>

        {categories.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {["الكل", ...categories].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 rounded-full text-[11px] font-bold whitespace-nowrap transition-colors ${
                  selectedCategory === cat
                    ? "bg-blue-600 text-white"
                    : "bg-white border border-slate-200 text-slate-600"
                }`}
              >
                <bdi dir="auto">{cat}</bdi>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 4. قائمة أصناف العهدة المؤكدة المفتوحة فقط */}
      <div className="space-y-2.5">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-400 bg-white rounded-2xl border border-slate-200">
            جاري تحميل عهدة المندوب...
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 bg-white rounded-2xl border border-slate-200">
            لا توجد أصناف متاحة في عهدتك المؤكدة حالياً.
          </div>
        ) : (
          filteredItems.map((item) => (
            <div
              key={`${item.loadId}-${item.productId}`}
              className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                    <bdi dir="auto">{item.category}</bdi> • حمولة #<bdi dir="ltr">{item.loadId}</bdi>
                  </span>
                  <h3 className="text-sm font-extrabold text-slate-900 mt-1">
                    <bdi dir="auto">{item.name}</bdi>
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    السعر المعتمد:{" "}
                    <span className="font-bold text-slate-800">
                      {item.priceAtIssue.toLocaleString("ar-EG")} ج.م
                    </span>
                  </p>
                </div>

                <div className="text-left shrink-0">
                  <span className="text-[10px] text-slate-500 block">المتبقي</span>
                  <span className="text-lg font-black text-blue-600">{item.remainingQty}</span>
                </div>
              </div>

              {item.requiresSerial && item.availableUnits.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-1">
                  {item.availableUnits.slice(0, 6).map((u) => (
                    <span
                      key={u.id}
                      className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-[10px] font-mono text-indigo-800"
                    >
                      <bdi dir="ltr">{u.serialNumber}</bdi>
                    </span>
                  ))}
                  {item.availableUnits.length > 6 && (
                    <span className="text-[10px] text-slate-500">
                      +{item.availableUnits.length - 6} أخرى
                    </span>
                  )}
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openMovementModal(item, "sale")}
                  className="py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>بيع</span>
                </button>
                <button
                  type="button"
                  onClick={() => openMovementModal(item, "return")}
                  className="py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-xs font-bold flex items-center justify-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>مرتجع</span>
                </button>
                <button
                  type="button"
                  onClick={() => openMovementModal(item, "damaged")}
                  className="py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold flex items-center justify-center gap-1"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>تالف</span>
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* 5. أحدث المبيعات مع إثبات البيع بدون واتساب */}
      {recentSales.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2">
          <h3 className="text-xs font-extrabold text-slate-800">أحدث مبيعات الوردية (إثبات QR)</h3>
          <div className="space-y-1.5">
            {recentSales.slice(0, 5).map((s) => (
              <div
                key={s.ledgerId}
                className="flex items-center justify-between text-[11px] p-2 rounded-xl bg-slate-50 border border-slate-100"
              >
                <div>
                  <span className="font-bold text-slate-800 block">
                    <bdi dir="auto">{s.productName}</bdi> (×{s.quantity})
                  </span>
                  <span className="text-slate-500">
                    المنفذ: {s.executedPrice} ج.م{" "}
                    {s.serialNumber && (
                      <span className="font-mono">
                        • <bdi dir="ltr">{s.serialNumber}</bdi>
                      </span>
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await fetch(`/api/rep/proof-link?ledgerId=${s.ledgerId}`, { headers: { ...(localStorage.getItem("erp_token") ? { Authorization: `Bearer ${localStorage.getItem("erp_token")}` } : {}) } });
                      const json = await res.json().catch(() => ({}));
                      if (res.ok && json?.data?.proofUrl) setProofUrl(json.data.proofUrl);
                      else alert(json?.error || "تعذر إنشاء رابط الإثبات");
                    } catch { alert("تعذر إنشاء رابط الإثبات"); }
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-indigo-50 text-indigo-700 font-bold flex items-center gap-1"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>إثبات</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* نافذة تسجيل حركة (بيع / مرتجع / تالف) */}
      {activeItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end justify-center p-3">
          <form
            onSubmit={handleRecordMovement}
            className="w-full max-w-md bg-white rounded-3xl p-5 space-y-3.5 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div>
                <h4 className="text-sm font-extrabold text-slate-900">
                  {movementType === "sale"
                    ? "تسجيل عملية بيع"
                    : movementType === "return"
                      ? "تسجيل مرتجع"
                      : "تسجيل تالف"}
                </h4>
                <p className="text-xs text-slate-500">
                  <bdi dir="auto">{activeItem.name}</bdi>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveItem(null)}
                className="text-xs font-bold text-slate-500 px-2 py-1"
              >
                إغلاق
              </button>
            </div>

            {activeItem.requiresSerial ? (
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700 block">
                  اختر الرقم التسلسلي بلمسة واحدة:
                </label>
                <div className="grid grid-cols-2 gap-1.5 max-h-36 overflow-y-auto">
                  {activeItem.availableUnits.map((u) => (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => setSelectedUnitId(u.id)}
                      className={`p-2 rounded-xl border text-xs font-mono text-center transition-all ${
                        selectedUnitId === u.id
                          ? "bg-blue-600 text-white border-blue-600 font-bold"
                          : "bg-slate-50 text-slate-800 border-slate-200"
                      }`}
                    >
                      <bdi dir="ltr">{u.serialNumber}</bdi>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between bg-slate-50 p-3 rounded-2xl border border-slate-200">
                <span className="text-xs font-bold text-slate-700">
                  الكمية (المتاح: {activeItem.remainingQty}):
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="w-8 h-8 rounded-lg bg-white border border-slate-300 flex items-center justify-center"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <span className="w-8 text-center text-sm font-black">{quantity}</span>
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.min(activeItem.remainingQty, q + 1))}
                    className="w-8 h-8 rounded-lg bg-white border border-slate-300 flex items-center justify-center"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {movementType === "sale" && (
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  سعر البيع الفعلي للقطعة (المعتمد: {activeItem.priceAtIssue} ج.م):
                </label>
                <input
                  type="number"
                  step="any"
                  required
                  value={executedPrice}
                  onChange={(e) => setExecutedPrice(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-300 text-sm font-mono"
                />
              </div>
            )}

            <div>
              <label className="text-xs font-bold text-slate-700 block mb-1">ملاحظات (اختياري):</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="اسم المحل أو سبب المرتجع..."
                className="w-full p-2.5 rounded-xl border border-slate-200 text-xs"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs disabled:opacity-50"
            >
              {submitting ? "جاري التسجيل..." : "تأكيد وحفظ الحركة"}
            </button>
          </form>
        </div>
      )}

      {/* نافذة إثبات البيع QR للعميل بدون واتساب */}
      {proofUrl && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-5 max-w-xs w-full text-center space-y-3 shadow-2xl">
            <QrCode className="w-10 h-10 text-indigo-600 mx-auto" />
            <h4 className="text-sm font-extrabold text-slate-900">فاتورة البيع (PDF)</h4>
            <p className="text-[11px] text-slate-500">
              امسح الكود أو افتح الرابط — سيُفتح ملف PDF (فاتورة) يحتوي السعر والتفاصيل:
            </p>
            <img
              alt="QR Proof"
              className="w-40 h-40 mx-auto rounded-xl border border-slate-200"
              src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(
                (proofUrl.startsWith('http') ? proofUrl : `${window.location.origin}${proofUrl}`)
              )}`}
            />
            <a
              href={proofUrl}
              target="_blank"
              rel="noreferrer"
              className="block text-[11px] font-mono text-indigo-600 underline break-all"
            >
              {proofUrl}
            </a>
            <button
              type="button"
              onClick={() => setProofUrl(null)}
              className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}

      {/* نافذة فاتورة بيع متعددة الأصناف */}
      {showInvoiceModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-end justify-center p-3">
          <form
            onSubmit={handleRecordInvoice}
            className="w-full max-w-md bg-white rounded-3xl p-5 space-y-3.5 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">فاتورة بيع — عدة أصناف</h3>
                <p className="text-[11px] text-slate-500">كل الأصناف هنا هتطلع في إثبات QR واحد</p>
              </div>
              <button
                type="button"
                onClick={() => setShowInvoiceModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            {invoiceRows.map((row, idx) => (
              <div key={idx} className="rounded-2xl border border-slate-200 p-3 space-y-2 bg-slate-50/60">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-slate-700">الصنف {idx + 1}</span>
                  {invoiceRows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setInvoiceRows((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-[11px] font-bold text-rose-600"
                    >
                      حذف
                    </button>
                  )}
                </div>
                <select
                  value={row.productId}
                  onChange={(e) => {
                    const p = items.find((i) => i.productId === Number(e.target.value));
                    setInvoiceRows((prev) =>
                      prev.map((r, i) =>
                        i === idx
                          ? { ...r, productId: Number(e.target.value), executedPrice: String(p?.priceAtIssue || 0) }
                          : r
                      )
                    );
                  }}
                  className="w-full p-2 rounded-xl border border-slate-200 text-xs bg-white"
                >
                  {items
                    .filter((i) => i.remainingQty > 0)
                    .map((i) => (
                      <option key={i.productId} value={i.productId}>
                        {i.name} (متاح {i.remainingQty})
                      </option>
                    ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-[11px] text-slate-600">
                    الكمية
                    <input
                      type="number"
                      min={1}
                      value={row.quantity}
                      onChange={(e) =>
                        setInvoiceRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, quantity: Number(e.target.value) } : r))
                        )
                      }
                      className="w-full mt-1 p-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </label>
                  <label className="text-[11px] text-slate-600">
                    سعر البيع
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={row.executedPrice}
                      onChange={(e) =>
                        setInvoiceRows((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, executedPrice: e.target.value } : r))
                        )
                      }
                      className="w-full mt-1 p-2 rounded-xl border border-slate-200 text-xs"
                    />
                  </label>
                </div>
              </div>
            ))}

            <button
              type="button"
              onClick={() => {
                const used = invoiceRows.map((r) => r.productId);
                const next = items.find((i) => i.remainingQty > 0 && !used.includes(i.productId));
                if (!next) return toast.error("لا توجد أصناف إضافية متاحة في عهدتك");
                setInvoiceRows((prev) => [
                  ...prev,
                  { productId: next.productId, quantity: 1, executedPrice: String(next.priceAtIssue || 0) },
                ]);
              }}
              className="w-full py-2 rounded-xl border border-dashed border-emerald-300 text-emerald-700 text-xs font-bold flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> إضافة صنف آخر
            </button>

            <label className="block text-[11px] text-slate-600">
              ملاحظات (اختياري)
              <input
                value={invoiceNotes}
                onChange={(e) => setInvoiceNotes(e.target.value)}
                placeholder="اسم المحل / العميل..."
                className="w-full mt-1 p-2 rounded-xl border border-slate-200 text-xs"
              />
            </label>

            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] text-slate-500">الإجمالي</span>
              <span className="text-sm font-black text-slate-900">
                {invoiceRows
                  .reduce((sum, r) => sum + (Number(r.executedPrice) || 0) * (Number(r.quantity) || 0), 0)
                  .toLocaleString("ar-EG")} ج.م
              </span>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs disabled:opacity-50"
            >
              {submitting ? "جاري التسجيل..." : "تأكيد وحفظ الفاتورة"}
            </button>
          </form>
        </div>
      )}

      {/* إثبات الفاتورة متعددة الأصناف */}
      {invoiceProofUrl && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-5 max-w-xs w-full text-center space-y-3 shadow-2xl">
            <QrCode className="w-10 h-10 text-emerald-600 mx-auto" />
            <h4 className="text-sm font-extrabold text-slate-900">إثبات فاتورة البيع</h4>
            <p className="text-[11px] text-slate-500">امسح الكود لعرض كل أصناف الفاتورة وأسعارها:</p>
            <img
              alt="Invoice Proof QR"
              className="w-40 h-40 mx-auto rounded-xl border border-slate-200"
              src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(
                (invoiceProofUrl.startsWith('http') ? invoiceProofUrl : `${window.location.origin}${invoiceProofUrl}`)
              )}`}
            />
            <a
              href={invoiceProofUrl || "#"}
              target="_blank"
              rel="noreferrer"
              className="block text-[11px] font-mono text-emerald-700 underline break-all"
            >
              {invoiceProofUrl}
            </a>
            <button
              type="button"
              onClick={() => setInvoiceProofUrl(null)}
              className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold"
            >
              إغلاق
            </button>
          </div>
        </div>
      )}
    </div>
  );
};


