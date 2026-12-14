import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import type { Merchant, Zone, CustomFieldDefinition } from "../types";
import type { AdminRepOption } from "../services/repAdminApi";
import { X, Building2, Save, Sparkles } from "lucide-react";

interface EditMerchantModalProps {
  merchant: Merchant | null;
  zones: Zone[];
  customFields: CustomFieldDefinition[];
  reps: AdminRepOption[];
  isOpen: boolean;
  onClose: () => void;
  onSave: (merchant: Merchant) => void;
}

export const EditMerchantModal: React.FC<EditMerchantModalProps> = ({
  merchant,
  zones,
  customFields,
  reps,
  isOpen,
  onClose,
  onSave,
}) => {
  const [businessName, setBusinessName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [phone, setPhone] = useState("");
  const [whatsappPhone, setWhatsappPhone] = useState("");
  const [zoneName, setZoneName] = useState("فيصل");
  const [subZoneName, setSubZoneName] = useState("شارع العشرين");
  const [address, setAddress] = useState("");
  const [status, setStatus] = useState<Merchant["status"]>("ACTIVE");
  const [assignedRepId, setAssignedRepId] = useState("");
  // لا توجد إحداثيات افتراضية — المعرض بدون موقع حقيقي يفضل بدون إحداثيات.
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [customValues, setCustomValues] = useState<Record<string, any>>({});

  useEffect(() => {
    if (merchant) {
      setBusinessName(merchant.businessName);
      setOwnerName(merchant.ownerName);
      setPhone(merchant.phone);
      setWhatsappPhone(merchant.whatsappPhone || merchant.phone);
      setZoneName(merchant.zoneName);
      setSubZoneName(merchant.subZoneName);
      setAddress(merchant.address);
      setStatus(merchant.status);
      setAssignedRepId(merchant.assignedRepId ? String(merchant.assignedRepId) : "");
      setLatitude(merchant.latitude);
      setLongitude(merchant.longitude);
      setCustomValues(merchant.customFieldValues || {});
    } else {
      setBusinessName("");
      setOwnerName("");
      setPhone("");
      setWhatsappPhone("");
      setZoneName(zones[0]?.name || "فيصل");
      setSubZoneName(zones[0]?.subZones[0]?.name || "شارع العشرين");
      setAddress("");
      setStatus("ACTIVE");
      setAssignedRepId("");
      setLatitude(null);
      setLongitude(null);
      setCustomValues({});
    }
  }, [merchant, zones]);

  // When zone changes, update subZone options
  const currentZoneObj = zones.find((z) => z.name === zoneName) || zones[0];

  const handleCustomChange = (key: string, val: any) => {
    setCustomValues((prev) => ({ ...prev, [key]: val }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const hasLat = latitude !== null && Number.isFinite(latitude);
    const hasLng = longitude !== null && Number.isFinite(longitude);
    if (hasLat !== hasLng) {
      window.alert("لازم تدخل خط العرض وخط الطول معاً — أو تسيبهم فاضيين مع بعض.");
      return;
    }
    if (hasLat && hasLng && latitude === 0 && longitude === 0) {
      window.alert("إحداثيات (0,0) غير مقبولة — أدخل موقع حقيقي للمعرض.");
      return;
    }
    const updated: Merchant = {
      id: merchant ? merchant.id : "m-" + Date.now(),
      businessName,
      ownerName,
      phone,
      whatsappPhone: whatsappPhone || phone,
      city: currentZoneObj?.city || "الجيزة",
      zoneName,
      subZoneName,
      address,
      latitude,
      longitude,
      status,
      assignedRepId: assignedRepId ? Number(assignedRepId) : null,
      isWhatsAppLead: merchant?.isWhatsAppLead || false,
      leadNotes: merchant?.leadNotes,
      lastVisitDate: merchant?.lastVisitDate,
      lastVisitRep: merchant?.lastVisitRep,
      totalOrdersCount: merchant?.totalOrdersCount || 0,
      totalSpent: merchant?.totalSpent || 0,
      customFieldValues: customValues,
      visits: merchant?.visits || [],
      createdAt: merchant?.createdAt || new Date().toISOString(),
    };

    onSave(updated);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 15 }}
          className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden max-h-[92vh] flex flex-col"
          dir="rtl"
        >
          {/* Header */}
          <div className="p-5 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
            <div className="flex items-center gap-2.5">
              <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  {merchant ? "تعديل بيانات المعرض / التاجر" : "إضافة معرض / تاجر جملة جديد"}
                </h3>
                <p className="text-xs text-slate-500">
                  إدارة بيانات المعرض والموقع الجغرافي والحقول المخصصة
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Form */}
          <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4 flex-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  اسم المعرض / المحل <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="مثال: سنتر الأهرام للأجهزة"
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white focus:border-blue-500 focus:outline-hidden"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  اسم التاجر / المالك <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="مثال: الحاج طارق النجار"
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white focus:border-blue-500 focus:outline-hidden"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  رقم الهاتف الأساسي <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="01012345678"
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white focus:border-blue-500 focus:outline-hidden font-mono"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  رقم الواتساب
                </label>
                <input
                  type="text"
                  value={whatsappPhone}
                  onChange={(e) => setWhatsappPhone(e.target.value)}
                  placeholder="01012345678"
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white focus:border-blue-500 focus:outline-hidden font-mono"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  المنطقة الرئيسية <span className="text-rose-500">*</span>
                </label>
                <select
                  value={zoneName}
                  onChange={(e) => {
                    const z = e.target.value;
                    setZoneName(z);
                    const found = zones.find((item) => item.name === z);
                    if (found && found.subZones.length > 0) {
                      setSubZoneName(found.subZones[0].name);
                    }
                  }}
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white focus:border-blue-500 focus:outline-hidden"
                >
                  {zones.map((z) => (
                    <option key={z.id} value={z.name}>
                      {z.name} ({z.city})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  المنطقة / الشارع الفرعي <span className="text-rose-500">*</span>
                </label>
                <select
                  value={subZoneName}
                  onChange={(e) => setSubZoneName(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white focus:border-blue-500 focus:outline-hidden"
                >
                  {currentZoneObj?.subZones.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">المندوب المسؤول</label>
                <select
                  value={assignedRepId}
                  onChange={(e) => setAssignedRepId(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white focus:border-blue-500 focus:outline-hidden"
                >
                  <option value="">بدون مندوب</option>
                  {reps.map((rep) => (
                    <option key={rep.id} value={rep.id}>
                      {rep.name} ({rep.username})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">
                  العنوان التفصيلي والعلامات المميزة
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="مثال: بجوار كشري التحرير، برج الإيمان، الدور الأرضي"
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white focus:border-blue-500 focus:outline-hidden"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">حالة التاجر</label>
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as any)}
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white focus:border-blue-500 focus:outline-hidden"
                >
                  <option value="ACTIVE">نشط</option>
                  <option value="FOLLOW_UP">يحتاج متابعة</option>
                  <option value="WHATSAPP_LEAD">وارد واتساب</option>
                  <option value="CLOSED">مغلق</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">خط العرض (Latitude)</label>
                <input
                  type="number"
                  step="any"
                  value={latitude ?? ""}
                  onChange={(e) => setLatitude(e.target.value === "" ? null : Number(e.target.value))}
                  placeholder="مثال: 30.0444"
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white font-mono"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1">خط الطول (Longitude)</label>
                <input
                  type="number"
                  step="any"
                  value={longitude ?? ""}
                  onChange={(e) => setLongitude(e.target.value === "" ? null : Number(e.target.value))}
                  placeholder="مثال: 31.2357"
                  className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white font-mono"
                />
              </div>
            </div>

            {/* Custom Dynamic Fields Section */}
            {customFields.length > 0 && (
              <div className="pt-3 border-t border-slate-100">
                <h4 className="text-xs font-bold text-slate-800 mb-3 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                  الحقول المخصصة المفعّلة
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {customFields.map((field) => {
                    const currentVal = customValues[field.key] ?? "";

                    return (
                      <div key={field.id}>
                        <label className="text-xs font-semibold text-slate-700 block mb-1">
                          {field.label} {field.required && <span className="text-rose-500">*</span>}
                        </label>
                        {field.type === "select" ? (
                          <select
                            value={currentVal}
                            onChange={(e) => handleCustomChange(field.key, e.target.value)}
                            className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white"
                          >
                            <option value="">-- اختر --</option>
                            {field.options?.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : field.type === "date" ? (
                          <input
                            type="date"
                            value={currentVal}
                            onChange={(e) => handleCustomChange(field.key, e.target.value)}
                            className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white"
                          />
                        ) : field.type === "number" ? (
                          <input
                            type="number"
                            value={currentVal}
                            onChange={(e) => handleCustomChange(field.key, e.target.value)}
                            placeholder={field.placeholder}
                            className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white"
                          />
                        ) : (
                          <input
                            type="text"
                            value={currentVal}
                            onChange={(e) => handleCustomChange(field.key, e.target.value)}
                            placeholder={field.placeholder}
                            className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-white"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Footer Buttons */}
            <div className="pt-4 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-100"
              >
                إلغاء
              </button>
              <button
                type="submit"
                className="flex items-center gap-1.5 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md transition-colors"
              >
                <Save className="w-4 h-4" />
                <span>حفظ بيانات التاجر</span>
              </button>
            </div>
          </form>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
