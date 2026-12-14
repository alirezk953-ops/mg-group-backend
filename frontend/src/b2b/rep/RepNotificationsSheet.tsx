import React from "react";
import { AlertTriangle, Bell, CheckCircle2, Info, ShieldAlert, X } from "lucide-react";
import type { RepNotification, RepNotificationTone } from "./repNotifications";

interface Props {
  open: boolean;
  onClose: () => void;
  notifications: RepNotification[];
  readIds: Set<string>;
  onMarkAllRead: () => void;
}

const toneStyles: Record<RepNotificationTone, { box: string; icon: React.ReactNode }> = {
  info: { box: "bg-blue-50 border-blue-200 text-blue-900", icon: <Info className="w-4 h-4 text-blue-600" /> },
  success: {
    box: "bg-emerald-50 border-emerald-200 text-emerald-900",
    icon: <CheckCircle2 className="w-4 h-4 text-emerald-600" />,
  },
  warn: {
    box: "bg-amber-50 border-amber-200 text-amber-900",
    icon: <AlertTriangle className="w-4 h-4 text-amber-600" />,
  },
  danger: {
    box: "bg-rose-50 border-rose-200 text-rose-900",
    icon: <ShieldAlert className="w-4 h-4 text-rose-600" />,
  },
};

export const RepNotificationsSheet: React.FC<Props> = ({
  open,
  onClose,
  notifications,
  readIds,
  onMarkAllRead,
}) => {
  if (!open) return null;
  const unread = notifications.filter((n) => !readIds.has(n.id)).length;

  return (
    <div className="fixed inset-0 z-[70] bg-slate-900/50 flex items-end justify-center p-3" dir="rtl">
      <div className="w-full max-w-md bg-white rounded-3xl p-4 max-h-[85vh] overflow-y-auto shadow-2xl">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-black text-slate-900">التنبيهات</h3>
              <p className="text-[11px] text-slate-500">{unread ? `${unread} غير مقروء` : "كل التنبيهات مقروءة"}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onMarkAllRead} className="text-[11px] font-bold text-blue-600">
              تعليم الكل كمقروء
            </button>
            <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {notifications.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">لا توجد تنبيهات حالياً</div>
          ) : (
            notifications.map((n) => {
              const style = toneStyles[n.tone];
              const isRead = readIds.has(n.id);
              return (
                <div
                  key={n.id}
                  className={`rounded-2xl border p-3 ${style.box} ${isRead ? "opacity-60" : ""}`}
                >
                  <div className="flex items-start gap-2">
                    <span className="mt-0.5 shrink-0">{style.icon}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-black">{n.title}</p>
                        {!isRead && <span className="w-2 h-2 rounded-full bg-current opacity-70 shrink-0" />}
                      </div>
                      <p className="text-[11px] leading-relaxed mt-1 opacity-90">{n.body}</p>
                      <p className="text-[10px] opacity-60 mt-1">{new Date(n.at).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" })}</p>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
