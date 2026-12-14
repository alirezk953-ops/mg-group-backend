import React, { useState, useEffect, useCallback, useMemo } from "react";
import { toast } from "sonner";
import {
  Briefcase,
  AlertTriangle,
  Wallet,
  ShieldAlert,
  CheckCircle2,
  Plus,
  RefreshCw,
  Trash2,
  PackageCheck,
} from "lucide-react";

interface CustodyMetrics {
  openCustodyValue: number;
  cashDueFromReps: number;
  flaggedCount: number;
  shortageCount: number;
  totalShortageValue: number;
  activeLoadsCount: number;
  pendingApprovalCount: number;
  pendingApprovalLoads: any[];
  activeLoads: any[];
  flaggedMovements: any[];
}

interface RepOption {
  id: number;
  name: string;
  role: string;
}

interface ProductOption {
  id: number;
  name: string;
  price: number;
  wholesalePrice?: number | null;
  stock: number;
  requiresSerial: boolean;
  units?: { id: number; serialNumber: string; status: string }[];
}

interface DraftItem {
  // 0/"" يعني لسه المستخدم ما اختارش صنف.
  productId: number | "";
  quantity: number;
  // السيرفر هو من يحسب سعر الصرف؛ الواجهة تختار نوع السعر فقط.
  priceType: "RETAIL" | "WHOLESALE";
  unitSerialsText: string;
}

