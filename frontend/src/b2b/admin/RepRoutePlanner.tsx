import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Copy,
  Loader2,
  MapPin,
  Plus,
  Route,
  Save,
  Search,
  Send,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  repAdminApi,
  type AdminRepOption,
  type RepRoute,
  type RouteMerchantOption,
} from "../services/repAdminApi";

type PlannedItem = {
  merchantId: number;
  businessName: string;
  phone: string;
  city: string;
  zoneName: string;
  note: string;
  hasLocation: boolean;
};

function cairoToday(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function previousDay(dateKey: string): string {
  const d = new Date(`${dateKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

function toPlannedItems(route: RepRoute | null): PlannedItem[] {
  return (route?.items ?? []).map((item) => ({
    merchantId: item.merchantId,
    businessName: item.businessName,
    phone: item.phone,
    city: [item.city, item.zoneName].filter(Boolean).join(" • "),
    zoneName: item.zoneName,
    note: item.note || "",
    hasLocation: item.latitude != null && item.longitude != null,
  }));
}

export function RepRoutePlanner() {
  const [reps, setReps] = useState<AdminRepOption[]>([]);
  const [repId, setRepId] = useState<number | "">("");
  const [date, setDate] = useState(cairoToday);
  const [cloneDate, setCloneDate] = useState(() => previousDay(cairoToday()));

  const [route, setRoute] = useState<RepRoute | null>(null);
  const [items, setItems] = useState<PlannedItem[]>([]);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");

  const [search, setSearch] = useState("");
  const [merchants, setMerchants] = useState<RouteMerchantOption[]>([]);
  const [pickedId, setPickedId] = useState<number | "">("");
  const [draggedId, setDraggedId] = useState<number | null>(null);

  // بحث المنطقة: اكتب «فيصل» أو «الجيزة» أو «سفاجا» → كل معارض المنطقة بـ GPS
  const [zoneQuery, setZoneQuery] = useState("");
  const [zoneResults, setZoneResults] = useState<RouteMerchantOption[]>([]);
  const [zoneLoading, setZoneLoading] = useState(false);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // إضافة سريعة للوكيشن/معرض جديد مباشرة من داخل خط السير (رابط خريطة أو إحداثيات)
  const [showQuickAdd, setShowQuickAdd] = useState(false);
  const [quickName, setQuickName] = useState("");
  const [quickPhone, setQuickPhone] = useState("");
  const [quickArea, setQuickArea] = useState("");
  const [quickMapInput, setQuickMapInput] = useState("");

  const parsedQuickCoords = useMemo(() => {
    const raw = quickMapInput.trim();
    if (!raw) return null;
    // يدعم: "30.165, 31.412" أو روابط Google Maps مثل ?q=30.165,31.412 أو @30.165,31.412 أو query=30.165,31.412
    const m = raw.match(/(-?\d{1,2}\.\d{3,})[,\s]+(-?\d{1,2}\.\d{3,})/);
    if (!m) return null;
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 21 || lat > 32 || lng < 24 || lng > 37) {
      return null;
    }
    return { lat, lng };
  }, [quickMapInput]);

  useEffect(() => {
    repAdminApi
      .reps()
      .then((list) => {
        setReps(list);
        if (list.length > 0) setRepId(list[0].id);
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      repAdminApi
        .routeMerchants(search)
        .then((list) => active && setMerchants(list))
        .catch(() => active && setMerchants([]));
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [search]);

  useEffect(() => {
    const q = zoneQuery.trim();
    if (!q) {
      setZoneResults([]);
      setZoneLoading(false);
      return;
    }
    let active = true;
    setZoneLoading(true);
    const timer = window.setTimeout(() => {
      repAdminApi
        .routeMerchants(q, 500)
        .then((list) => {
          if (!active) return;
          setZoneResults(list);
          setZoneLoading(false);
        })
        .catch(() => {
          if (!active) return;
          setZoneResults([]);
          setZoneLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [zoneQuery]);

  const loadRoute = useCallback(async () => {
    if (!repId) return;
    setLoading(true);
    setError("");
    try {
      const result = await repAdminApi.getRoute(Number(repId), date);
      setRoute(result.route);
      setItems(toPlannedItems(result.route));
      setTitle(result.route?.title || "");
      setNotes(result.route?.notes || "");
    } catch (err: any) {
      setError(err?.message || "فشل تحميل خط السير");
      setRoute(null);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [repId, date]);

  useEffect(() => {
    void loadRoute();
  }, [loadRoute]);

  const isPublished = route?.status === "PUBLISHED";

  const persist = async (nextItems: PlannedItem[], nextTitle = title, nextNotes = notes) => {
    if (!repId) {
      setError("اختر المندوب أولاً");
      return null;
    }
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const payloadItems = nextItems.map((i) => ({ merchantId: i.merchantId, note: i.note }));
      const result = route
        ? await repAdminApi.updateRoute(route.id, {
            title: nextTitle,
            notes: nextNotes,
            items: payloadItems,
          })
        : await repAdminApi.saveRoute({
            repId: Number(repId),
            date,
            title: nextTitle,
            notes: nextNotes,
            merchantIds: payloadItems.map((i) => i.merchantId),
          });
      setRoute(result.route);
      setItems(toPlannedItems(result.route));
      setMessage("تم حفظ الخط بنجاح");
      return result.route;
    } catch (err: any) {
      setError(err?.message || "فشل حفظ الخط");
      return null;
    } finally {
      setSaving(false);
    }
  };

  const requireDraft = async (): Promise<boolean> => {
    if (!isPublished || !route) return true;
    try {
      await repAdminApi.unpublish(route.id);
      await loadRoute();
      setMessage("تم إلغاء النشر؛ يمكنك التعديل الآن");
      return true;
    } catch (err: any) {
      setError(err?.message || "فشل إلغاء النشر");
      return false;
    }
  };

  const optionToPlanned = (merchant: RouteMerchantOption): PlannedItem => ({
    merchantId: merchant.id,
    businessName: merchant.businessName,
    phone: merchant.phone,
    city: [merchant.city, merchant.zoneName].filter(Boolean).join(" • "),
    zoneName: merchant.zoneName,
    note: "",
    hasLocation: merchant.latitude != null && merchant.longitude != null,
  });

  const addMerchant = async () => {
    if (!pickedId) return;
    if (!(await requireDraft())) return;
    const merchant = merchants.find((m) => m.id === Number(pickedId));
    if (!merchant) return;
    if (items.some((i) => i.merchantId === merchant.id)) {
      setError("هذا المعرض موجود في الخط بالفعل");
      return;
    }
    await persist([...items, optionToPlanned(merchant)]);
    setPickedId("");
  };

  /** إضافة كل معارض المنطقة المكتوبة مرة واحدة — كل الوكيشنات تروح للمندوب. */
  const addZoneToRoute = async () => {
    const zone = zoneQuery.trim();
    if (!zone) {
      setError("اكتب اسم المنطقة أولاً (مثال: فيصل، الجيزة، سفاجا)");
      return;
    }
    if (!(await requireDraft())) return;
    setZoneLoading(true);
    let candidates = zoneResults;
    try {
      if (candidates.length === 0) {
        candidates = await repAdminApi.routeMerchants(zone, 500);
      }
      const existing = new Set(items.map((i) => i.merchantId));
      const additions = candidates.filter((m) => !existing.has(m.id)).map(optionToPlanned);
      if (additions.length === 0) {
        setError(
          candidates.length === 0
            ? `لا توجد معارض مسجّلة في «${zone}». أضف لوكيشناتها من واتساب أو من «التجار والمناطق» أولاً.`
            : `كل معارض «${zone}» موجودة في الخط بالفعل.`
        );
        return;
      }
      const withGps = additions.filter((a) => a.hasLocation).length;
      await persist([...items, ...additions]);
      setMessage(
        `تمت إضافة ${additions.length} معرض من «${zone}» (${withGps} منها لها GPS) — رتّبهم واعتمد الخط.`
      );
      setZoneQuery("");
    } catch (err: any) {
      setError(err?.message || "فشل جلب معارض المنطقة");
    } finally {
      setZoneLoading(false);
    }
  };

  /** كل المعارض/الوكيشنات المتاحة دفعة واحدة. */
  const addAllMerchants = async () => {
    if (!(await requireDraft())) return;
    setZoneLoading(true);
    try {
      const all = await repAdminApi.routeMerchants("", 500);
      const existing = new Set(items.map((i) => i.merchantId));
      const additions = all.filter((m) => !existing.has(m.id)).map(optionToPlanned);
      if (additions.length === 0) {
        setError("كل المعارض موجودة في الخط بالفعل.");
        return;
      }
      const withGps = additions.filter((a) => a.hasLocation).length;
      await persist([...items, ...additions]);
      setMessage(`تمت إضافة ${additions.length} معرض (${withGps} لها GPS).`);
    } catch (err: any) {
      setError(err?.message || "فشل جلب المعارض");
    } finally {
      setZoneLoading(false);
    }
  };

  const removeItem = async (merchantId: number) => {
    if (!(await requireDraft())) return;
    await persist(items.filter((i) => i.merchantId !== merchantId));
  };

  const moveItem = async (index: number, direction: -1 | 1) => {
    if (!(await requireDraft())) return;
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    await persist(next);
  };

  const updateNote = (merchantId: number, note: string) => {
    setItems((prev) => prev.map((i) => (i.merchantId === merchantId ? { ...i, note } : i)));
  };

  const publish = async () => {
    if (!route) {
      setError("احفظ الخط أولاً قبل النشر");
      return;
    }
    setSaving(true);
    try {
      await repAdminApi.publish(route.id);
      await loadRoute();
      setMessage("تم نشر الخط؛ سيظهر للمندوب في شاشة يومي");
    } catch (err: any) {
      setError(err?.message || "فشل النشر");
    } finally {
      setSaving(false);
    }
  };

  const unpublish = async () => {
    if (!route) return;
    setSaving(true);
    try {
      await repAdminApi.unpublish(route.id);
      await loadRoute();
      setMessage("تم إلغاء النشر وعاد الخط إلى المسودة");
    } catch (err: any) {
      setError(err?.message || "فشل إلغاء النشر");
    } finally {
      setSaving(false);
    }
  };

  const deleteDraft = async () => {
    if (!route) return;
    if (!window.confirm("سيتم حذف مسودة خط السير لهذا اليوم. هل أنت متأكد؟")) return;
    setSaving(true);
    try {
      await repAdminApi.deleteRoute(route.id);
      setRoute(null);
      setItems([]);
      setTitle("");
      setNotes("");
      setMessage("تم حذف المسودة");
    } catch (err: any) {
      setError(err?.message || "فشل حذف المسودة");
    } finally {
      setSaving(false);
    }
  };

  const cloneFrom = async () => {
    if (!route) {
      setError("احفظ مسودة الخط أولاً قبل النسخ");
      return;
    }
    if (!(await requireDraft())) return;
    setSaving(true);
    try {
      await repAdminApi.clone(route.id, { sourceRepId: Number(repId), sourceDate: cloneDate });
      await loadRoute();
      setMessage("تم نسخ الخط من اليوم المحدد");
    } catch (err: any) {
      setError(err?.message || "فشل نسخ الخط");
    } finally {
      setSaving(false);
    }
  };

  const selectedRep = useMemo(() => reps.find((r) => r.id === Number(repId)), [reps, repId]);

  const handleQuickAddLocation = async () => {
    if (!repId) {
      setError("اختر المندوب أولاً");
      return;
    }
    if (!quickName.trim() || !quickPhone.trim()) {
      setError("اكتب اسم المعرض ورقم الهاتف");
      return;
    }
    if (quickMapInput.trim() && !parsedQuickCoords) {
      setError("تعذّر قراءة الإحداثيات — الصق رابط Google Maps كامل يحتوي على الأرقام أو اكتب: 30.165, 31.412");
      return;
    }
    if (!(await requireDraft())) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const res = await repAdminApi.createMerchant({
        businessName: quickName.trim(),
        phone: quickPhone.trim(),
        city: quickArea.trim() || undefined,
        address: quickArea.trim() || undefined,
        latitude: parsedQuickCoords?.lat ?? null,
        longitude: parsedQuickCoords?.lng ?? null,
        assignedRepId: Number(repId),
      });
      const m = res.merchant;
      if (!items.some((i) => i.merchantId === m.id)) {
        await persist([...items, optionToPlanned(m)]);
      }
      setQuickName("");
      setQuickPhone("");
      setQuickArea("");
      setQuickMapInput("");
      setShowQuickAdd(false);
      setMessage(`تم حفظ «${m.businessName}» وإضافته إلى خط اليوم ✅ — اضغط «نشر الخط للمندوب» لتفعيله.`);
    } catch (err: any) {
      setError(err?.message || "تعذّر إضافة المعرض");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* دليل تشغيل مبسّط يجعل النظام مفهوماً بنفسه */}
      <div className="bg-indigo-950/50 border border-indigo-500/30 rounded-3xl p-4 text-xs text-slate-200 space-y-2">
        <div className="font-black text-indigo-300 flex items-center gap-2">
          <Route className="w-4 h-4" />
          <span>كيف توجّه المندوب لمنطقة محددة اليوم فقط؟ (مثال: ماركو يروح السلام النهاردة بس)</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-[11px] text-slate-300">
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-2.5">
            <b className="text-white block mb-0.5">1) اختر المندوب واليوم</b>
            اختار اسم المندوب (مثلاً ماركو) والتاريخ، وبكده أي خط تعمله هيكون خاص بيه لوحده اليوم ده.
          </div>
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-2.5">
            <b className="text-white block mb-0.5">2) نزّل لوكيشنات اليوم بس</b>
            اكتب «السلام» لإضافة كل معارضها مرة واحدة، أو أضف لوكيشن جديد بلينك Google Maps فوراً من تحت.
          </div>
          <div className="bg-slate-900/70 border border-slate-800 rounded-xl p-2.5">
            <b className="text-white block mb-0.5">3) اضغط «نشر الخط للمندوب»</b>
            بمجرد النشر، المندوب مش هيشوف في خط سيره غير المواقع دي بس (ولا عين شمس ولا غيرها غير لما تضيفها).
          </div>
        </div>
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
          <label className="block">
            <span className="text-[11px] font-bold text-slate-400 block mb-1.5">المندوب</span>
            <select
              value={repId}
              onChange={(e) => setRepId(e.target.value ? Number(e.target.value) : "")}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-500"
            >
              <option value="">اختر المندوب</option>
              {reps.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name || r.username} — {r.username}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="text-[11px] font-bold text-slate-400 block mb-1.5">تاريخ الخط</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-500"
            />
          </label>
          <label className="block">
            <span className="text-[11px] font-bold text-slate-400 block mb-1.5">عنوان الخط (اختياري)</span>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="مثال: خط السير اليومي"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-500"
            />
          </label>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`px-3 py-1.5 rounded-full text-[11px] font-black border ${
              isPublished
                ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
                : "bg-amber-500/15 text-amber-300 border-amber-500/30"
            }`}
          >
            {isPublished ? "منشور ✅" : "مسودة"}
          </span>
          {selectedRep && (
            <span className="text-[11px] text-slate-400">
              ({selectedRep.isActive ? "نشط" : "غير نشط"})
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 bg-rose-500/10 border border-rose-500/30 text-rose-300 rounded-2xl px-4 py-3 text-xs font-bold">
          <AlertTriangle className="w-4 h-4" /> {error}
        </div>
      )}
      {message && (
        <div className="flex items-center gap-2 bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 rounded-2xl px-4 py-3 text-xs font-bold">
          <CheckCircle2 className="w-4 h-4" /> {message}
        </div>
      )}
      {items.some((i) => !i.hasLocation) && (
        <div className="flex items-center gap-2 bg-amber-500/10 border border-amber-500/30 text-amber-300 rounded-2xl px-4 py-3 text-xs font-bold">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            {items.filter((i) => !i.hasLocation).length} معرض في الخط بدون إحداثيات — المندوب هيشوف «الموقع غير مسجّل» ولن يقدر يفتح الخريطة لهم. ضع اللوكيشن من تبويب «التجار والمناطق».
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        {/* إضافة بالمنطقة — اكتب منطقة تجيلك كل الوكيشنات */}
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 xl:col-span-1">
          <h3 className="text-sm font-black text-white flex items-center gap-2 mb-2">
            <MapPin className="w-4 h-4 text-emerald-400" /> اكتب منطقة → كل المواقع
          </h3>
          <p className="text-[11px] text-slate-400 mb-3 leading-relaxed">
            اكتب اسم المنطقة أو المحافظة (مثال: فيصل، الجيزة، سفاجا) وكل معارضها ولوكيشناتها تتنزّل في الخط
            مرة واحدة. مش محتاج تختار معرض معرض ولا تثبّت المنطقة في إعدادات المندوب.
          </p>
          <div className="relative">
            <input
              value={zoneQuery}
              onChange={(e) => setZoneQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void addZoneToRoute();
              }}
              placeholder="اكتب المنطقة هنا..."
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 pr-9 text-sm text-white outline-none focus:border-emerald-500"
            />
            <MapPin className="w-4 h-4 text-slate-500 absolute right-3 top-3" />
          </div>
          {zoneQuery.trim() && (
            <div className="mt-2 text-[11px] text-emerald-300 font-bold flex items-center gap-1.5">
              {zoneLoading ? (
                <><Loader2 className="w-3.5 h-3.5 animate-spin" /> جارٍ البحث...</>
              ) : (
                <>📍 {zoneResults.length} معرض مطابق —{" "}
                  {zoneResults.filter((m) => m.latitude != null && m.longitude != null).length} منها لها GPS</>
              )}
            </div>
          )}
          {zoneResults.length > 0 && (
            <div className="mt-2 max-h-28 overflow-y-auto rounded-xl bg-slate-950 border border-slate-800 p-2 space-y-1">
              {zoneResults.slice(0, 12).map((m) => (
                <div key={m.id} className="text-[10px] text-slate-300 flex items-center gap-1">
                  <span>{m.latitude != null && m.longitude != null ? "📍" : "⚠️"}</span>
                  <span className="truncate">{m.businessName}</span>
                  <span className="text-slate-500 truncate">{m.city || m.zoneName || ""}</span>
                </div>
              ))}
              {zoneResults.length > 12 && (
                <div className="text-[10px] text-slate-500">و{zoneResults.length - 12} معرض...</div>
              )}
            </div>
          )}
          <div className="grid grid-cols-1 gap-2 mt-3">
            <button
              type="button"
              onClick={() => void addZoneToRoute()}
              disabled={saving || zoneLoading || !zoneQuery.trim()}
              className="w-full flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white rounded-xl py-2.5 text-xs font-black transition"
            >
              <Plus className="w-4 h-4" /> أضف كل معارض المنطقة للخط
            </button>
            <button
              type="button"
              onClick={() => void addAllMerchants()}
              disabled={saving || zoneLoading}
              className="w-full flex items-center justify-center gap-2 bg-sky-600/20 border border-sky-500/30 hover:bg-sky-600/30 disabled:opacity-40 text-sky-300 rounded-xl py-2.5 text-xs font-black transition"
            >
              <MapPin className="w-4 h-4" /> أضف كل الوكيشنات المتاحة
            </button>
            <button
              type="button"
              onClick={() => setShowQuickAdd((v) => !v)}
              className="w-full flex items-center justify-center gap-2 bg-indigo-600/20 border border-indigo-500/30 hover:bg-indigo-600/30 text-indigo-300 rounded-xl py-2.5 text-xs font-black transition"
            >
              <Plus className="w-4 h-4" /> {showQuickAdd ? "إغلاق إضافة لوكيشن سريع" : "معاك لوكيشن جديد؟ أضفه للخط فوراً"}
            </button>
          </div>

          {showQuickAdd && (
            <div className="mt-3 p-3.5 rounded-2xl bg-slate-950 border border-indigo-500/30 space-y-2.5">
              <div className="text-xs font-black text-indigo-300">إضافة معرض/لوكيشن جديد ونزوله في الخط</div>
              <input
                value={quickName}
                onChange={(e) => setQuickName(e.target.value)}
                placeholder="اسم المعرض / العميل *"
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={quickPhone}
                  onChange={(e) => setQuickPhone(e.target.value)}
                  placeholder="رقم الهاتف *"
                  dir="ltr"
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
                />
                <input
                  value={quickArea}
                  onChange={(e) => setQuickArea(e.target.value)}
                  placeholder="المنطقة (مثلاً: السلام)"
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
                />
              </div>
              <input
                value={quickMapInput}
                onChange={(e) => setQuickMapInput(e.target.value)}
                placeholder="رابط Google Maps أو الإحداثيات (30.165, 31.412)"
                dir="ltr"
                className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-white outline-none focus:border-indigo-500"
              />
              {quickMapInput.trim() && (
                <div className={`text-[10px] font-bold ${parsedQuickCoords ? "text-emerald-400" : "text-amber-400"}`}>
                  {parsedQuickCoords
                    ? `تم استخراج اللوكيشن بنجاح ✅ (${parsedQuickCoords.lat.toFixed(5)}, ${parsedQuickCoords.lng.toFixed(5)})`
                    : "الصق رابط Google Maps كامل يحتوي على الإحداثيات (أو اكتب lat, lng مباشرة)"}
                </div>
              )}
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleQuickAddLocation()}
                className="w-full py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white text-xs font-black"
              >
                {saving ? "جارٍ الحفظ..." : "حفظ وإضافة للخط فوراً"}
              </button>
            </div>
          )}
        </div>

        {/* إضافة معرض مفرد */}
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 xl:col-span-1">
          <h3 className="text-sm font-black text-white flex items-center gap-2 mb-4">
            <Search className="w-4 h-4 text-indigo-400" /> إضافة معرض للخط
          </h3>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="اسم المعرض، الهاتف، المنطقة..."
                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 pr-9 text-sm text-white outline-none focus:border-indigo-500"
              />
              <Search className="w-4 h-4 text-slate-500 absolute right-3 top-3" />
            </div>
          </div>
          <select
            value={pickedId}
            onChange={(e) => setPickedId(e.target.value ? Number(e.target.value) : "")}
            className="w-full mt-3 bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-500"
          >
            <option value="">اختر من نتائج البحث</option>
            {merchants.map((m) => (
              <option key={m.id} value={m.id}>
                {m.latitude != null && m.longitude != null ? "📍" : "⚠️ بلا موقع"} {m.businessName} — {m.phone}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={addMerchant}
            disabled={saving || !pickedId}
            className="mt-3 w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-white rounded-xl py-2.5 text-xs font-black transition"
          >
            <Plus className="w-4 h-4" /> إضافة إلى الخط
          </button>

          <div className="mt-5 border-t border-slate-800 pt-4 space-y-3">
            <h3 className="text-xs font-black text-slate-300 flex items-center gap-2">
              <Copy className="w-4 h-4 text-sky-400" /> نسخ خط سابق
            </h3>
            <input
              type="date"
              value={cloneDate}
              onChange={(e) => setCloneDate(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-500"
            />
            <button
              type="button"
              onClick={cloneFrom}
              disabled={saving || !route}
              className="w-full flex items-center justify-center gap-2 bg-sky-600/20 border border-sky-500/30 hover:bg-sky-600/30 disabled:opacity-40 text-sky-300 rounded-xl py-2.5 text-xs font-black transition"
            >
              <Copy className="w-4 h-4" /> نسخ خط هذا المندوب من اليوم المحدد
            </button>
          </div>
        </div>

        {/* جدول الخط */}
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 xl:col-span-2">
          <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
            <h3 className="text-sm font-black text-white flex items-center gap-2">
              <Route className="w-4 h-4 text-emerald-400" /> ترتيب المعارض في خط اليوم
            </h3>
            <span className="text-[11px] text-slate-400">
              {items.length} معرض • {loading ? "جارٍ التحميل..." : isPublished ? "منشور" : "قابل للتعديل"}
            </span>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-16 text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin" />
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 text-center text-slate-500 text-sm border border-dashed border-slate-700 rounded-2xl">
              لا توجد معارض في هذا الخط بعد. ابحث وأضف أول معرض من اللوحة الجانبية.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-slate-400 border-b border-slate-800">
                    <th className="py-2 text-right">#</th>
                    <th className="py-2 text-right">المعرض</th>
                    <th className="py-2 text-right">المنطقة</th>
                    <th className="py-2 text-right">الهاتف</th>
                    <th className="py-2 text-right">ملاحظة</th>
                    <th className="py-2 text-right">ترتيب</th>
                    <th className="py-2 text-right">مسح</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item, index) => (
                    <tr
                      key={item.merchantId}
                      draggable
                      onDragStart={() => setDraggedId(item.merchantId)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        const from = items.findIndex((i) => i.merchantId === draggedId);
                        if (from >= 0 && from !== index) {
                          const next = [...items];
                          const [moved] = next.splice(from, 1);
                          next.splice(index, 0, moved);
                          void persist(next);
                        }
                        setDraggedId(null);
                      }}
                      className="border-b border-slate-800/70 hover:bg-slate-800/40 transition"
                    >
                      <td className="py-2.5 text-slate-500 font-black">{index + 1}</td>
                      <td className="py-2.5 text-white font-bold">{item.businessName}</td>
                      <td className="py-2.5 text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3" /> {item.city || "—"}
                          {!item.hasLocation && <span className="text-amber-400">• بلا لوكيشن</span>}
                        </span>
                      </td>
                      <td className="py-2.5 text-slate-300" dir="ltr">
                        {item.phone}
                      </td>
                      <td className="py-2.5">
                        <input
                          value={item.note}
                          onChange={(e) => updateNote(item.merchantId, e.target.value)}
                          onBlur={() => route && void persist(items)}
                          placeholder="ملاحظة للمندوب"
                          className="w-32 bg-slate-950 border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] text-white outline-none focus:border-indigo-500"
                        />
                      </td>
                      <td className="py-2.5">
                        <div className="flex gap-1">
                          <button
                            type="button"
                            onClick={() => moveItem(index, -1)}
                            disabled={saving || index === 0}
                            className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-30"
                            title="تحريك لأعلى"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveItem(index, 1)}
                            disabled={saving || index === items.length - 1}
                            className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 disabled:opacity-30"
                            title="تحريك لأسفل"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                      <td className="py-2.5">
                        <button
                          type="button"
                          onClick={() => removeItem(item.merchantId)}
                          disabled={saving}
                          className="p-1.5 rounded-lg bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 disabled:opacity-40"
                          title="مسح من الخط"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="mt-4">
            <label className="text-[11px] font-bold text-slate-400 block mb-1.5">ملاحظات عامة للخط</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onBlur={() => route && void persist(items, title, notes)}
              rows={2}
              placeholder="تعليمات للمندوب..."
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-500 resize-none"
            />
          </div>
        </div>
      </div>

      {/* أزرار الحفظ والنشر */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="text-[11px] text-slate-400">
          التعديل متاح في المسودة فقط. بعد النشر يظهر الخط للمندوب في شاشة «يومي» بترتيبه نفسه.
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void persist(items)}
            disabled={saving || !repId}
            className="flex items-center gap-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-white px-4 py-2.5 rounded-xl text-xs font-black"
          >
            <Save className="w-4 h-4" /> حفظ المسودة
          </button>
          {isPublished ? (
            <button
              type="button"
              onClick={unpublish}
              disabled={saving}
              className="flex items-center gap-2 bg-amber-600/20 border border-amber-500/30 hover:bg-amber-600/30 disabled:opacity-40 text-amber-300 px-4 py-2.5 rounded-xl text-xs font-black"
            >
              <Undo2 className="w-4 h-4" /> إلغاء النشر
            </button>
          ) : (
            <button
              type="button"
              onClick={publish}
              disabled={saving || !route || items.length === 0}
              className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white px-4 py-2.5 rounded-xl text-xs font-black"
            >
              <Send className="w-4 h-4" /> نشر الخط للمندوب
            </button>
          )}
          <button
            type="button"
            onClick={deleteDraft}
            disabled={saving || !route || isPublished}
            className="flex items-center gap-2 bg-rose-500/15 border border-rose-500/30 hover:bg-rose-500/25 disabled:opacity-40 text-rose-300 px-4 py-2.5 rounded-xl text-xs font-black"
          >
            <Trash2 className="w-4 h-4" /> مسح المسودة
          </button>
        </div>
      </div>
    </div>
  );
}
