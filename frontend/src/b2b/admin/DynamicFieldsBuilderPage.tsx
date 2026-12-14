import React, { useState, useEffect } from "react";
import { motion, AnimatePresence, Reorder } from "framer-motion";
import { toast } from "sonner";
import {
  Plus,
  Trash2,
  Eye,
  Smartphone,
  Monitor,
  Settings2,
  RotateCcw,
  GripVertical,
  Type,
  Hash,
  List,
  Calendar,
  Sparkles,
  CheckCircle2,
  EyeOff,
} from "lucide-react";
import type { CustomFieldDefinition, CustomFieldType } from "../types";
import { repApi } from "../services/repApi";

/* ── Field type config ── */
const FIELD_TYPE_CONFIG: Record<
  CustomFieldType,
  { label: string; icon: typeof Type; color: string; bg: string; border: string }
> = {
  text: {
    label: "نص",
    icon: Type,
    color: "text-blue-600",
    bg: "bg-blue-50",
    border: "border-blue-200",
  },
  number: {
    label: "رقم",
    icon: Hash,
    color: "text-indigo-600",
    bg: "bg-indigo-50",
    border: "border-indigo-200",
  },
  select: {
    label: "قائمة",
    icon: List,
    color: "text-amber-600",
    bg: "bg-amber-50",
    border: "border-amber-200",
  },
  date: {
    label: "تاريخ",
    icon: Calendar,
    color: "text-emerald-600",
    bg: "bg-emerald-50",
    border: "border-emerald-200",
  },
};

