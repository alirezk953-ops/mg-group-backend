import React, { useState, useEffect } from "react";
import {
  Users,
  UserPlus,
  MapPin,
  Navigation,
  DollarSign,
  Phone,
  RefreshCw,
  Edit2,
  ExternalLink,
  Search,
  TrendingUp,
} from "lucide-react";
import { toast } from "sonner";

interface RepRecord {
  id: number;
  username: string;
  name: string;
  phone: string | null;
  role: string;
  staffType?: "REP" | "DRIVER";
  maxCustodyLimit: number;
  allowedGpsRadiusMeters: number;
  lastGpsLat: number | null;
  lastGpsLng: number | null;
  lastGpsAccuracy: number | null;
  lastGpsTimestamp: string | null;
  assignedGovernorates: string | null;
  assignedZones: string | null;
  deliveryZones: string | null;
  baseSalary: number;
  commissionPerOrder: number;
  isActive: boolean;
  createdAt: string;
  activeLoadsCount: number;
  currentCustodyValue: number;
  isOnline: boolean;
}

export function RepsManagementPage() {
  const [reps, setReps] = useState<RepRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"REP" | "DRIVER">("REP");
  const [selectedRep, setSelectedRep] = useState<RepRecord | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isNewRepModalOpen, setIsNewRepModalOpen] = useState(false);

  // Form States
  const [formData, setFormData] = useState({
    username: "",
    name: "",
    pin: "",
    phone: "",
    staffType: "REP",
    maxCustodyLimit: 50000,
    allowedGpsRadiusMeters: 300,
    assignedGovernorates: "الجيزة, القاهرة",
    assignedZones: "فيصل, الهرم, بولاق الدكرور",
    baseSalary: 4000,
    commissionPerOrder: 35,
    isActive: true,
  });

  const token = localStorage.getItem("erp_token");

  const fetchReps = async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/rep-admin/reps?staffType=${typeFilter}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.success) {
        setReps(data.reps);
      } else {
        toast.error(data.error || "فشل تحميل قائمة المناديب");
      }
    } catch (err: any) {
      toast.error("خطأ في الاتصال بالخادم");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReps();
  }, [typeFilter]);

  const handleSaveRep = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPin = formData.pin.trim();
    if (!selectedRep && (cleanPin.length < 4 || cleanPin.length > 128)) {
      toast.error("رمز الدخول مطلوب ويجب أن يكون 4 أحرف على الأقل");
      return;
    }
    if (selectedRep && cleanPin && (cleanPin.length < 4 || cleanPin.length > 128)) {
      toast.error("رمز الدخول الجديد يجب أن يكون 4 أحرف على الأقل");
      return;
    }
    const numericValues = [
      formData.maxCustodyLimit,
      formData.allowedGpsRadiusMeters,
      formData.baseSalary,
      formData.commissionPerOrder,
    ];
    if (numericValues.some((value) => !Number.isFinite(value) || value < 0)) {
      toast.error("المبالغ والمسافات لا يمكن أن تكون سالبة");
      return;
    }

    try {
      const url = selectedRep ? `/api/rep-admin/reps/${selectedRep.id}` : "/api/rep-admin/reps";
      const method = selectedRep ? "PUT" : "POST";
      const payload = {
        username: formData.username.trim(),
        name: formData.name.trim(),
        staffType: formData.staffType,
        phone: formData.phone.trim() || null,
        maxCustodyLimit: formData.maxCustodyLimit,
        allowedGpsRadiusMeters: formData.allowedGpsRadiusMeters,
        assignedGovernorates: formData.assignedGovernorates,
        assignedZones: formData.assignedZones,
        baseSalary: formData.baseSalary,
        commissionPerOrder: formData.commissionPerOrder,
        isActive: formData.isActive,
        // PIN يُرسل فقط عند كتابة رمز جديد؛ تركه فارغاً يعني الإبقاء عليه.
        ...(cleanPin ? { pin: cleanPin } : {}),
      };

      const res = await fetch(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (data.success) {
        toast.success(selectedRep ? "تم تعديل إعدادات المندوب بنجاح" : "تم إنشاء المندوب بنجاح");
        setIsEditModalOpen(false);
        setIsNewRepModalOpen(false);
        fetchReps();
      } else {
        toast.error(data.error || "فشل حفظ البيانات");
      }
    } catch {
      toast.error("حدث خطأ أثناء حفظ البيانات");
    }
  };

  const openEditModal = (rep: RepRecord) => {
    setSelectedRep(rep);
    setFormData({
      username: rep.username,
      name: rep.name,
      pin: "",
      phone: rep.phone || "",
      staffType: (rep.staffType as "REP" | "DRIVER") || "REP",
      maxCustodyLimit: rep.maxCustodyLimit || 50000,
      allowedGpsRadiusMeters: rep.allowedGpsRadiusMeters || 300,
      assignedGovernorates: rep.assignedGovernorates || "الجيزة",
      assignedZones: rep.assignedZones || "فيصل",
      baseSalary: rep.baseSalary || 0,
      commissionPerOrder: rep.commissionPerOrder || 0,
      isActive: rep.isActive,
    });
    setIsEditModalOpen(true);
  };

  const openNewModal = () => {
    setSelectedRep(null);
    setFormData({
      username: "",
      name: "",
      pin: "",
      phone: "",
      staffType: "REP",
      maxCustodyLimit: 50000,
      allowedGpsRadiusMeters: 300,
      assignedGovernorates: "الجيزة, القاهرة",
      assignedZones: "فيصل, الهرم",
      baseSalary: 4500,
      commissionPerOrder: 35,
      isActive: true,
    });
    setIsNewRepModalOpen(true);
  };

  const filteredReps = reps.filter(
    (r) =>
      r.name.toLowerCase().includes(search.toLowerCase()) ||
      r.username.toLowerCase().includes(search.toLowerCase()) ||
      (r.phone && r.phone.includes(search))
  );

  return (
    <div dir="rtl" className="space-y-6 pb-12 font-sans">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl">
        <div>
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
              <Navigation className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-black text-white">إدارة المناديب وتوزيع الـ GPS والعهدة</h1>
              <p className="text-slate-400 text-sm mt-0.5">
                لوحة الإدارة الكاملة: تحكم بسقف العهدة، نطاقات الخريطة، متابعة الموقع اللحظي، وضبط المناديب.
              </p>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={fetchReps}
            className="p-3 rounded-2xl bg-slate-800 border border-slate-700 text-slate-300 hover:text-white transition-all shadow-sm"
            title="تحديث البيانات"
          >
            <RefreshCw className={`w-5 h-5 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            onClick={openNewModal}
            className="flex items-center gap-2 px-5 py-3 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 text-white font-bold text-sm shadow-lg shadow-indigo-600/30 hover:brightness-110 transition-all"
          >
            <UserPlus className="w-4 h-4" />
            إضافة مندوب جديد
          </button>
        </div>
      </div>

      {/* KPI Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-blue-500/10 text-blue-400 flex items-center justify-center">
            <Users className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-medium">إجمالي المناديب</div>
            <div className="text-xl font-black text-white">{reps.length} مندوب</div>
          </div>
        </div>

        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center">
            <MapPin className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-medium">متصلين بالـ GPS الآن</div>
            <div className="text-xl font-black text-emerald-400">
              {reps.filter((r) => r.isOnline).length} في الميدان
            </div>
          </div>
        </div>

        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-amber-500/10 text-amber-400 flex items-center justify-center">
            <DollarSign className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-medium">إجمالي العهدة الميدانية المفتوحة</div>
            <div className="text-xl font-black text-amber-400">
              {reps.reduce((sum, r) => sum + r.currentCustodyValue, 0).toLocaleString()} ج.م
            </div>
          </div>
        </div>

        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-4 flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-purple-500/10 text-purple-400 flex items-center justify-center">
            <TrendingUp className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs text-slate-400 font-medium">حمولات قيد التوزيع</div>
            <div className="text-xl font-black text-purple-400">
              {reps.reduce((sum, r) => sum + r.activeLoadsCount, 0)} حمولة
            </div>
          </div>
        </div>
      </div>

      {/* Reps Cards & Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl space-y-4">
        <div className="flex gap-2 mb-2">
          <button
            type="button"
            onClick={() => setTypeFilter("REP")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${typeFilter === "REP" ? "bg-indigo-600 text-white border-indigo-600" : "bg-slate-950 text-slate-400 border-slate-800"}`}
          >
            مندوبون ميدانيون
          </button>
          <button
            type="button"
            onClick={() => setTypeFilter("DRIVER")}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${typeFilter === "DRIVER" ? "bg-indigo-600 text-white border-indigo-600" : "bg-slate-950 text-slate-400 border-slate-800"}`}
          >
            سواقون
          </button>
        </div>
        {/* Search Bar */}
        <div className="relative max-w-md">
          <Search className="w-4 h-4 absolute right-3.5 top-3.5 text-slate-500" />
          <input
            type="text"
            placeholder="ابحث باسم المندوب، رقم التليفون، أو المعرف..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-slate-950 border border-slate-800 rounded-2xl pr-10 pl-4 py-2.5 text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
          />
        </div>

        {/* Reps Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pt-2">
          {filteredReps.map((rep) => (
            <div
              key={rep.id}
              className={`rounded-2xl border p-5 transition-all relative overflow-hidden ${
                rep.isActive
                  ? "bg-slate-950/60 border-slate-800 hover:border-slate-700"
                  : "bg-red-950/20 border-red-900/40 opacity-75"
              }`}
            >
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-base text-white">{rep.name}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        rep.isOnline
                          ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {rep.isOnline ? "متصل أونلاين" : "غير متصل"}
                    </span>
                  </div>
                  <div className="text-xs text-slate-400 mt-1 flex items-center gap-2">
                    <span>@{rep.username}</span>
                    {rep.phone && (
                      <span className="flex items-center gap-1 text-slate-300">
                        <Phone className="w-3 h-3 text-slate-500" />
                        <bdi dir="auto">{rep.phone}</bdi>
                      </span>
                    )}
                  </div>
                </div>

                <button
                  onClick={() => openEditModal(rep)}
                  className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
                  title="تعديل الإعدادات والـ GPS"
                >
                  <Edit2 className="w-4 h-4" />
                </button>
              </div>

              {/* Custody Info */}
              <div className="mt-4 pt-4 border-t border-slate-800/80 grid grid-cols-2 gap-3 text-xs">
                <div className="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800">
                  <div className="text-slate-400">سقف العهدة الأقصى</div>
                  <div className="text-sm font-black text-indigo-400 mt-0.5">
                    {rep.maxCustodyLimit.toLocaleString()} ج.م
                  </div>
                </div>
                <div className="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800">
                  <div className="text-slate-400">العهدة المفتوحة الحالية</div>
                  <div className="text-sm font-black text-amber-400 mt-0.5">
                    {rep.currentCustodyValue.toLocaleString()} ج.م
                  </div>
                </div>
              </div>

              {/* GPS Settings */}
              <div className="mt-3 bg-slate-900/50 p-3 rounded-xl border border-slate-800/80 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-indigo-400" />
                    نطاق السماح الجغرافي:
                  </span>
                  <span className="font-bold text-slate-200">{rep.allowedGpsRadiusMeters} متر</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">المناطق المسندة:</span>
                  <span className="font-bold text-slate-200 truncate max-w-[140px]" title={rep.assignedZones || "الكل"}>
                    {rep.assignedZones || "كل المناطق"}
                  </span>
                </div>
                {rep.lastGpsLat && rep.lastGpsLng ? (
                  <div className="pt-2 border-t border-slate-800 flex items-center justify-between">
                    <a
                      href={`https://maps.google.com/?q=${rep.lastGpsLat},${rep.lastGpsLng}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs text-indigo-400 hover:underline flex items-center gap-1 font-bold"
                    >
                      <span>عرض موقعه الحي على الخريطة</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                    {rep.lastGpsTimestamp && (
                      <span className="text-[10px] text-slate-500">
                        {new Date(rep.lastGpsTimestamp).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}
                      </span>
                    )}
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-500 pt-1">لم يتم تسجيل إحداثيات بعد</div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Edit / Create Modal */}
      {(isEditModalOpen || isNewRepModalOpen) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-md animate-in fade-in">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 max-w-xl w-full shadow-2xl max-h-[90vh] overflow-y-auto">
            <h2 className="text-xl font-black text-white mb-1">
              {selectedRep ? `تعديل إعدادات المندوب: ${selectedRep.name}` : "إضافة وتعيين مندوب ميداني جديد"}
            </h2>
            <p className="text-xs text-slate-400 mb-6">
              تحكم ببيانات الدخول، سقف العهدة، والمناطق الجغرافية المصرح له بالعمل بها.
            </p>

            <form onSubmit={handleSaveRep} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-slate-300 font-bold block mb-1.5">اسم المندوب الكامل *</label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
                    placeholder="مثال: أحمد عبد الله"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-300 font-bold block mb-1.5">اسم المستخدم (Username) *</label>
                  <input
                    type="text"
                    required
                    disabled={!!selectedRep}
                    value={formData.username}
                    onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-indigo-500 disabled:opacity-50"
                    placeholder="مثال: ahmed_rep"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-slate-300 font-bold block mb-1.5">
                    {selectedRep ? "تعيين PIN جديد (اتركه فارغاً للإبقاء عليه)" : "رمز الدخول السري (PIN) *"}
                  </label>
                  <input
                    type="password"
                    required={!selectedRep}
                    minLength={4}
                    maxLength={128}
                    inputMode="numeric"
                    value={formData.pin}
                    onChange={(e) => setFormData({ ...formData, pin: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
                    placeholder="4 أرقام على الأقل"
                  />
                  <span className="text-[10px] text-slate-500 mt-1 block">
                    {selectedRep ? "اتركه فارغاً للإبقاء على الرمز الحالي." : "الرمز مطلوب و4 أحرف على الأقل."}
                  </span>
                </div>

                <div>
                  <label className="text-xs text-slate-300 font-bold block mb-1.5">رقم تليفون المندوب</label>
                  <input
                    type="text"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
                    placeholder="010XXXXXXXX"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs text-slate-300 font-bold block mb-1.5">نوع الحساب</label>
                <select
                  value={formData.staffType}
                  onChange={(e) => setFormData({ ...formData, staffType: e.target.value })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
                >
                  <option value="REP">مندوب ميداني (REP)</option>
                  <option value="DRIVER">سائق (DRIVER)</option>
                </select>
              </div>

              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formData.isActive}
                  onChange={(e) => setFormData({ ...formData, isActive: e.target.checked })}
                  className="w-4 h-4 accent-indigo-500"
                />
                <span className="text-xs text-slate-300 font-bold">
                  حساب المندوب مفعل (يستطيع الدخول وتسجيل الزيارات)
                </span>
              </label>

              {/* Custody Settings */}
              <div className="pt-2 border-t border-slate-800">
                <h3 className="text-sm font-bold text-amber-400 mb-3 flex items-center gap-1.5">
                  <DollarSign className="w-4 h-4" />
                  إعدادات وسقف العهدة المالية
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs text-slate-300 font-bold block mb-1.5">
                      سقف العهدة الأقصى المسموح (ج.م) *
                    </label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={formData.maxCustodyLimit}
                      onChange={(e) => setFormData({ ...formData, maxCustodyLimit: Number(e.target.value) })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
                      placeholder="50000"
                    />
                    <span className="text-[10px] text-slate-500 mt-1 block">
                      أي صرف يتخطى هذا المبلغ يتطلب موافقة الأدمن الصريحة.
                    </span>
                  </div>

                  <div>
                    <label className="text-xs text-slate-300 font-bold block mb-1.5">عمولة المندوب عن كل زيارة/أوردر (ج.م)</label>
                    <input
                      type="number"
                      min={0}
                      value={formData.commissionPerOrder}
                      onChange={(e) => setFormData({ ...formData, commissionPerOrder: Number(e.target.value) })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
                      placeholder="35"
                    />
                  </div>
                </div>
              </div>

              {/* GPS & Area Settings */}
              <div className="pt-2 border-t border-slate-800">
                <h3 className="text-sm font-bold text-indigo-400 mb-3 flex items-center gap-1.5">
                  <Navigation className="w-4 h-4" />
                  إعدادات نطاق الـ GPS والمناطق المسندة
                </h3>

                <div className="space-y-4">
                  <div>
                    <label className="text-xs text-slate-300 font-bold block mb-1.5">
                      نطاق السماح الجغرافي بالأمتار (Radius Tolerance) *
                    </label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={formData.allowedGpsRadiusMeters}
                      onChange={(e) => setFormData({ ...formData, allowedGpsRadiusMeters: Number(e.target.value) })}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
                      placeholder="300"
                    />
                    <span className="text-[10px] text-slate-500 mt-1 block">
                      إذا سجل المندوب بيعاً أو زيارة لمحل وهو يبعد أكثر من هذه المسافة يرفع السيستم إنذار تلاعب (Flag).
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs text-slate-300 font-bold block mb-1.5">المحافظات المصرح له بها</label>
                      <input
                        type="text"
                        value={formData.assignedGovernorates}
                        onChange={(e) => setFormData({ ...formData, assignedGovernorates: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
                        placeholder="الجيزة, القاهرة"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-300 font-bold block mb-1.5">المناطق وخطوط السير (مفصولة بفاصلة)</label>
                      <input
                        type="text"
                        value={formData.assignedZones}
                        onChange={(e) => setFormData({ ...formData, assignedZones: e.target.value })}
                        className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-sm text-slate-200 focus:outline-none focus:border-indigo-500"
                        placeholder="فيصل, الهرم, العشرين"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Modal Actions */}
              <div className="flex items-center justify-end gap-3 pt-6 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditModalOpen(false);
                    setIsNewRepModalOpen(false);
                  }}
                  className="px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-sm font-bold transition-colors"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-bold transition-colors shadow-lg shadow-indigo-600/30"
                >
                  حفظ وتطبيق
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

