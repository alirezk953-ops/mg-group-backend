import React, { useState } from "react";
import { ShieldCheck, Navigation, Users } from "lucide-react";
import type { Staff } from "../../types";
import StaffTab from "../../StaffTab";
import { RepsManagementPage } from "./RepsManagementPage";

interface StaffAndRepsHubPageProps {
  currentRole: Staff["role"];
  theme?: "dark" | "light";
}

export const StaffAndRepsHubPage: React.FC<StaffAndRepsHubPageProps> = ({
  currentRole,
  theme = "dark",
}) => {
  const [subTab, setSubTab] = useState<"staff" | "reps">("staff");
  const isDark = theme === "dark";

  return (
    <div dir="rtl" className="space-y-6 pb-12 font-sans">
      <div
        className={`rounded-3xl border p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
          isDark
            ? "bg-gradient-to-r from-slate-900 via-indigo-950/50 to-slate-900 border-slate-800 shadow-xl"
            : "bg-white border-slate-200 shadow-sm"
        }`}
      >
        <div className="flex items-center gap-3.5">
          <div
            className={`w-12 h-12 rounded-2xl flex items-center justify-center border ${
              isDark
                ? "bg-rose-500/15 border-rose-500/30 text-rose-400"
                : "bg-rose-50 border-rose-200 text-rose-600"
            }`}
          >
            <Users className="w-6 h-6" />
          </div>
          <div>
            <h1 className={`text-xl font-black ${isDark ? "text-white" : "text-slate-900"}`}>
              إدارة الفريق والمناديب
            </h1>
            <p className={`text-xs mt-0.5 ${isDark ? "text-slate-400" : "text-slate-600"}`}>
              {subTab === "staff"
                ? "إضافة حسابات الدخول، تعديل رمز الدخول (PIN)، وتحديد صلاحية كل موظف."
                : "ضبط سقف العهدة، نطاق الـ GPS، المناطق المخصصة، والراتب والعمولة للمناديب والسائقين."}
            </p>
          </div>
        </div>

        <div
          className={`flex items-center gap-1.5 p-1.5 rounded-2xl border self-start lg:self-center ${
            isDark ? "bg-slate-950/80 border-slate-800" : "bg-slate-100 border-slate-200"
          }`}
        >
          <button
            type="button"
            onClick={() => setSubTab("staff")}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black transition-all ${
              subTab === "staff"
                ? "bg-rose-600 text-white shadow-md"
                : isDark
                ? "text-slate-400 hover:text-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>طاقم العمل والصلاحيات</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab("reps")}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black transition-all ${
              subTab === "reps"
                ? "bg-indigo-600 text-white shadow-md"
                : isDark
                ? "text-slate-400 hover:text-slate-200"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Navigation className="w-4 h-4" />
            <span>المناديب والسائقون والـ GPS</span>
          </button>
        </div>
      </div>

      {subTab === "staff" ? (
        <StaffTab currentRole={currentRole} />
      ) : (
        <div className={isDark ? "rounded-3xl bg-slate-100/95 text-slate-900 p-4 sm:p-6 border border-slate-800 shadow-xl" : ""}>
          <RepsManagementPage />
        </div>
      )}
    </div>
  );
};
