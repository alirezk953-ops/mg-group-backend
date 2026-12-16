import { repAdminApi } from "../services/repAdminApi";
import { useEffect, useState, lazy, Suspense } from "react";
import { Smartphone, Settings } from "lucide-react";
import type { Staff } from "../../types";
import StaffTab from "../../StaffTab";
import { RepsManagementPage } from "./RepsManagementPage";

const B2BRepAppLazy = lazy(() =>
  import("../rep/B2BRepApp").then((m) => ({ default: m.B2BRepApp }))
);

export interface RepsUnifiedHubPageProps {
  currentRole?: Staff["role"];
}

interface PreviewRep {
  id: number;
  name: string;
  username: string;
  isActive: boolean;
  isOnline: boolean;
}


function MaintenanceCleanupCard() {
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<string>("");
  const run = async (label: string, targets: any) => {
    if (!window.confirm("تأكيد تنظيف بيانات الاختبار المحددة؟ لا يمكن التراجع.")) return;
    setBusy(label); setResult("");
    try {
      const r = await repAdminApi.maintenanceCleanup(targets);
      setResult(JSON.stringify((r as any).result ?? r));
    } catch (e: any) {
      setResult(e?.message || "فشل التنفيذ");
    } finally { setBusy(null); }
  };
  return (
    <div className="bg-slate-900/70 border border-slate-800 rounded-2xl p-4 space-y-3">
      <div>
        <h4 className="text-sm font-black text-white">صيانة / تنظيف بيانات الاختبار (ADMIN)</h4>
        <p className="text-[11px] text-slate-400 mt-1">يحذف فقط السجلات التجريبية المعلّمة (__...) أو جلسات البوت المنتهية. لا يحذف بيانات تشغيل حقيقية.</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button disabled={!!busy} onClick={() => run("bot", { expiredBotSessions: true })} className="px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs font-bold text-white disabled:opacity-50">{busy==="bot"?"جارٍ..." : "حذف جلسات البوت المنتهية"}</button>
        <button disabled={!!busy} onClick={() => run("visits", { testVisits: true })} className="px-3 py-2 rounded-xl bg-amber-900/40 border border-amber-700/50 text-xs font-bold text-amber-200 disabled:opacity-50">{busy==="visits"?"جارٍ..." : "حذف زيارات الاختبار (__)"}</button>
        <button disabled={!!busy} onClick={() => run("loads", { testCustodyLoads: true })} className="px-3 py-2 rounded-xl bg-rose-900/40 border border-rose-700/50 text-xs font-bold text-rose-200 disabled:opacity-50">{busy==="loads"?"جارٍ..." : "حذف حمولات اختبار غير مؤكدة"}</button>
      </div>
      {result && <pre className="text-[11px] text-slate-300 bg-slate-950 border border-slate-800 rounded-xl p-3 whitespace-pre-wrap" dir="ltr">{result}</pre>}
    </div>
  );
}
export function RepsUnifiedHubPage({ currentRole }: RepsUnifiedHubPageProps) {
  const [previewReps, setPreviewReps] = useState<PreviewRep[]>([]);
  const [selectedPreviewRep, setSelectedPreviewRep] = useState<number | "">("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const safeRole = currentRole || "EMPLOYEE";

  useEffect(() => {
    if (selectedPreviewRep !== "") return;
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
  }, [selectedPreviewRep]);

  return (
    <div dir="rtl" className="space-y-10 pb-12 font-sans">
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl relative overflow-hidden">
        <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-indigo-500/20 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shadow-inner">
              <Settings className="w-7 h-7" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                  الإعدادات الكاملة
                </span>
              </div>
              <h1 className="text-2xl font-black text-white mt-1">الإعدادات الكاملة</h1>
              <p className="text-xs text-slate-400 mt-1 max-w-2xl leading-relaxed">
                إدارة الفريق والصلاحيات، إعدادات المناديب والسائقين والـGPS، ومعاينة تطبيق المندوب — كل ذلك في صفحة واحدة.
              </p>
            </div>
          </div>
        </div>
      </div>

      <section className="space-y-4" aria-labelledby="settings-staff-heading">
        <h2 id="settings-staff-heading" className="text-lg font-black text-slate-800 dark:text-slate-100 px-1">
          طاقم العمل والصلاحيات
        </h2>
        <StaffTab currentRole={safeRole} />
      </section>

      <section className="space-y-4" aria-labelledby="settings-reps-heading">
        <h2 id="settings-reps-heading" className="text-lg font-black text-slate-800 dark:text-slate-100 px-1">
          المناديب والسائقون والـGPS
        </h2>
        <div className="rounded-3xl bg-slate-100/95 text-slate-900 p-4 sm:p-6 border border-slate-200 shadow-xl">
          <RepsManagementPage />
        </div>
      </section>

      <section className="space-y-4" aria-labelledby="settings-preview-heading">
        <h2 id="settings-preview-heading" className="text-lg font-black text-slate-800 dark:text-slate-100 px-1">
          معاينة تطبيق المندوب
        </h2>
        <div className="animate-in fade-in duration-300 space-y-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center">
                <Smartphone className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">معاينة حية لشاشة المندوب</h3>
                <p className="text-xs text-slate-400">
                  اختر المندوب لترى شاشته كما يراها على هاتفه (وضع قراءة).
                </p>
              </div>
            </div>
            <a
              href="/#rep"
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-bold text-emerald-400 hover:underline flex items-center gap-1 bg-emerald-950/40 border border-emerald-800/60 px-3 py-1.5 rounded-xl w-fit"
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
      </section>

      <section className="max-w-[1700px] mx-auto mt-6">
        <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-4 sm:p-5">
          <MaintenanceCleanupCard />
        </div>
      </section>
    </div>
  );
}
