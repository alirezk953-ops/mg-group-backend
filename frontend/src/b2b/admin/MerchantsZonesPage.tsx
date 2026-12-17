import React, { useState, useMemo, useEffect, useCallback } from "react";
import { toast } from "sonner";
import {
  Users,
  MapPin,
  MessageSquare,
  ShoppingBag,
  Search,
  Plus,
  RefreshCw,
  Sparkles,
  Building,
  Trash2,
} from "lucide-react";
import type { Merchant, Zone } from "../types";
import { repAdminApi } from "../services/repAdminApi";
import type { AdminRepOption } from "../services/repAdminApi";
import { KpiCard } from "../components/KpiCard";
import { ZoneTreeFilter } from "../components/ZoneTreeFilter";
import { MerchantList } from "../components/MerchantList";
import { MerchantMap } from "../components/MerchantMap";
import { MerchantDetailModal } from "../components/MerchantDetailModal";
import { EditMerchantModal } from "../components/EditMerchantModal";

export const MerchantsZonesPage: React.FC = () => {
  // Data States (100% PostgreSQL-backed)
  const [merchants, setMerchants] = useState<Merchant[]>([]);
  const [zones, setZones] = useState<Zone[]>([]);
  const [reps, setReps] = useState<AdminRepOption[]>([]);
  const [todayVisitsCount, setTodayVisitsCount] = useState(0);
  const [loading, setLoading] = useState(true);

  // Filter States
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedZone, setSelectedZone] = useState<string | null>(null);
  const [selectedSubZone, setSelectedSubZone] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [onlyWhatsAppReview, setOnlyWhatsAppReview] = useState<boolean>(false);
  const [routeReps, setRouteReps] = useState<any[]>([]);
  const [routeRepId, setRouteRepId] = useState<string>("");
  const [addingToRoute, setAddingToRoute] = useState(false);

  const loadRouteReps = useCallback(async () => {
    if (routeReps.length > 0) return;
    try {
      const reps = await repAdminApi.reps();
      setRouteReps(Array.isArray(reps) ? reps : []);
    } catch (e) {
      console.error(e);
    }
  }, [routeReps.length]);

  const handleAddToTodayRoute = async () => {
    const merchant = merchants.find((m) => m.id === selectedMerchantId);
    if (!merchant) { toast.error("اختر معرضاً أولاً"); return; }
    const repId = Number(routeRepId);
    if (!Number.isInteger(repId) || repId <= 0) { toast.error("اختر المندوب أولاً"); return; }
    setAddingToRoute(true);
    try {
      const date = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
      const routeRes: any = await repAdminApi.getRoute(repId, date);
      const existing = routeRes?.route || null;
      if (existing) {
        const items = (existing.items || []).map((it: any) => ({ merchantId: Number(it.merchantId), note: it.note || "" }));
        if (items.some((it: any) => it.merchantId === Number(merchant.id))) {
          toast.info("المعرض موجود بالفعل في خط سير هذا المندوب اليوم");
          return;
        }
        items.push({ merchantId: Number(merchant.id), note: "" });
        await repAdminApi.updateRoute(existing.id, { items });
      } else {
        await repAdminApi.saveRoute({ repId, date, title: `خط سير ${date}`, merchantIds: [Number(merchant.id)] });
      }
      toast.success(`تمت إضافة "${(merchant as any).businessName || (merchant as any).name || 'المعرض'}" إلى خط سير اليوم`);
    } catch (e: any) {
      toast.error(e?.message || "تعذر إضافة المعرض إلى خط السير");
    } finally {
      setAddingToRoute(false);
    }
  };

  // Interaction States
  const [hoveredMerchantId, setHoveredMerchantId] = useState<string | null>(null);
  const [selectedMerchantId, setSelectedMerchantId] = useState<string | null>(null);
  const [detailModalMerchant, setDetailModalMerchant] = useState<Merchant | null>(null);
  const [editModalMerchant, setEditModalMerchant] = useState<Merchant | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);

  const loadFromServer = useCallback(async (syncWhatsapp = false, manual = false) => {
    try {
      if (syncWhatsapp) {
        const synced = await repAdminApi.syncWhatsappToDb().catch(() => null);
        if (synced && synced.created > 0) {
          toast.success(`🎉 تم استيراد ${synced.created} معرض جديد من وارد الواتساب إلى قاعدة البيانات!`);
        } else if (manual) {
          toast.info("تم التحديث من السيرفر — كل لوكيشنات الواتساب محدثة.");
        }
      }
      const data = await repAdminApi.adminMerchants();
      setMerchants(data.merchants || []);
      setZones(data.zones || []);
      setTodayVisitsCount(data.todayVisitsCount || 0);
    } catch (err: any) {
      toast.error(err?.message || "تعذر تحميل التجار والمناطق من السيرفر");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFromServer(true, false);
    const interval = window.setInterval(() => {
      void loadFromServer(true, false);
    }, 30_000);
    return () => window.clearInterval(interval);
  }, [loadFromServer]);

  useEffect(() => {
    void repAdminApi.reps().then(setReps).catch(() => setReps([]));
  }, []);

  const kpiStats = useMemo(() => {
    const whatsappReviewCount = merchants.filter(
      (m) => m.isWhatsAppLead || m.status === "WHATSAPP_LEAD"
    ).length;
    const totalWholesaleOrders = merchants.reduce((sum, m) => sum + (m.totalOrdersCount || 0), 0);
    return {
      totalMerchants: merchants.length,
      todayVisits: todayVisitsCount,
      whatsappReviewCount,
      totalWholesaleOrders,
    };
  }, [merchants, todayVisitsCount]);

  const filteredMerchants = useMemo(() => {
    return merchants.filter((m) => {
      const q = searchTerm.toLowerCase();
      const matchSearch =
        !q ||
        m.businessName.toLowerCase().includes(q) ||
        m.ownerName.toLowerCase().includes(q) ||
        m.phone.includes(searchTerm) ||
        m.address.toLowerCase().includes(q);
      if (!matchSearch) return false;

      if (selectedZone && m.zoneName !== selectedZone) return false;
      if (selectedSubZone && m.subZoneName !== selectedSubZone) return false;

      if (onlyWhatsAppReview) {
        return m.isWhatsAppLead || m.status === "WHATSAPP_LEAD";
      }

      if (statusFilter !== "ALL" && m.status !== statusFilter) return false;

      return true;
    });
  }, [merchants, searchTerm, selectedZone, selectedSubZone, statusFilter, onlyWhatsAppReview]);

  const handleSaveMerchant = async (savedMerchant: Merchant) => {
    const isEditing = Boolean(editModalMerchant);
    try {
      if (isEditing) {
        const res = await repAdminApi.updateMerchant(Number(savedMerchant.id), {
          businessName: savedMerchant.businessName,
          ownerName: savedMerchant.ownerName,
          phone: savedMerchant.phone,
          whatsappPhone: savedMerchant.whatsappPhone,
          city: savedMerchant.city,
          zoneName: savedMerchant.zoneName,
          subZoneName: savedMerchant.subZoneName,
          address: savedMerchant.address,
          status: savedMerchant.status,
          latitude: savedMerchant.latitude,
          longitude: savedMerchant.longitude,
          assignedRepId: savedMerchant.assignedRepId ?? null,
        });
        const updated = res.adminMerchant || savedMerchant;
        setMerchants((prev) => prev.map((m) => (m.id === savedMerchant.id ? updated : m)));
        toast.success(`تم تحديث بيانات المعرض "${updated.businessName}" في السيرفر ✅`);
      } else {
        const res = await repAdminApi.createMerchant({
          businessName: savedMerchant.businessName,
          ownerName: savedMerchant.ownerName,
          phone: savedMerchant.phone,
          whatsappPhone: savedMerchant.whatsappPhone,
          city: savedMerchant.city,
          zoneName: savedMerchant.zoneName,
          subZoneName: savedMerchant.subZoneName,
          address: savedMerchant.address,
          status: savedMerchant.status,
          latitude: savedMerchant.latitude,
          longitude: savedMerchant.longitude,
          assignedRepId: savedMerchant.assignedRepId ?? null,
        });
        if (res.adminMerchant) {
          setMerchants((prev) => [res.adminMerchant!, ...prev]);
        } else {
          await loadFromServer(false, false);
        }
        toast.success(`تمت إضافة المعرض الجديد "${savedMerchant.businessName}" في قاعدة البيانات ✅`);
      }
    } catch (err: any) {
      toast.error(err?.message || "تعذر حفظ بيانات المعرض في السيرفر");
    }
  };

  const handleDeleteMerchant = async (merchant: Merchant) => {
    const confirmed = window.confirm(
      `هل تريد حذف «${merchant.businessName}» من قائمة الـCRM؟\n\nسيتم إخفاؤه مع الاحتفاظ بسجل الزيارات والطلبات، ولن تُحذف السجلات التاريخية.`
    );
    if (!confirmed) return;
    try {
      await repAdminApi.deleteMerchant(Number(merchant.id));
      setMerchants((prev) => prev.filter((item) => item.id !== merchant.id));
      setSelectedMerchantId((current) => (current === merchant.id ? null : current));
      setDetailModalMerchant((current) => (current?.id === merchant.id ? null : current));
      toast.success(`تم حذف «${merchant.businessName}» من قائمة التجار مع حفظ سجلاته التاريخية`);
    } catch (err: any) {
      toast.error(err?.message || "تعذر حذف التاجر");
    }
  };

  const handleUpdateStatus = async (merchantId: string, newStatus: Merchant["status"]) => {
    try {
      const res = await repAdminApi.updateMerchant(Number(merchantId), { status: newStatus });
      const updated = res.adminMerchant;
      setMerchants((prev) =>
        prev.map((m) => (m.id === merchantId ? (updated || { ...m, status: newStatus }) : m))
      );
      setDetailModalMerchant((curr) =>
        curr && curr.id === merchantId ? (updated || { ...curr, status: newStatus }) : curr
      );
      toast.success("تم تعديل حالة التاجر في السيرفر ✅");
    } catch (err: any) {
      toast.error(err?.message || "تعذر تعديل حالة التاجر");
    }
  };

  const handleResetFilters = () => {
    setSearchTerm("");
    setSelectedZone(null);
    setSelectedSubZone(null);
    setStatusFilter("ALL");
    setOnlyWhatsAppReview(false);
    void loadFromServer(true, true);
  };

  const handleClearWhatsAppLeads = async () => {
    if (!window.confirm("هل أنت متأكد من مسح سجل لوكيشنات وارد الواتساب المؤقت للبدء من جديد؟")) return;
    try {
      const res = await fetch("/api/whatsapp/locations", { method: "DELETE" });
      if (!res.ok) throw new Error("فشل مسح السجل المؤقت");
      toast.success("تم مسح لوكيشنات وارد الواتساب المؤقتة بنجاح 🗑️");
      await loadFromServer(false, false);
    } catch (e: any) {
      toast.error(e?.message || "تعذر مسح لوكيشنات الواتساب");
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      {/* 1. Header & Title */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-blue-100 text-blue-800 border border-blue-200">
              شبكة التجار والمعارض
            </span>
            <span className="text-xs text-slate-400">مرتبط بقاعدة البيانات مباشرة</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            إدارة التجار والمناطق والخريطة
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            متابعة المعارض وشبكة التوزيع الميداني، خطوط السير، ووارد عملاء الواتساب لحظياً
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleResetFilters}
            className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold shadow-xs transition-colors"
            title="تحديث من السيرفر ومزامنة واتساب"
          >
            <RefreshCw className={`w-4 h-4 text-slate-500 ${loading ? "animate-spin" : ""}`} />
            <span>تحديث</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setEditModalMerchant(null);
              setIsEditModalOpen(true);
            }}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md shadow-blue-500/20 transition-all hover:shadow-lg"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة معرض / تاجر جديد</span>
          </button>
        </div>
      </div>

      {/* 2. KPIs Bar */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          title="إجمالي شبكة التجار"
          value={kpiStats.totalMerchants}
          subtitle="معارض وتجار جملة مسجلين"
          icon={Users}
          color="blue"
        />

        <KpiCard
          title="زيارات اليوم الميدانية"
          value={kpiStats.todayVisits}
          subtitle="تمت بواسطة مناديب خط السير"
          icon={MapPin}
          color="emerald"
        />

        <KpiCard
          title="وارد الواتساب (مراجعة)"
          value={kpiStats.whatsappReviewCount}
          subtitle="عملاء جدد استفسروا عبر البوت"
          icon={MessageSquare}
          color="amber"
          isAlert={kpiStats.whatsappReviewCount > 0}
        />

        <KpiCard
          title="أوردرات الميدان المسجلة"
          value={kpiStats.totalWholesaleOrders}
          subtitle="طلبيات مناديب الميدان"
          icon={ShoppingBag}
          color="indigo"
        />
      </div>

      {/* 3. Smart Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 shadow-xs flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3 flex-1 min-w-[280px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-3" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="بحث بالمعرض، التاجر، الهاتف، أو العنوان..."
              className="w-full pl-3 pr-10 py-2 rounded-xl text-xs bg-slate-50 border border-slate-200/80 focus:border-blue-500 focus:bg-white focus:outline-hidden transition-colors"
            />
          </div>

          <ZoneTreeFilter
            zones={zones}
            merchants={merchants}
            selectedZone={selectedZone}
            selectedSubZone={selectedSubZone}
            onSelect={(z, sub) => {
              setSelectedZone(z);
              setSelectedSubZone(sub);
            }}
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setOnlyWhatsAppReview(!onlyWhatsAppReview)}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition-all ${
              onlyWhatsAppReview
                ? "bg-amber-500 text-white border-amber-600 shadow-sm"
                : "bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>وارد الواتساب (محتاج مراجعة)</span>
            <span
              className={`px-1.5 py-0.2 rounded-full text-[10px] ${
                onlyWhatsAppReview ? "bg-white text-amber-800" : "bg-amber-200 text-amber-900"
              }`}
            >
              {kpiStats.whatsappReviewCount}
            </span>
          </button>

          {kpiStats.whatsappReviewCount > 0 && (
            <button
              type="button"
              onClick={handleClearWhatsAppLeads}
              className="flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-bold bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 transition-colors shadow-xs"
              title="مسح سجل لوكيشنات الواتساب المؤقت"
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-500" />
              <span>مسح وارد الواتساب</span>
            </button>
          )}

          <div className="relative">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 focus:outline-hidden cursor-pointer"
            >
              <option value="ALL">جميع الحالات</option>
              <option value="ACTIVE">التجار النشطين</option>
              <option value="FOLLOW_UP">يحتاج متابعة</option>
              <option value="WHATSAPP_LEAD">وارد واتساب</option>
              <option value="LEAD_PENDING_REVIEW">بانتظار المراجعة</option>
              <option value="CLOSED">المحل مقفول</option>
            </select>
          </div>
        </div>
      </div>

      {/* 4. Split View Interactive Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <Building className="w-4 h-4 text-blue-600" />
              قائمة التجار والمعارض ({filteredMerchants.length})
            </h2>
            <span className="text-xs text-slate-400">
              {loading ? "جارٍ التحميل..." : "اضغط على أي تاجر للتفاصيل"}
            </span>
          </div>

          <MerchantList
            merchants={filteredMerchants}
            selectedMerchantId={selectedMerchantId}
            hoveredMerchantId={hoveredMerchantId}
            onSelectMerchant={(m) => setSelectedMerchantId(m.id)}
            onHoverMerchant={setHoveredMerchantId}
            onOpenDetails={(m) => setDetailModalMerchant(m)}
            onEditMerchant={(m) => {
              setEditModalMerchant(m);
              setIsEditModalOpen(true);
            }}
            onDeleteMerchant={handleDeleteMerchant}
          />
        </div>

        <div className="lg:col-span-7 sticky top-4 space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-emerald-600" />
              خريطة التوزيع الجغرافي الحي
            </h2>
            <span className="text-xs text-slate-400">
              حرّك الماوس فوق أي تاجر لإبرازه على الخريطة
            </span>
          </div>

          {selectedMerchantId && (() => {
            const selected = merchants.find((m) => m.id === selectedMerchantId);
            if (!selected) return null;
            return (
              <div className="bg-white border border-slate-200 rounded-2xl p-3 shadow-sm space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="min-w-0">
                    <div className="text-xs font-black text-slate-800 truncate">{(selected as any).businessName || (selected as any).name || "معرض"}</div>
                    <div className="text-[11px] text-slate-500 truncate">{(selected as any).zoneName || (selected as any).area || (selected as any).city || "بدون منطقة"}{(selected as any).phone ? ` • ${(selected as any).phone}` : ""}</div>
                  </div>
                  <span className="text-[10px] px-2 py-1 rounded-full bg-slate-100 text-slate-600">{(selected as any).status || "—"}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={routeRepId}
                    onFocus={loadRouteReps}
                    onChange={(e) => setRouteRepId(e.target.value)}
                    className="px-3 py-2 rounded-xl text-xs bg-white border border-slate-200 text-slate-700"
                  >
                    <option value="">اختر مندوباً لخط سير اليوم...</option>
                    {routeReps.map((r: any) => <option key={r.id} value={r.id}>{r.name || r.username || `#${r.id}`}</option>)}
                  </select>
                  <button
                    type="button"
                    disabled={addingToRoute || !routeRepId}
                    onClick={handleAddToTodayRoute}
                    className="px-3 py-2 rounded-xl text-xs font-bold bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {addingToRoute ? "جارٍ الإضافة..." : "إضافة لخط سير اليوم"}
                  </button>
                  <span className="text-[10px] text-slate-400">يضيف المعرض لخط سير تاريخ اليوم (القاهرة) للمندوب المختار.</span>
                </div>
              </div>
            );
          })()}

          <MerchantMap
            merchants={filteredMerchants}
            hoveredMerchantId={hoveredMerchantId}
            selectedMerchantId={selectedMerchantId}
            onSelectMerchant={(m) => setSelectedMerchantId(m.id)}
            onOpenDetails={(m) => setDetailModalMerchant(m)}
          />
        </div>
      </div>

      {/* Detail / History Modal (read-only for visits because field visits require live rep GPS) */}
      <MerchantDetailModal
        merchant={detailModalMerchant}
        isOpen={Boolean(detailModalMerchant)}
        onClose={() => setDetailModalMerchant(null)}
        allowVisitLogging={false}
        onAddVisit={() => {
          toast.info("تسجيل الزيارات الميدانية يتم من تطبيق المندوب بالـ GPS الحقيقي");
        }}
        onUpdateStatus={handleUpdateStatus}
      />

      {/* Add / Edit Merchant Modal */}
      <EditMerchantModal
        merchant={editModalMerchant}
        zones={zones}
        reps={reps}
        isOpen={isEditModalOpen}
        onClose={() => {
          setIsEditModalOpen(false);
          setEditModalMerchant(null);
        }}
        onSave={handleSaveMerchant}
      />
    </div>
  );
};
