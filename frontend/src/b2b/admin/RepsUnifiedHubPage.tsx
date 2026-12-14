import { useEffect, useState, lazy, Suspense } from "react";
import {
  Smartphone,
  Eye,
  SlidersHorizontal,
} from "lucide-react";
import type { Staff } from "../../types";
import { DynamicFieldsBuilderPage } from "./DynamicFieldsBuilderPage";
const B2BRepAppLazy = lazy(() => import("../rep/B2BRepApp").then((m) => ({ default: m.B2BRepApp })));

type Section = "dynamic_fields" | "rep_app_preview";

interface RepsUnifiedHubPageProps {
  currentRole?: Staff["role"];
  initialSection?: Section;
}

interface PreviewRep {
  id: number;
  name: string;
  username: string;
  isActive: boolean;
  isOnline: boolean;
}

const SECTIONS: { id: Section; label: string; icon: typeof Eye; color: string }[] = [
  { id: "dynamic_fields", label: "حقول بيانات المعارض", icon: SlidersHorizontal, color: "bg-indigo-600" },
  { id: "rep_app_preview", label: "معاينة تطبيق المندوب", icon: Eye, color: "bg-emerald-600" },
];

/**
 * إعدادات حقول المعارض ومعاينة شاشة المندوب على الموبايل (بعد نقل العمليات الميدانية للقائمة الجانبية).
 */
export function RepsUnifiedHubPage({
  initialSection = "dynamic_fields",
}: RepsUnifiedHubPageProps) {
  const [activeSection, setActiveSection] = useState<Section>(initialSection);
  const [previewReps, setPreviewReps] = useState<PreviewRep[]>([]);
  const [selectedPreviewRep, setSelectedPreviewRep] = useState<number | "">("");
  const [previewLoading, setPreviewLoading] = useState(false);

  useEffect(() => {
    setActiveSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (activeSection !== "rep_app_preview" || selectedPreviewRep !== "") return;
    let cancelled = false;
    const load = async () => {
      setPreviewLoading(true);
      try {
        const token = localStorage.getItem("erp_token");
        const response = await fetch("/api/rep-admin/reps", {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data?.error || "تعذّر تحميل المناديب");
        if (cancelled) return;
        const reps: PreviewRep[] = data.reps || [];
        setPreviewReps(reps);
        const first = reps.find((r) => r.isActive) || reps[0];
        if (first) setSelectedPreviewRep(first.id);
      } catch {
        if (!cancelled) setPreviewReps([]);
      } finally {
        if (!cancelled) setPreviewLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeSection, selectedPreviewRep]);

  return (
    <div dir="rtl" className="space-y-6 pb-12 font-sans">
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl relative overflow-hidden">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shadow-inner">
              <SlidersHorizontal className="w-7 h-7" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                  إعدادات الميدان
                </span>
                <span className="text-xs text-slate-400">تخصيص بيانات المعارض ومعاينة الموبايل</span>
              </div>
              <h1 className="text-2xl font-black text-white mt-1">الحقول ومعاينة تطبيق المندوب</h1>
              <p className="text-xs text-slate-400 mt-1 max-w-2xl leading-relaxed">
                أضف حقول بيانات مخصصة تظهر للمندوب عند الزيارة، أو عاين شاشة أي مندوب بالضبط كما يراها على هاتفه بدون أي تعديل.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 bg-slate-950/80 p-1.5 rounded-2xl border border-slate-800 self-start lg:self-center shadow-lg">
            {SECTIONS.map(({ id, label, icon: Icon, color }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveSection(id)}
                aria-pressed={activeSection === id}
                className={`flex items-center gap-2 px-3.5 py-2.5 rounded-xl text-xs font-black transition-all ${
                  activeSection === id
                    ? `${color} text-white shadow-md`
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {activeSection === "dynamic_fields" && (
        <div className="rounded-3xl bg-slate-100/95 text-slate-900 p-4 sm:p-6 border border-slate-800 shadow-xl">
          <DynamicFieldsBuilderPage />
        </div>
      )}

      {activeSection === "rep_app_preview" && (
        <div className="animate-in fade-in duration-300 space-y-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
                <Smartphone className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">معاينة حية لشاشة المندوب في الشارع</h3>
                <p className="text-xs text-slate-400">
                  اختر المندوب لترى بالضبط ما يراه على هاتفه: خط السير، الزيارات، العهدة، والأوردرات — بصلاحية الأدمن وبدون أي تعديل.
                </p>
              </div>
            </div>
            <a
              href="/#rep"
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-bold text-emerald-400 hover:underline flex items-center gap-1 bg-emerald-950/40 border border-emerald-800/60 px-3 py-1.5 rounded-xl"
            >
              فتح في نافذة كاملة
            </a>
          </div>

          <div className="flex flex-wrap items-center gap-3 bg-slate-900/70 border border-slate-800 rounded-2xl p-4">
            <label className="text-xs font-bold text-slate-300" htmlFor="preview-rep-select">
              المندوب المعاين:
            </label>
            <select
              id="preview-rep-select"
              value={selectedPreviewRep}
              onChange={(e) => setSelectedPreviewRep(e.target.value ? Number(e.target.value) : "")}
              className="min-w-[220px] rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-bold text-white focus:outline-none"
            >
              <option value="">— اختر مندوباً —</option>
              {previewReps.map((rep) => (
                <option key={rep.id} value={rep.id}>
                  {rep.name} ({rep.username}) {rep.isActive ? "" : "— غير نشط"}
                </option>
              ))}
            </select>
            {previewLoading && <span className="text-[11px] text-slate-400">جارٍ التحميل...</span>}
            {!previewLoading && previewReps.length === 0 && (
              <span className="text-[11px] text-rose-400">لا يوجد مناديب لعرضهم</span>
            )}
            <span className="mr-auto text-[11px] text-emerald-400 font-bold">وضع القراءة فقط</span>
          </div>

          {selectedPreviewRep === "" ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-950/60 py-16 text-center text-xs text-slate-400">
              اختر مندوباً من القائمة لعرض شاشته كما يراها.
            </div>
          ) : (
            <div className="flex justify-center p-2 sm:p-6 bg-slate-950/70 border border-slate-900 rounded-3xl">
              <div className="w-full max-w-md bg-white rounded-[2.5rem] shadow-2xl overflow-hidden border-4 border-slate-800 min-h-[750px]">
                <Suspense fallback={<div className="p-6 text-center text-slate-400">Loading...</div>}>
                  <B2BRepAppLazy
                  key={selectedPreviewRep}
                  previewRepId={Number(selectedPreviewRep)}
                  readOnly
                  backLabel="إغلاق المعاينة"
                  />
                </Suspense>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