export const DynamicFieldsBuilderPage: React.FC = () => {
  const [fields, setFields] = useState<CustomFieldDefinition[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const loadFields = React.useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await repApi.customFields(true);
      setFields(data.fields as CustomFieldDefinition[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "تعذّر تحميل الحقول من السيرفر");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFields();
  }, [loadFields]);

  /* Form state */
  const [label, setLabel] = useState("");
  const [key, setKey] = useState("");
  const [type, setType] = useState<CustomFieldType>("text");
  const [optionsStr, setOptionsStr] = useState("");
  const [showToRep, setShowToRep] = useState(true);
  const [required, setRequired] = useState(false);
  const [placeholder, setPlaceholder] = useState("");
  const [formFocused, setFormFocused] = useState(false);

  /* Preview state */
  const [previewMode, setPreviewMode] = useState<"admin" | "rep">("rep");
  const [mockValues, setMockValues] = useState<Record<string, string>>({});

  /* Auto-generate key */
  const generateKey = (text: string) =>
    text
      .trim()
      .toLowerCase()
      .replace(/[\s\-_]+/g, "_")
      .replace(/[^a-z0-9_]/g, "");

  const handleLabelChange = (text: string) => {
    setLabel(text);
    if (!key || key === generateKey(label)) setKey(generateKey(text));
  };

  const handleAddField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) {
      toast.error("يرجى إدخال اسم الحقل");
      return;
    }
    const fieldKey = key.trim() || "field_" + Date.now();
    let parsedOptions: string[] = [];
    if (type === "select") {
      parsedOptions = optionsStr
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean);
      if (parsedOptions.length === 0) {
        toast.error("يرجى كتابة خيار واحد على الأقل");
        return;
      }
    }
    try {
      await repApi.createCustomField({
        label: label.trim(),
        key: fieldKey,
        type,
        options: parsedOptions,
        showToRep,
        required,
        placeholder: placeholder.trim() || undefined,
      });
      toast.success(`✅ تمت إضافة الحقل "${label.trim()}" في السيرفر`);
      setLabel(""); setKey(""); setType("text");
      setOptionsStr(""); setShowToRep(true); setRequired(false); setPlaceholder("");
      await loadFields();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر حفظ الحقل");
    }
  };

  const handleDeleteField = async (id: string, fieldLabel: string) => {
    try {
      await repApi.deleteCustomField(id);
      toast.success(`تم حذف الحقل "${fieldLabel}" من السيرفر`);
      await loadFields();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر حذف الحقل");
    }
  };

  const handleToggleShowToRep = async (field: CustomFieldDefinition) => {
    try {
      await repApi.updateCustomField(field.id, { showToRep: !field.showToRep });
      await loadFields();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر تحديث الحقل");
    }
  };

  const handleToggleRequired = async (field: CustomFieldDefinition) => {
    try {
      await repApi.updateCustomField(field.id, { required: !field.required });
      await loadFields();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر تحديث الحقل");
    }
  };

  const handleReorder = async (next: CustomFieldDefinition[]) => {
    setFields(next);
    try {
      await Promise.all(next.map((f, i) => repApi.updateCustomField(f.id, { order: i + 1 })));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "تعذّر حفظ الترتيب");
      await loadFields();
    }
  };

  const handleResetDefaults = () => {
    void loadFields();
    toast.info("تمت إعادة التحميل من السيرفر");
  };

  const previewFields = previewMode === "rep" ? fields.filter((f) => f.showToRep) : fields;

  return (
    <div className="space-y-6" dir="rtl">
      {error && (
        <div className="px-4 py-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
          {error}
        </div>
      )}
      {loading && <div className="text-xs text-slate-400">جارٍ تحميل الحقول من السيرفر...</div>}
      {/* ── Page Header ── */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
              تخصيص الحقول
            </span>
            <span className="text-xs text-slate-400">بناء حقول بيانات المعارض المخصصة</span>
          </div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">
            إعدادات حقول التجار
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            خصص بيانات المعارض وتحكم فيما يظهر للمندوب — مع معاينة حية لحظية
          </p>
        </div>
        <button
          type="button"
          onClick={handleResetDefaults}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-xs font-semibold shadow-xs transition-colors"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          إعادة تحميل من السيرفر
        </button>
      </div>

      {/* ── Two-Column Layout ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

        {/* ══ RIGHT COLUMN: Builder (7 cols) ══ */}
        <div className="lg:col-span-7 space-y-5">

          {/* Card: Add Field Form */}
          <motion.div
            animate={{ boxShadow: formFocused ? "0 0 0 3px rgba(37,99,235,0.12), 0 4px 20px rgba(15,23,42,0.08)" : "0 1px 4px rgba(15,23,42,0.06)" }}
            className="bg-white rounded-3xl border border-slate-200/80 p-6 transition-shadow"
          >
            <div className="flex items-center gap-2.5 mb-5 pb-4 border-b border-slate-100">
              <div className="p-2.5 bg-blue-50 rounded-2xl">
                <Plus className="w-5 h-5 text-blue-600" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900">إضافة حقل مخصص جديد</h3>
                <p className="text-xs text-slate-500">حدد نوع الحقل وصلاحية عرضه للمندوب</p>
              </div>
            </div>

            {/* Field Type Selector — visual cards */}
            <div className="mb-5">
              <label className="text-xs font-black text-slate-700 block mb-2.5">
                نوع الحقل <span className="text-rose-500">*</span>
              </label>
              <div className="grid grid-cols-4 gap-2">
                {(Object.entries(FIELD_TYPE_CONFIG) as [CustomFieldType, typeof FIELD_TYPE_CONFIG[CustomFieldType]][]).map(
                  ([t, cfg]) => {
                    const Icon = cfg.icon;
                    const isActive = type === t;
                    return (
                      <motion.button
                        key={t}
                        type="button"
                        whileTap={{ scale: 0.95 }}
                        onClick={() => setType(t)}
                        className={`flex flex-col items-center gap-1.5 p-3 rounded-2xl border-2 transition-all ${
                          isActive
                            ? `${cfg.bg} ${cfg.border} shadow-sm`
                            : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                        }`}
                      >
                        <Icon className={`w-5 h-5 ${isActive ? cfg.color : "text-slate-400"}`} />
                        <span className={`text-[11px] font-black ${isActive ? cfg.color : "text-slate-500"}`}>
                          {cfg.label}
                        </span>
                      </motion.button>
                    );
                  }
                )}
              </div>
            </div>

            <form
              onSubmit={handleAddField}
              onFocus={() => setFormFocused(true)}
              onBlur={() => setFormFocused(false)}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    اسم الحقل (عربي) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={label}
                    onChange={(e) => handleLabelChange(e.target.value)}
                    placeholder="مثال: رقم السجل التجاري"
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-slate-50/60 focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 focus:outline-none transition-all"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    المعرف البرمجي (auto)
                  </label>
                  <input
                    type="text"
                    value={key}
                    onChange={(e) => setKey(e.target.value)}
                    placeholder="commercial_reg_no"
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-slate-50/60 font-mono text-slate-700 focus:bg-white focus:border-blue-500 focus:outline-none transition-all"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    نص توضيحي (Placeholder)
                  </label>
                  <input
                    type="text"
                    value={placeholder}
                    onChange={(e) => setPlaceholder(e.target.value)}
                    placeholder="مثال: اكتب البيانات هنا..."
                    className="w-full text-xs p-2.5 rounded-xl border border-slate-300 bg-slate-50/60 focus:bg-white focus:border-blue-500 focus:outline-none transition-all"
                  />
                </div>
              </div>

              {/* Select Options */}
              <AnimatePresence>
                {type === "select" && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="bg-amber-50 border border-amber-200 rounded-2xl p-4 overflow-hidden"
                  >
                    <label className="text-xs font-black text-amber-900 block mb-2">
                      خيارات القائمة (سطر لكل خيار) <span className="text-rose-500">*</span>
                    </label>
                    <textarea
                      rows={3}
                      value={optionsStr}
                      onChange={(e) => setOptionsStr(e.target.value)}
                      placeholder={"الخيار الأول\nالخيار الثاني\nالخيار الثالث"}
                      className="w-full text-xs p-2.5 rounded-xl border border-amber-300 bg-white focus:outline-none font-medium resize-none"
                    />
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Toggle Switches */}
              <div className="flex items-center gap-4 pt-1">
                {/* Show to Rep toggle */}
                <button
                  type="button"
                  onClick={() => setShowToRep(!showToRep)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-bold transition-all ${
                    showToRep
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-100 text-slate-500 border-slate-200"
                  }`}
                >
                  {showToRep ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  {showToRep ? "يظهر للمندوب" : "مخفي عن المندوب"}
                </button>

                {/* Required toggle */}
                <button
                  type="button"
                  onClick={() => setRequired(!required)}
                  className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-bold transition-all ${
                    required
                      ? "bg-rose-50 text-rose-700 border-rose-200"
                      : "bg-slate-100 text-slate-500 border-slate-200"
                  }`}
                >
                  {required ? <Sparkles className="w-3.5 h-3.5" /> : <span className="text-base leading-none">○</span>}
                  {required ? "إلزامي *" : "اختياري"}
                </button>
              </div>

              {/* Submit */}
              <div className="pt-1 flex justify-end">
                <motion.button
                  type="submit"
                  whileTap={{ scale: 0.96 }}
                  className="flex items-center gap-2 px-6 py-2.5 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white text-xs font-black shadow-lg shadow-blue-500/25 transition-all"
                >
                  <Plus className="w-4 h-4" />
                  إضافة الحقل للفورم
                </motion.button>
              </div>
            </form>
          </motion.div>

          {/* Card: Reorder Fields (Drag & Drop) */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-6 shadow-sm">
            <div className="flex items-center justify-between mb-5 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <Settings2 className="w-5 h-5 text-indigo-600" />
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    الحقول الحالية ({fields.length})
                  </h3>
                  <p className="text-[11px] text-slate-400">اسحب لإعادة الترتيب</p>
                </div>
              </div>
              <span className="text-[11px] text-slate-400 flex items-center gap-1">
                <GripVertical className="w-3.5 h-3.5" />
                Drag & Drop
              </span>
            </div>

            {fields.length === 0 ? (
              <div className="py-10 text-center text-slate-400 text-xs">
                لا توجد حقول مضافة بعد. أضف أول حقل من الفورم أعلاه.
              </div>
            ) : (
              <Reorder.Group axis="y" values={fields} onReorder={handleReorder} className="space-y-2.5">
                <AnimatePresence>
                  {fields.map((field, _idx) => {
                    const cfg = FIELD_TYPE_CONFIG[field.type];
                    const Icon = cfg.icon;
                    return (
                      <Reorder.Item
                        key={field.id}
                        value={field}
                        className="bg-slate-50 hover:bg-white rounded-2xl border border-slate-200/80 p-3.5 flex items-center gap-3 shadow-xs hover:shadow-sm transition-all cursor-grab active:cursor-grabbing active:shadow-md active:scale-[1.01] active:z-10"
                      >
                        {/* Drag handle */}
                        <GripVertical className="w-4 h-4 text-slate-300 shrink-0" />

                        {/* Type icon badge */}
                        <div className={`w-8 h-8 rounded-xl ${cfg.bg} flex items-center justify-center shrink-0`}>
                          <Icon className={`w-4 h-4 ${cfg.color}`} />
                        </div>

                        {/* Field Info */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-black text-slate-900 text-xs">{field.label}</span>
                            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono bg-slate-200 text-slate-600">
                              {field.key}
                            </span>
                            <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold ${cfg.bg} ${cfg.color} border ${cfg.border}`}>
                              {cfg.label}
                            </span>
                          </div>
                          {field.options && field.options.length > 0 && (
                            <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                              {field.options.join(" • ")}
                            </p>
                          )}
                        </div>

                        {/* Toggles */}
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleToggleShowToRep(field)}
                            className={`p-1.5 rounded-lg border transition-colors ${
                              field.showToRep
                                ? "bg-emerald-50 border-emerald-200 text-emerald-600"
                                : "bg-slate-100 border-slate-200 text-slate-400"
                            }`}
                            title={field.showToRep ? "يظهر للمندوب" : "مخفي عن المندوب"}
                          >
                            {field.showToRep ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleToggleRequired(field)}
                            className={`p-1.5 rounded-lg border text-[10px] font-black transition-colors ${
                              field.required
                                ? "bg-rose-50 border-rose-200 text-rose-600"
                                : "bg-slate-100 border-slate-200 text-slate-400"
                            }`}
                            title={field.required ? "إلزامي" : "اختياري"}
                          >
                            {field.required ? "✱" : "○"}
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleDeleteField(field.id, field.label)}
                            className="p-1.5 rounded-lg border border-transparent hover:border-rose-200 text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                            title="حذف الحقل"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </Reorder.Item>
                    );
                  })}
                </AnimatePresence>
              </Reorder.Group>
            )}
          </div>
        </div>

        {/* ══ LEFT COLUMN: Live Preview (5 cols) ══ */}
        <div className="lg:col-span-5 sticky top-4 space-y-3">
          {/* Preview Controls */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3 shadow-xs flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Eye className="w-4 h-4 text-blue-600" />
              <span className="text-xs font-black text-slate-800">معاينة حية تفاعلية</span>
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            </div>
            <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl">
              {(["rep", "admin"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPreviewMode(mode)}
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                    previewMode === mode
                      ? "bg-white text-blue-600 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {mode === "rep" ? (
                    <><Smartphone className="w-3.5 h-3.5" /><span>مندوب</span></>
                  ) : (
                    <><Monitor className="w-3.5 h-3.5" /><span>أدمن</span></>
                  )}
                </button>
              ))}
            </div>
          </div>

          {/* Mobile Mockup */}
          {previewMode === "rep" ? (
            <div className="w-full max-w-xs mx-auto">
              {/* Phone shell */}
              <div className="bg-slate-900 rounded-[2.5rem] p-2.5 shadow-2xl border-4 border-slate-800">
                {/* Dynamic island */}
                <div className="w-28 h-5 bg-slate-800 rounded-full mx-auto mb-2 flex items-center justify-center gap-1.5">
                  <div className="w-2 h-2 rounded-full bg-slate-900" />
                  <div className="w-6 h-1.5 rounded-full bg-slate-900" />
                </div>

                {/* Screen */}
                <div className="bg-slate-50 rounded-[2rem] overflow-hidden">
                  {/* Status bar */}
                  <div className="bg-white px-4 py-2 flex items-center justify-between border-b border-slate-100">
                    <span className="text-[9px] font-black text-slate-900">9:41</span>
                    <span className="text-[9px] text-slate-400 font-bold">MG Field App</span>
                    <span className="text-[9px] font-black text-slate-900">●●●</span>
                  </div>

                  {/* App header */}
                  <div className="bg-white px-4 pt-3 pb-2.5 border-b border-slate-100">
                    <div className="flex items-center justify-between">
                      <div>
                        <span className="text-[9px] font-bold text-blue-600 block">تطبيق المندوب الميداني</span>
                        <span className="text-xs font-black text-slate-900">إضافة بيانات المعرض</span>
                      </div>
                      <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute h-full w-full rounded-full bg-emerald-400 opacity-60" />
                        <span className="relative rounded-full h-2 w-2 bg-emerald-500" />
                      </span>
                    </div>
                    <p className="text-[9px] text-slate-400 mt-0.5">
                      {previewFields.length} حقل مخصص للمندوب
                    </p>
                  </div>

                  {/* Fields in mobile */}
                  <div className="p-3 space-y-2 max-h-[380px] overflow-y-auto">
                    <AnimatePresence>
                      {previewFields.map((field) => {
                        const cfg = FIELD_TYPE_CONFIG[field.type];
                        const Icon = cfg.icon;
                        return (
                          <motion.div
                            key={field.id}
                            layout
                            initial={{ opacity: 0, y: 8 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="bg-white p-2.5 rounded-2xl border border-slate-200/80 shadow-xs"
                          >
                            <div className="flex items-center justify-between mb-1.5">
                              <div className="flex items-center gap-1.5">
                                <div className={`w-5 h-5 rounded-lg ${cfg.bg} flex items-center justify-center`}>
                                  <Icon className={`w-3 h-3 ${cfg.color}`} />
                                </div>
                                <label className="text-[10px] font-black text-slate-800">
                                  {field.label}
                                  {field.required && <span className="text-rose-500 mr-0.5">*</span>}
                                </label>
                              </div>
                            </div>
                            {field.type === "select" ? (
                              <select
                                value={mockValues[field.key] || ""}
                                onChange={(e) => setMockValues({ ...mockValues, [field.key]: e.target.value })}
                                className="w-full text-[10px] p-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:outline-none"
                              >
                                <option value="">— اختر خياراً —</option>
                                {field.options?.map((opt) => (
                                  <option key={opt} value={opt}>{opt}</option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
                                placeholder={field.placeholder || "اكتب هنا..."}
                                value={mockValues[field.key] || ""}
                                onChange={(e) => setMockValues({ ...mockValues, [field.key]: e.target.value })}
                                className="w-full text-[10px] p-1.5 rounded-lg border border-slate-200 bg-slate-50 focus:outline-none"
                              />
                            )}
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>

                    {previewFields.length === 0 && (
                      <div className="py-8 text-center text-[10px] text-slate-400">
                        لا توجد حقول مفعلة للمندوب<br />
                        <span className="text-[9px]">فعّل "يظهر للمندوب" من القائمة اليسار</span>
                      </div>
                    )}

                    {/* Save button mockup */}
                    <button
                      type="button"
                      onClick={() => toast.info("هذه معاينة حية تفاعلية")}
                      className="w-full py-2 rounded-2xl bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-black text-[10px] shadow-md shadow-blue-500/25 mt-1"
                    >
                      <CheckCircle2 className="w-3 h-3 inline ml-1" />
                      حفظ ومتابعة خط السير
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Admin Web Mockup */
            <div className="bg-white rounded-3xl border border-slate-200 shadow-lg overflow-hidden">
              <div className="bg-gradient-to-r from-slate-800 to-slate-900 px-5 py-3.5 flex items-center gap-2">
                <div className="flex gap-1.5">
                  <div className="w-3 h-3 rounded-full bg-rose-400" />
                  <div className="w-3 h-3 rounded-full bg-amber-400" />
                  <div className="w-3 h-3 rounded-full bg-emerald-400" />
                </div>
                <span className="text-xs font-bold text-slate-400 mr-auto">فورم إضافة / تعديل تاجر</span>
              </div>

              <div className="p-5 text-right space-y-3 max-h-[520px] overflow-y-auto">
                <div className="pb-3 border-b border-slate-100">
                  <span className="inline-block px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 mb-1">
                    معاينة شاشة الأدمن — جميع الحقول
                  </span>
                  <p className="text-xs text-slate-400">تظهر هنا جميع الحقول بدون استثناء</p>
                </div>

                <AnimatePresence>
                  {fields.map((field) => {
                    const cfg = FIELD_TYPE_CONFIG[field.type];
                    const Icon = cfg.icon;
                    return (
                      <motion.div
                        key={field.id}
                        layout
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 hover:border-slate-300 transition-colors"
                      >
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-1.5">
                            <div className={`w-6 h-6 rounded-lg ${cfg.bg} flex items-center justify-center`}>
                              <Icon className={`w-3.5 h-3.5 ${cfg.color}`} />
                            </div>
                            <label className="text-xs font-black text-slate-800">
                              {field.label}
                              {field.required && <span className="text-rose-500 mr-0.5">*</span>}
                            </label>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-mono text-slate-400">{field.key}</span>
                            {!field.showToRep && (
                              <span className="px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-slate-200 text-slate-500">
                                مخفي للمندوب
                              </span>
                            )}
                          </div>
                        </div>
                        {field.type === "select" ? (
                          <select className="w-full text-xs p-2 rounded-xl border border-slate-200 bg-white focus:outline-none">
                            <option value="">— اختر خياراً —</option>
                            {field.options?.map((opt) => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
                            placeholder={field.placeholder || "أدخل القيمة..."}
                            className="w-full text-xs p-2 rounded-xl border border-slate-200 bg-white focus:outline-none"
                          />
                        )}
                      </motion.div>
                    );
                  })}
                </AnimatePresence>

                {fields.length === 0 && (
                  <div className="py-10 text-center text-xs text-slate-400">
                    لا توجد حقول. أضف حقلاً من الفورم.
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