/** توحيد الحروف العربية والإنجليزية عشان البحث يشتغل مع أول حرف حتى لو مشكّل أو بمدّ. */
const normalizeSearch = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/[\u064B-\u065F\u0670]/g, "")
    .replace(/[أإآا]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .toLowerCase()
    .trim();

function ProductPicker({
  products,
  value,
  onChange,
  autoFocus = false,
}: {
  products: ProductOption[];
  value: number | "";
  onChange: (productId: number | "") => void;
  autoFocus?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const selected = products.find((p) => p.id === value) || null;

  const normalizedQuery = normalizeSearch(query);
  const matches = useMemo(() => {
    if (!normalizedQuery) return [];
    const starts: ProductOption[] = [];
    const contains: ProductOption[] = [];
    for (const product of products) {
      const name = normalizeSearch(product.name);
      if (name.startsWith(normalizedQuery)) starts.push(product);
      else if (name.includes(normalizedQuery)) contains.push(product);
    }
    return [...starts, ...contains].slice(0, 40);
  }, [products, normalizedQuery]);

  useEffect(() => {
    setHighlight(0);
  }, [normalizedQuery]);

  const choose = (product: ProductOption) => {
    onChange(product.id);
    setQuery("");
    setOpen(false);
  };

  return (
    <div className="relative flex-1">
      <input
        type="text"
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        value={open ? query : selected?.name || ""}
        placeholder="اكتب أول حرف من اسم المنتج..."
        onFocus={() => {
          setQuery("");
          setOpen(true);
          setHighlight(0);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onBlur={() => window.setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setHighlight((h) => Math.min(h + 1, Math.max(matches.length - 1, 0)));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHighlight((h) => Math.max(h - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const target = matches[highlight];
            if (target) choose(target);
          } else if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-800 placeholder:font-normal placeholder:text-slate-400"
      />
      {open && (
        <div className="absolute z-40 top-full mt-1 w-full max-h-60 overflow-auto rounded-xl border border-slate-200 bg-white shadow-xl">
          {!normalizedQuery ? (
            <div className="px-3 py-2.5 text-[11px] text-slate-500">اكتب أول حرف أو كلمة من اسم المنتج...</div>
          ) : matches.length === 0 ? (
            <div className="px-3 py-2.5 text-[11px] text-rose-500">مفيش منتج مطابق — جرّب حرف تاني.</div>
          ) : (
            matches.map((product, index) => (
              <button
                type="button"
                key={product.id}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(product)}
                className={`w-full text-right px-3 py-2 text-[11px] flex items-center justify-between gap-2 ${
                  index === highlight ? "bg-indigo-50 text-indigo-700" : "text-slate-700 hover:bg-slate-50"
                }`}
              >
                <span className="truncate font-bold">{product.name}</span>
                <span className="shrink-0 text-[10px] text-slate-400">
                  {Number(product.price || 0).toLocaleString()} ج.م
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export function CustodyManagerPage() {
  const [metrics, setMetrics] = useState<CustodyMetrics | null>(null);
  const [cashHandovers, setCashHandovers] = useState<any[]>([]);
  const [handoverNotes, setHandoverNotes] = useState<Record<number, string>>({});
  const [reps, setReps] = useState<RepOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  // Issue Load Modal State
  const [showIssueModal, setShowIssueModal] = useState<boolean>(false);
  const [selectedRepId, setSelectedRepId] = useState<number | "">("");
  const [maxValueLimit, setMaxValueLimit] = useState<number>(50000);
  const [draftItems, setDraftItems] = useState<DraftItem[]>([]);
  const [submitting, setSubmitting] = useState<boolean>(false);

  // Settle Load Modal State
  const [settleLoadTarget, setSettleLoadTarget] = useState<any | null>(null);
  const [actualReturns, setActualReturns] = useState<Record<number, number>>({});

  const token = localStorage.getItem("erp_token");
  const authHeaders = useCallback(() => {
    return {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token || ""}`,
    };
  }, [token]);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [metRes, repsRes, prodRes, handoversRes] = await Promise.all([
        fetch("/api/custody/dashboard-metrics", { headers: authHeaders() }),
        fetch("/api/staff", { headers: authHeaders() }),
        fetch("/api/custody/products", { headers: authHeaders() }),
        fetch("/api/rep-admin/cash-handovers", { headers: authHeaders() }),
      ]);

      if (metRes.ok) {
        const json = await metRes.json();
        if (json.success) setMetrics(json.data);
      }
      if (handoversRes.ok) {
        const json = await handoversRes.json();
        if (json.success) setCashHandovers(json.handovers || []);
      }
      if (repsRes.ok) {
        const json = await repsRes.json();
        const repUsers = Array.isArray(json)
          ? json.filter((s: any) => (s.role === "DELIVERY" && s.staffType !== "DRIVER") || s.role === "EMPLOYEE")
          : [];
        setReps(repUsers);
        if (repUsers.length > 0 && selectedRepId === "") {
          setSelectedRepId(repUsers[0].id);
        }
      }
      if (prodRes.ok) {
        const json = await prodRes.json();
        // السيرفر يرجّع الأصناف في data (وليس products) — لازم نقرأهم من هنا عشان نقدر نصدر عهدة.
        if (json.success) setProducts(json.data || json.products || []);
      }
    } catch (err: any) {
      console.error("Fetch custody manager error:", err);
    } finally {
      setLoading(false);
    }
  }, [authHeaders, selectedRepId]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  /** السعر المعروض للإجمالي التقديري؛ السيرفر يحسب السعر الفعلي عند الصرف. */
  const priceFor = (item: DraftItem) => {
    const product = products.find((x) => x.id === item.productId);
    if (!product) return 0;
    return item.priceType === "WHOLESALE" && product.wholesalePrice
      ? Number(product.wholesalePrice)
      : Number(product.price || 0);
  };

  const handleAddDraftItem = () => {
    if (products.length === 0) return;
    setDraftItems((prev) => [
      ...prev,
      {
        productId: "",
        quantity: 1,
        priceType: "RETAIL",
        unitSerialsText: "",
      },
    ]);
  };

  const handleRemoveDraftItem = (index: number) => {
    setDraftItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleDraftChange = (index: number, field: keyof DraftItem, val: any) => {
    setDraftItems((prev) => {
      const copy = [...prev];
      const item = { ...copy[index] };
      if (field === "productId") {
        item.productId = val === "" || val === null ? "" : Number(val);
      } else if (field === "quantity") {
        item.quantity = Math.max(1, Number(val) || 1);
      } else if (field === "priceType") {
        item.priceType = val === "WHOLESALE" ? "WHOLESALE" : "RETAIL";
      } else if (field === "unitSerialsText") {
        item.unitSerialsText = String(val);
      }
      copy[index] = item;
      return copy;
    });
  };

  const calculateDraftTotal = () => draftItems.reduce((sum, it) => sum + it.quantity * priceFor(it), 0);

  const handleIssueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRepId) {
      toast.error("يرجى اختيار المندوب");
      return;
    }
    if (draftItems.length === 0) {
      toast.error("يرجى إضافة صنف واحد على الأقل");
      return;
    }
    const missingProductIndex = draftItems.findIndex((it) => !it.productId);
    if (missingProductIndex >= 0) {
      toast.error(`اكتب أول حرف من اسم المنتج واختر الصنف رقم ${missingProductIndex + 1}`);
      return;
    }

    setSubmitting(true);
    try {
      const itemsPayload = draftItems.map((it) => {
        const serList = it.unitSerialsText
          .split(/[\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        return {
          productId: Number(it.productId),
          quantity: it.quantity,
          priceType: it.priceType,
          serialNumbers: serList.length > 0 ? serList : undefined,
        };
      });

      const res = await fetch("/api/custody/loads", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          repId: Number(selectedRepId),
          maxValueLimit: Number(maxValueLimit),
          items: itemsPayload,
        }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "فشل صرف الحمولة");

      // السيرفر يرجّع الحمولة داخل data (وليس load).
      const issuedLoad = json.data;
      if (issuedLoad?.status === "pending_approval") {
        toast.warning(
          `الحمولة #${issuedLoad.id} تجاوزت سقف القيمة (${Number(issuedLoad.totalValue || 0).toLocaleString()} ج.م) وتم حفظها كمعلقة بانتظار اعتماد الإدارة.`
        );
      } else {
        toast.success(
          `تم صرف الحمولة #${issuedLoad?.id ?? "?"} بنجاح وهي مفتوحة الآن بانتظار استلام المندوب!`
        );
      }

      setShowIssueModal(false);
      setDraftItems([]);
      await fetchAll();
    } catch (err: any) {
      toast.error(err?.message || "فشل صرف الحمولة");
    } finally {
      setSubmitting(false);
    }
  };

  const handleReviewHandover = async (handoverId: number, decision: "APPROVE" | "REJECT") => {
    const label = decision === "APPROVE" ? "اعتماد" : "رفض";
    if (!confirm(`هل أنت متأكد من ${label} طلب توريد الكاش #${handoverId}؟`)) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/rep-admin/cash-handovers/${handoverId}/review`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          decision,
          note: (handoverNotes[handoverId] || "").trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `تعذر ${label} التوريد`);
      toast.success(
        decision === "APPROVE"
          ? `تم اعتماد توريد الكاش #${handoverId} وخصمه من ذمة المندوب ✅`
          : `تم رفض توريد الكاش #${handoverId}`
      );
      await fetchAll();
    } catch (err: any) {
      toast.error(err?.message || `تعذر ${label} التوريد`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveLoad = async (loadId: number) => {
    if (!confirm(`هل أنت متأكد من اعتماد الحمولة #${loadId} وتفعيلها للمندوب؟`)) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/custody/loads/${loadId}/approve`, {
        method: "POST",
        headers: authHeaders(),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "تعذر الاعتماد");
      toast.success(`تم اعتماد الحمولة #${loadId} وتفعيلها للمندوب ✅`);
      await fetchAll();
    } catch (err: any) {
      toast.error(err?.message || "تعذر الاعتماد");
    } finally {
      setSubmitting(false);
    }
  };

  const openSettleModal = (load: any) => {
    const initial: Record<number, number> = {};
    const productAgg = new Map<number, number>();
    for (const e of load.ledgerEntries || []) {
      const prev = productAgg.get(e.productId) || 0;
      if (e.movementType === "issue") productAgg.set(e.productId, prev + e.quantity);
      else if (["sale", "return", "damaged"].includes(e.movementType)) {
        productAgg.set(e.productId, prev - e.quantity);
      }
    }
    productAgg.forEach((rem, pid) => {
      initial[pid] = Math.max(0, rem);
    });
    setActualReturns(initial);
    setSettleLoadTarget(load);
  };

  const handleSettleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleLoadTarget) return;
    setSubmitting(true);
    try {
      const actualItems = Object.entries(actualReturns).map(([pid, qty]) => ({
        productId: Number(pid),
        actualReturnedQty: Number(qty),
      }));

      const res = await fetch(`/api/custody/loads/${settleLoadTarget.id}/settle`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ actualItems }),
      });

      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "فشل تسوية الحمولة");

      // السيرفر يرجّع { load, shortages } داخل data.
      const shortages: Array<{ shortage: number; value: number }> = json.data?.shortages || [];
      if (shortages.length > 0) {
        const shortageQty = shortages.reduce((sum, s) => sum + Math.abs(s.shortage), 0);
        const shortageValue = shortages.reduce((sum, s) => sum + Math.abs(s.value), 0);
        toast.warning(
          `تمت التسوية مع رصد عجز بمقدار ${shortageQty} قطعة (بقيمة ${shortageValue.toLocaleString()} ج.م) وتم قيدها في سجل العهدة.`
        );
      } else {
        toast.success(`تمت تسوية الحمولة #${settleLoadTarget.id} وإغلاقها بدون أي عجز مخزني! 🎉`);
      }

      setSettleLoadTarget(null);
      await fetchAll();
    } catch (err: any) {
      toast.error(err?.message || "فشل تسوية الحمولة");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div dir="rtl" className="space-y-6 pb-12 font-sans">
      {/* Main Custody Header */}
      <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-3.5 rounded-2xl bg-indigo-50 text-indigo-600 border border-indigo-100">
            <Briefcase className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-black text-slate-900">
              العهدة وتوريد الكاش والتسويات اليومية
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              صرف حمولات السيارات، اعتماد طلبات توريد الكاش من المناديب، وجرد وتسوية نهاية اليوم.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start md:self-center">
          <button
            type="button"
            onClick={fetchAll}
            className="px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>تحديث</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (draftItems.length === 0 && products.length > 0) handleAddDraftItem();
              setShowIssueModal(true);
            }}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm shadow-indigo-600/20"
          >
            <Plus className="w-4 h-4" />
            <span>صرف حمولة جديدة</span>
          </button>
        </div>
      </div>

      {/* CUSTODY OPERATIONS */}
          <div className="text-sm font-bold text-slate-700">مؤشرات المخاطر وحركات الحمولات</div>

          {/* KPI Risk Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-xs">
              <div className="flex items-center justify-between text-slate-500 text-xs mb-1 font-bold">
                <span>إجمالي العهدة المفتوحة بالشارع</span>
                <Wallet className="w-4 h-4 text-indigo-500" />
              </div>
              <div className="text-xl font-black text-slate-900">
                {(metrics?.openCustodyValue || 0).toLocaleString()} <span className="text-xs font-normal">ج.م</span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                في {metrics?.activeLoadsCount || 0} حمولة جارية مع المناديب
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-xs">
              <div className="flex items-center justify-between text-slate-500 text-xs mb-1 font-bold">
                <span>الكاش المستحق في ذمة المناديب</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="text-xl font-black text-emerald-600">
                {(metrics?.cashDueFromReps || 0).toLocaleString()} <span className="text-xs font-normal">ج.م</span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1">محصل من عمليات البيع الميداني اليوم</div>
            </div>

            <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-xs">
              <div className="flex items-center justify-between text-slate-500 text-xs mb-1 font-bold">
                <span>عمليات مرفوع عليها تحذير (Flags)</span>
                <ShieldAlert className="w-4 h-4 text-amber-500" />
              </div>
              <div className="text-xl font-black text-amber-600">{metrics?.flaggedCount || 0}</div>
              <div className="text-[11px] text-slate-400 mt-1">فروق أسعار معتمدة أو بعد عن موقع المحل</div>
            </div>

            <div className="p-4 rounded-2xl bg-white border border-slate-200/80 shadow-xs">
              <div className="flex items-center justify-between text-slate-500 text-xs mb-1 font-bold">
                <span>عجز الجرد والتسويات</span>
                <AlertTriangle className="w-4 h-4 text-rose-500" />
              </div>
              <div className="text-xl font-black text-rose-600">
                {(metrics?.totalShortageValue || 0).toLocaleString()} <span className="text-xs font-normal">ج.م</span>
              </div>
              <div className="text-[11px] text-slate-400 mt-1">{metrics?.shortageCount || 0} صنف به عجز مثبت بالدفتر</div>
            </div>
          </div>

          {/* Pending Cash Handovers Review */}
          {(() => {
            const pendingHandovers = cashHandovers.filter((h) => h.status === "PENDING_REVIEW");
            const recentReviewed = cashHandovers.filter((h) => h.status !== "PENDING_REVIEW").slice(0, 8);
            if (pendingHandovers.length === 0 && recentReviewed.length === 0) return null;
            const methodLabel: Record<string, string> = {
              INSTAPAY: "إنستاباي",
              VODAFONE_CASH: "فودافون كاش",
              TREASURY: "خزنة الفرع",
            };
            return (
              <div className="p-5 rounded-2xl bg-white border border-slate-200/90 shadow-xs space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-slate-900 font-black text-sm">
                    <Wallet className="w-4 h-4 text-indigo-600" />
                    <span>مراجعة توريدات الكاش من المناديب</span>
                    {pendingHandovers.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-black">
                        {pendingHandovers.length} بانتظار الاعتماد
                      </span>
                    )}
                  </div>
                </div>

                {pendingHandovers.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {pendingHandovers.map((h) => (
                      <div key={h.id} className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-black text-slate-900 text-sm">
                              {h.rep?.name || `مندوب #${h.repId}`}
                            </div>
                            <div className="text-xs text-slate-600 mt-0.5">
                              {methodLabel[h.method] || h.method} • مرجع:{" "}
                              <span className="font-mono font-bold text-slate-800" dir="ltr">
                                {h.reference}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              {new Date(h.createdAt).toLocaleString("ar-EG")}
                            </div>
                          </div>
                          <div className="text-left shrink-0">
                            <span className="text-base font-black text-emerald-700">
                              {Number(h.amount).toLocaleString("ar-EG")} ج.م
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            placeholder="ملاحظة مراجعة (اختياري)..."
                            value={handoverNotes[h.id] || ""}
                            onChange={(e) =>
                              setHandoverNotes((prev) => ({ ...prev, [h.id]: e.target.value }))
                            }
                            className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                          />
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleReviewHandover(h.id, "APPROVE")}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold"
                          >
                            اعتماد
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => handleReviewHandover(h.id, "REJECT")}
                            className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold"
                          >
                            رفض
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-slate-500">لا توجد توريدات معلقة للمراجعة حالياً.</div>
                )}

                {recentReviewed.length > 0 && (
                  <div className="pt-2 border-t border-slate-100">
                    <div className="text-[11px] font-bold text-slate-500 mb-1.5">آخر التوريدات المراجعة:</div>
                    <div className="flex flex-wrap gap-2">
                      {recentReviewed.map((h) => (
                        <span
                          key={h.id}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${
                            h.status === "APPROVED"
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                              : "bg-rose-50 text-rose-800 border-rose-200"
                          }`}
                        >
                          {h.rep?.name}: {Number(h.amount).toLocaleString("ar-EG")} ج.م (
                          {h.status === "APPROVED" ? "معتمد" : "مرفوض"})
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Pending Approval Section */}
          {metrics?.pendingApprovalLoads && metrics.pendingApprovalLoads.length > 0 && (
            <div className="p-5 rounded-2xl bg-amber-50/80 border border-amber-200 space-y-3">
              <div className="flex items-center gap-2 text-amber-900 font-black text-sm">
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                <span>حمولات بانتظار الاعتماد الإداري لتجاوز سقف القيمة ({metrics.pendingApprovalLoads.length})</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {metrics.pendingApprovalLoads.map((load: any) => (
                  <div key={load.id} className="p-3.5 bg-white rounded-xl border border-amber-200/60 shadow-xs flex justify-between items-center">
                    <div>
                      <div className="font-bold text-slate-900 text-sm">حمولة #{load.id} للمندوب: {load.rep?.name}</div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        القيمة الإجمالية: <b className="text-amber-700">{load.totalValue?.toLocaleString()} ج.م</b> (الحد المسموح: {load.maxValueLimit?.toLocaleString()} ج.م)
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => handleApproveLoad(load.id)}
                      className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors"
                    >
                      اعتماد وتفعيل
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Active Loads Table */}
          <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-xs space-y-4">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <PackageCheck className="w-4 h-4 text-indigo-600" />
              <span>الحمولات المفتوحة والجارية في الميدان</span>
            </h2>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-bold">
                    <th className="py-3 px-2">رقم الحمولة</th>
                    <th className="py-3 px-2">المندوب</th>
                    <th className="py-3 px-2">تاريخ الصرف</th>
                    <th className="py-3 px-2">الحالة</th>
                    <th className="py-3 px-2">القيمة الإجمالية</th>
                    <th className="py-3 px-2 text-center">الإجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {metrics?.activeLoads && metrics.activeLoads.length > 0 ? (
                    metrics.activeLoads.map((load: any) => (
                      <tr key={load.id} className="hover:bg-slate-50/60 transition-colors">
                        <td className="py-3 px-2 font-mono font-bold text-indigo-600">#{load.id}</td>
                        <td className="py-3 px-2 font-bold text-slate-800">{load.repName || "مندوب"}</td>
                        <td className="py-3 px-2 text-slate-500">
                          {new Date(load.loadDate).toLocaleDateString("ar-EG")}
                        </td>
                        <td className="py-3 px-2">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                              load.status === "confirmed"
                                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                : "bg-amber-50 text-amber-700 border border-amber-200"
                            }`}
                          >
                            {load.status === "confirmed" ? "مؤكدة مع المندوب" : "بانتظار استلام المندوب"}
                          </span>
                        </td>
                        <td className="py-3 px-2 font-bold text-slate-900">
                          {load.totalValue?.toLocaleString()} ج.م
                        </td>
                        <td className="py-3 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => openSettleModal(load)}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors"
                          >
                            تسوية وجرد
                          </button>
                        </td>
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400 text-xs">
                        لا توجد حمولات مفتوحة حالياً بالخارج.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

      {/* Issue Modal */}
      {showIssueModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 max-w-2xl w-full shadow-2xl max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-black text-slate-900 mb-1">صرف حمولة عهدة جديدة لمندوب</h2>
            <p className="text-xs text-slate-500 mb-6">حدد المندوب وسقف القيمة والأصناف المصروفة له.</p>

            <form onSubmit={handleIssueSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">اختيار المندوب *</label>
                  <select
                    value={selectedRepId}
                    onChange={(e) => setSelectedRepId(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800"
                  >
                    {reps.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">سقف القيمة المسموح (ج.م)</label>
                  <input
                    type="number"
                    value={maxValueLimit}
                    onChange={(e) => setMaxValueLimit(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800"
                  />
                </div>
              </div>

              {/* Items List */}
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                  <span>الأصناف والكميات المصروفة</span>
                  <button
                    type="button"
                    onClick={handleAddDraftItem}
                    className="text-indigo-600 hover:text-indigo-700 flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>إضافة صنف</span>
                  </button>
                </div>

                {draftItems.map((item, idx) => (
                  <div key={idx} className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                    <div className="flex items-center gap-2">
                      <ProductPicker
                        products={products}
                        value={item.productId}
                        onChange={(productId) => handleDraftChange(idx, "productId", productId)}
                        autoFocus={idx === draftItems.length - 1}
                      />
                      <input
                        type="number"
                        min="1"
                        value={item.quantity}
                        onChange={(e) => handleDraftChange(idx, "quantity", e.target.value)}
                        placeholder="الكمية"
                        className="w-20 bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-xs text-center font-bold text-slate-800"
                      />
                      <select
                        value={item.priceType}
                        onChange={(e) => handleDraftChange(idx, "priceType", e.target.value)}
                        title="السيرفر هو من يحسب قيمة الصرف الفعلية"
                        className="bg-white border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-bold text-slate-800"
                      >
                        <option value="RETAIL">تجزئة</option>
                        <option value="WHOLESALE">جملة</option>
                      </select>
                      <button
                        type="button"
                        onClick={() => handleRemoveDraftItem(idx)}
                        className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>

                    <input
                      type="text"
                      placeholder="أرقام السيريال (اختياري، مفصولة بفاصلة)"
                      value={item.unitSerialsText}
                      onChange={(e) => handleDraftChange(idx, "unitSerialsText", e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-[11px] text-slate-700"
                    />
                  </div>
                ))}
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-between">
                <div>
                  <div className="text-[10px] text-slate-400">إجمالي قيمة الحمولة</div>
                  <div className="text-base font-black text-indigo-600">
                    {calculateDraftTotal().toLocaleString()} ج.م
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowIssueModal(false)}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-sm"
                  >
                    صرف وتأكيد
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Settle Modal */}
      {settleLoadTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-2xl max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-black text-slate-900 mb-1">تسوية وجرد الحمولة #{settleLoadTarget.id}</h2>
            <p className="text-xs text-slate-500 mb-6">
              المندوب: {settleLoadTarget.repName || "مندوب"} — أدخل الكميات المرتجعة فعلياً للمخزن.
            </p>

            <form onSubmit={handleSettleSubmit} className="space-y-4">
              <div className="space-y-2">
                {Object.entries(actualReturns).map(([pid, qty]) => {
                  const prod = products.find((p) => p.id === Number(pid));
                  return (
                    <div key={pid} className="flex items-center justify-between p-3 bg-slate-50 rounded-xl border border-slate-200">
                      <div className="font-bold text-xs text-slate-800">{prod?.name || `صنف #${pid}`}</div>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-slate-500">المرتجع الفعلي:</span>
                        <input
                          type="number"
                          min="0"
                          value={qty}
                          onChange={(e) =>
                            setActualReturns((prev) => ({
                              ...prev,
                              [Number(pid)]: Number(e.target.value),
                            }))
                          }
                          className="w-20 bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs text-center font-bold text-slate-800"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setSettleLoadTarget(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-sm"
                >
                  إتمام التسوية وإغلاق الحمولة
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

