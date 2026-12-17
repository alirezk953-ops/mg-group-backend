import React, { useEffect, useState } from "react";
import { Users, UserPlus, Shield, Trash2, Edit3, CheckCircle2, AlertCircle, UserX, UserCheck } from "lucide-react";
import type { Staff } from "./types";

const API_BASE_URL = "/api";

function authHeaders(extra?: Record<string, string>) {
  const token = localStorage.getItem("erp_token");
  return {
    ...(extra || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function readApiError(res: Response, fallback: string) {
  const data = await res.json().catch(() => ({} as any));
  return (data && (data.error || data.message)) || fallback;
}

export default function StaffTab({ currentRole }: { currentRole: Staff["role"] }) {
  const [staffList, setStaffList] = useState<Staff[]>([]);
  const [loading, setLoading] = useState(true);
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<Staff["role"]>("EMPLOYEE");
  const [pin, setPin] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [msg, setMsg] = useState<{ text: string; type: "success" | "error" } | null>(null);

  const fetchStaff = async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/staff`, { headers: authHeaders() });
      if (res.status === 401) {
        setMsg({ text: "انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.", type: "error" });
        return;
      }
      if (!res.ok) {
        console.warn("fetchStaff failed", res.status);
        return;
      }
      const data = await res.json().catch(() => []);
      setStaffList(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStaff();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!username.trim() || !name.trim()) {
      setMsg({ text: "اسم المستخدم والاسم الكامل مطلوبان", type: "error" });
      return;
    }

    const cleanPin = pin.trim();
    if (!editingId && (cleanPin.length < 4 || cleanPin.length > 128)) {
      setMsg({ text: "رمز الدخول مطلوب ويجب أن يكون 4 أحرف على الأقل", type: "error" });
      return;
    }
    // عند التعديل: ترك PIN فارغاً يعني الإبقاء على الرمز الحالي، وليس تصفيره.
    if (editingId && cleanPin && (cleanPin.length < 4 || cleanPin.length > 128)) {
      setMsg({ text: "رمز الدخول الجديد يجب أن يكون 4 أحرف على الأقل", type: "error" });
      return;
    }
    if (editingId !== null && (!Number.isInteger(editingId) || editingId <= 0)) {
      setMsg({ text: "معرّف الموظف غير صالح", type: "error" });
      return;
    }

    setSubmitting(true);
    setMsg(null);

    try {
      const url = editingId ? `${API_BASE_URL}/staff/${editingId}` : `${API_BASE_URL}/staff`;
      const method = editingId ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          username: username.trim(),
          name: name.trim(),
          role,
          ...(cleanPin ? { pin: cleanPin } : {}),
        }),
      });

      if (res.ok) {
        setMsg({
          text: editingId ? "تم تعديل الموظف بنجاح!" : "تم إضافة المستخدم الجديد بنجاح!",
          type: "success",
        });
        setUsername("");
        setName("");
        setPin("");
        setRole("EMPLOYEE");
        setEditingId(null);
        await fetchStaff();
      } else if (res.status === 401) {
        setMsg({ text: "انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.", type: "error" });
      } else {
        setMsg({ text: await readApiError(res, "فشل حفظ المستخدم"), type: "error" });
      }
    } catch (err: any) {
      setMsg({ text: "خطأ: " + (err?.message || "تعذر الاتصال"), type: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (currentRole !== "ADMIN") {
      alert("عذراً، المدير العام (Admin) فقط هو من يملك صلاحية حذف المستخدمين!");
      return;
    }
    if (!Number.isInteger(id) || id <= 0) return;
    if (submitting) return;

    if (!confirm("هل أنت متأكد من حذف هذا المستخدم؟")) return;

    setSubmitting(true);
    try {
      const res = await fetch(`${API_BASE_URL}/staff/${id}`, { method: "DELETE", headers: authHeaders() });
      if (res.ok) {
        await fetchStaff();
      } else if (res.status === 401) {
        setMsg({ text: "انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.", type: "error" });
      } else {
        setMsg({ text: await readApiError(res, "فشل حذف المستخدم"), type: "error" });
      }
    } catch (err: any) {
      setMsg({ text: "خطأ: " + (err?.message || "تعذر الاتصال"), type: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (s: Staff) => {
    if (currentRole !== "ADMIN") {
      alert("عذراً، تعطيل/تفعيل المستخدمين متاح فقط للمدير العام (Admin)!");
      return;
    }
    if (s.username === "admin") {
      alert("لا يمكن تعطيل حساب admin الأساسي.");
      return;
    }
    if (submitting) return;
    const nextActive = s.isActive === false;
    if (!nextActive && !confirm("تعطيل المستخدم يمنعه من تسجيل الدخول مع الحفاظ على بياناته المرتبطة. متابعة؟")) return;

    setSubmitting(true);
    setMsg(null);
    try {
      const res = await fetch(`${API_BASE_URL}/staff/${s.id}`, {
        method: "PUT",
        headers: authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ isActive: nextActive }),
      });
      if (res.ok) {
        setMsg({
          text: nextActive ? "تم تفعيل المستخدم بنجاح!" : "تم تعطيل المستخدم مع الحفاظ على بياناته.",
          type: "success",
        });
        await fetchStaff();
      } else if (res.status === 401) {
        setMsg({ text: "انتهت الجلسة. يرجى تسجيل الدخول مرة أخرى.", type: "error" });
      } else {
        setMsg({ text: await readApiError(res, "فشل تغيير حالة المستخدم"), type: "error" });
      }
    } catch (err: any) {
      setMsg({ text: "خطأ: " + (err?.message || "تعذر الاتصال"), type: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleEdit = (s: Staff) => {
    if (currentRole !== "ADMIN") {
      alert("عذراً، تعديل الصلاحيات متاح فقط للمدير العام (Admin)!");
      return;
    }
    setEditingId(s.id);
    setUsername(s.username);
    setName(s.name);
    setRole(s.role);
    setPin("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="space-y-6">
      {/* نموذج إضافة وتعديل المستخدمين */}
      {currentRole === "ADMIN" ? (
        <div className="bg-slate-900/60 border border-slate-800 p-6 rounded-2xl backdrop-blur-md shadow-xl">
          <h2 className="text-base font-bold text-slate-100 flex items-center gap-2 mb-4">
            <UserPlus className="w-5 h-5 text-indigo-400" />
            {editingId ? "تعديل بيانات وصلاحيات الموظف" : "إضافة موظف جديد وتحديد صلاحياته"}
          </h2>

          {msg && (
            <div
              className={`p-3 rounded-xl mb-4 text-xs font-semibold flex items-center gap-2 ${
                msg.type === "success"
                  ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                  : "bg-red-500/10 text-red-400 border border-red-500/20"
              }`}
            >
              {msg.type === "success" ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
              {msg.text}
            </div>
          )}

          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">اسم المستخدم للدخول</label>
              <input
                type="text"
                placeholder="مثال: ahmed_orders"
                value={username}
                disabled={!!editingId}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-indigo-500 disabled:opacity-50"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">الاسم الكامل</label>
              <input
                type="text"
                placeholder="مثال: أحمد عبد الله"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">مستوى الصلاحية</label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as Staff["role"])}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-indigo-500 font-semibold"
              >
                <option value="ADMIN">مدير عام (كامل الصلاحيات)</option>
                <option value="SUPPORT">خدمة عملاء ودعم بشري</option>
                <option value="EMPLOYEE">موظف مبيعات وطلبات</option>
                <option value="DELIVERY">مندوب ميداني / مسؤول شحن وتوصيل</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1">رمز الدخول (PIN)</label>
              <input
                type="text"
                placeholder={editingId ? "اتركه فارغاً لعدم التغيير" : "4 أحرف على الأقل"}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-indigo-500 text-left font-mono"
                dir="ltr"
              />
            </div>

            <div className="sm:col-span-4 flex items-center justify-end gap-3 mt-1">
              {editingId && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(null);
                    setUsername("");
                    setName("");
                    setPin("");
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-white bg-slate-800"
                >
                  إلغاء التعديل
                </button>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="px-6 py-2.5 rounded-xl text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-500 shadow-lg shadow-indigo-600/30 transition-all disabled:opacity-50"
              >
                {submitting ? "جاري الحفظ..." : editingId ? "حفظ التعديلات" : "إضافة المستخدم"}
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div className="p-4 bg-amber-500/10 border border-amber-500/20 rounded-2xl text-xs text-amber-400 flex items-center gap-2">
          <Shield className="w-4 h-4" />
          أنت مسجل حالياً بصلاحية ({currentRole})، إدارة وتعيين مستخدمين جدد متاحة فقط للمدير العام (Admin).
        </div>
      )}

      {/* جدول طاقم العمل والصلاحيات */}
      <div className="bg-slate-900/60 border border-slate-800 rounded-2xl overflow-hidden backdrop-blur-md shadow-2xl">
        <div className="p-4 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="font-bold text-slate-100 text-sm flex items-center gap-2">
            <Users className="w-4 h-4 text-indigo-400" />
            فريق العمل والموظفين المسجلين
          </h3>
          <span className="text-xs bg-indigo-500/10 text-indigo-400 px-3 py-1 rounded-md font-mono font-semibold">
            {staffList.length} مستخدم
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse text-sm">
            <thead>
              <tr className="bg-slate-950/80 border-b border-slate-800/90 text-xs text-slate-400">
                <th className="py-3.5 px-6">المعرف</th>
                <th className="py-3.5 px-6">الموظف / الاسم</th>
                <th className="py-3.5 px-6">اسم المستخدم</th>
                <th className="py-3.5 px-6">الصلاحية (Role)</th>
                <th className="py-3.5 px-6">تاريخ الإضافة</th>
                <th className="py-3.5 px-6 text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {loading ? (
                <tr>
                  <td colSpan={6} className="text-center py-8 text-slate-500 text-xs">
                    جاري تحميل المستخدمين...
                  </td>
                </tr>
              ) : (
                staffList.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-4 px-6 font-mono text-xs text-slate-400">#{s.id}</td>
                    <td className="py-4 px-6 font-semibold text-slate-100">
                      {s.name}
                      {s.isActive === false && (
                        <span className="mr-2 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-500/10 text-red-400 border border-red-500/30">
                          معطّل
                        </span>
                      )}
                    </td>
                    <td className="py-4 px-6 font-mono text-xs text-slate-300">@{s.username}</td>
                    <td className="py-4 px-6">
                      {s.role === "ADMIN" ? (
                        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-bold bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                          <Shield className="w-3.5 h-3.5 text-indigo-400" /> مدير عام (Admin)
                        </span>
                      ) : s.role === "SUPPORT" ? (
                        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                          خدمة عملاء ودعم
                        </span>
                      ) : s.role === "EMPLOYEE" ? (
                        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                          موظف طلبات ومبيعات
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-400 border border-blue-500/20">
                          مسؤول شحن وتوصيل
                        </span>
                      )}
                    </td>
                    <td className="py-4 px-6 text-xs text-slate-500">
                      {new Date(s.createdAt).toLocaleDateString("ar-EG")}
                    </td>
                    <td className="py-4 px-6 text-center">
                      <div className="flex items-center justify-center gap-2">
                        <button
                          onClick={() => handleEdit(s)}
                          disabled={currentRole !== "ADMIN"}
                          className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors disabled:opacity-40"
                          title="تعديل المستخدم"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleToggleActive(s)}
                          disabled={currentRole !== "ADMIN" || s.username === "admin" || submitting}
                          className={`p-1.5 rounded-lg border transition-colors disabled:opacity-30 ${
                            s.isActive === false
                              ? "bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border-emerald-500/30"
                              : "bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 border-amber-500/30"
                          }`}
                          title={s.isActive === false ? "تفعيل المستخدم" : "تعطيل المستخدم (بديل آمن عن الحذف)"}
                        >
                          {s.isActive === false ? <UserCheck className="w-3.5 h-3.5" /> : <UserX className="w-3.5 h-3.5" />}
                        </button>
                        <button
                          onClick={() => handleDelete(s.id)}
                          disabled={currentRole !== "ADMIN" || s.username === "admin" || submitting}
                          className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 transition-colors disabled:opacity-30"
                          title="حذف المستخدم"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
