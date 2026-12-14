import {
  LayoutDashboard,
  Package,
  ShoppingCart,
  Wallet,
  ShieldCheck,
  Users,
  MessageSquare,
  Settings,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Globe,
  ExternalLink,
  Route,
  MapPinned,
  Briefcase,
  Store,
  UserCog,
} from "lucide-react";
import type { Staff } from "./types";

export type NavTab =
  | "dashboard"
  | "b2b_rep_app"
  | "orders"
  | "crm"
  | "products"
  | "expenses"
  | "routes"
  | "field_ops"
  | "custody"
  | "merchants"
  | "staff"
  | "customers"
  | "warranty"
  | "whatsapp"
  | "settings";

interface SidebarProps {
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  currentUser: Staff;
  onLogout: () => void;
  isCollapsed: boolean;
  setIsCollapsed: (collapsed: boolean) => void;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
  theme: "dark" | "light";
  orderCount?: number;
  lowStockCount?: number;
}

export default function Sidebar({
  activeTab,
  setActiveTab,
  currentUser,
  onLogout,
  isCollapsed,
  setIsCollapsed,
  mobileOpen = false,
  onMobileClose,
  theme,
  orderCount = 0,
  lowStockCount = 0,
}: SidebarProps) {
  const isDark = theme === "dark";

  const navGroups: Array<{
    title: string;
    items: Array<{
      id: NavTab;
      label: string;
      subtitle: string;
      icon: typeof LayoutDashboard;
      color: string;
      activeBg: string;
      badge?: string | number;
      badgeColor?: string;
    }>;
  }> = [
    {
      title: "المبيعات والمخزن",
      items: [
        {
          id: "dashboard",
          label: "الرئيسية والإحصائيات",
          subtitle: "نظرة عامة ومؤشرات حية",
          icon: LayoutDashboard,
          color: "text-indigo-500",
          activeBg: isDark ? "bg-indigo-600/20 text-indigo-300 border-indigo-500/40" : "bg-white text-indigo-900 border-slate-300 shadow-sm",
        },
        {
          id: "orders",
          label: "الطلبات والفواتير",
          subtitle: "الأوردرات، المقايسات، وطباعة PDF",
          icon: ShoppingCart,
          color: "text-sky-500",
          badge: orderCount > 0 ? orderCount : undefined,
          activeBg: isDark ? "bg-sky-600/20 text-sky-300 border-sky-500/40" : "bg-white text-sky-900 border-slate-300 shadow-sm",
        },
        {
          id: "crm",
          label: "CRM ومتابعة التجار",
          subtitle: "فرص البيع، المكالمات، والمواعيد",
          icon: Users,
          color: "text-cyan-500",
          activeBg: isDark ? "bg-cyan-600/20 text-cyan-300 border-cyan-500/40" : "bg-white text-cyan-900 border-slate-300 shadow-sm",
        },
        {
          id: "products",
          label: "المخزن والأسعار",
          subtitle: "معرض جسر السويس والمخزن",
          icon: Package,
          color: "text-amber-500",
          badge: lowStockCount > 0 ? "تنبيه" : undefined,
          badgeColor: isDark ? "bg-amber-500/20 text-amber-400 border border-amber-500/30" : "bg-amber-100 text-amber-800 border border-amber-300",
          activeBg: isDark ? "bg-amber-600/20 text-amber-300 border-amber-500/40" : "bg-white text-amber-900 border-slate-300 shadow-sm",
        },
        {
          id: "expenses",
          label: "الخزنة والمصروفات",
          subtitle: "التدفق النقدي وصافي الأرباح",
          icon: Wallet,
          color: "text-emerald-500",
          activeBg: isDark ? "bg-emerald-600/20 text-emerald-300 border-emerald-500/40" : "bg-white text-emerald-900 border-slate-300 shadow-sm",
        },
      ],
    },
    {
      title: "إدارة الميدان والمناديب",
      items: [
        {
          id: "routes",
          label: "خطوط السير اليومية",
          subtitle: "تخطيط وترتيب زيارات المناديب",
          icon: Route,
          color: "text-indigo-500",
          activeBg: isDark ? "bg-indigo-600/20 text-indigo-300 border-indigo-500/40" : "bg-white text-indigo-900 border-slate-300 shadow-sm",
        },
        {
          id: "field_ops",
          label: "التوزيع والتتبع المباشر",
          subtitle: "توزيع المعارض، الخريطة، والأوردرات",
          icon: MapPinned,
          color: "text-emerald-500",
          activeBg: isDark ? "bg-emerald-600/20 text-emerald-300 border-emerald-500/40" : "bg-white text-emerald-900 border-slate-300 shadow-sm",
        },
        {
          id: "custody",
          label: "العهدة وتوريد الكاش",
          subtitle: "حمولات السيارات والتسوية اليومية",
          icon: Briefcase,
          color: "text-amber-500",
          activeBg: isDark ? "bg-amber-600/20 text-amber-300 border-amber-500/40" : "bg-white text-amber-900 border-slate-300 shadow-sm",
        },
        {
          id: "merchants",
          label: "التجار والمناطق",
          subtitle: "قاعدة المعارض ولقطات الواتساب",
          icon: Store,
          color: "text-blue-500",
          activeBg: isDark ? "bg-blue-600/20 text-blue-300 border-blue-500/40" : "bg-white text-blue-900 border-slate-300 shadow-sm",
        },
      ],
    },
    {
      title: "الفريق والنظام",
      items: [
        {
          id: "staff",
          label: "الفريق والمناديب",
          subtitle: "الموظفون، الصلاحيات، ونطاق الـ GPS",
          icon: UserCog,
          color: "text-rose-500",
          activeBg: isDark ? "bg-rose-600/20 text-rose-300 border-rose-500/40" : "bg-white text-rose-900 border-slate-300 shadow-sm",
        },
        {
          id: "customers",
          label: "سجل العملاء",
          subtitle: "متابعة عملاء الجملة والقطاعي",
          icon: Users,
          color: "text-blue-500",
          activeBg: isDark ? "bg-blue-600/20 text-blue-300 border-blue-500/40" : "bg-white text-blue-900 border-slate-300 shadow-sm",
        },
        {
          id: "warranty",
          label: "الضمان والصيانة",
          subtitle: "خدمة ما بعد البيع والاستبدال",
          icon: ShieldCheck,
          color: "text-purple-500",
          activeBg: isDark ? "bg-purple-600/20 text-purple-300 border-purple-500/40" : "bg-white text-purple-900 border-slate-300 shadow-sm",
        },
        {
          id: "whatsapp",
          label: "ربط الواتساب الذكي",
          subtitle: "اقتران الرقم والرد الآلي",
          icon: MessageSquare,
          color: "text-emerald-500",
          activeBg: isDark ? "bg-emerald-600/20 text-emerald-300 border-emerald-500/40" : "bg-white text-emerald-900 border-slate-300 shadow-sm",
        },
        {
          id: "settings",
          label: "الحقول ومعاينة المندوب",
          subtitle: "حقول المعارض وشاشة الموبايل",
          icon: Settings,
          color: "text-indigo-500",
          activeBg: isDark ? "bg-indigo-600/20 text-indigo-300 border-indigo-500/40" : "bg-white text-indigo-900 border-slate-300 shadow-sm",
        },
      ],
    },
  ];

  return (
    <>
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 md:hidden"
          onClick={onMobileClose}
        />
      )}
      <aside
      className={`flex flex-col justify-between transition-all duration-300 select-none ${
        mobileOpen ? "fixed inset-y-0 right-0 z-50 w-64 shadow-2xl" : "hidden"
      } md:relative md:flex md:z-30 md:shadow-none ${
        isCollapsed ? "md:w-20" : "md:w-64"
      } ${
        isDark
          ? "bg-slate-950/95 border-l border-slate-800/80 text-slate-100 backdrop-blur-xl"
          : "bg-slate-200/90 border-l border-slate-300 text-slate-800 shadow-lg"
      }`}
    >
      {/* Brand Header */}
      <div>
        <div className={`p-4 border-b ${isDark ? "border-slate-800/80" : "border-slate-300"} flex items-center justify-between`}>
          {!isCollapsed && (
            <div className="flex items-center gap-3 overflow-hidden">
              <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-indigo-600 via-sky-500 to-amber-400 p-[1.5px] shadow-md flex-shrink-0">
                <div className={`w-full h-full rounded-2xl flex items-center justify-center font-black text-sm tracking-tight ${
                  isDark ? "bg-slate-950 text-white" : "bg-slate-100 text-indigo-950"
                }`}>
                  MG
                </div>
              </div>
              <div className="truncate">
                <div className="flex items-center gap-1.5">
                  <h1 className={`font-extrabold text-base tracking-tight ${
                    isDark ? "bg-gradient-to-l from-indigo-200 via-sky-300 to-white bg-clip-text text-transparent" : "text-slate-900"
                  }`}>
                    MG GROUP
                  </h1>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded font-bold ${
                    isDark ? "bg-amber-500/20 text-amber-300 border border-amber-500/30" : "bg-amber-100 text-amber-800 border border-amber-300"
                  }`}>
                    PRO
                  </span>
                </div>
                <p className={`text-[10px] truncate mt-0.5 ${isDark ? "text-slate-400" : "text-slate-600 font-semibold"}`}>
                  معرض مصر الجديدة 13 جسر السويس
                </p>
              </div>
            </div>
          )}

          {isCollapsed && (
            <div className="w-10 h-10 mx-auto rounded-2xl bg-gradient-to-tr from-indigo-600 via-sky-500 to-amber-400 p-[1.5px] shadow-md flex items-center justify-center">
              <div className={`w-full h-full rounded-2xl flex items-center justify-center font-black text-sm ${
                isDark ? "bg-slate-950 text-white" : "bg-slate-100 text-indigo-950"
              }`}>
                MG
              </div>
            </div>
          )}

          {/* Toggle Button */}
          <button
            onClick={() => setIsCollapsed(!isCollapsed)}
            className={`p-1.5 rounded-xl border transition-all ${
              isDark
                ? "bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white border-slate-800"
                : "bg-slate-100 hover:bg-slate-300 text-slate-700 border-slate-300 shadow-sm"
            }`}
            title={isCollapsed ? "توسيع القائمة" : "تصغير القائمة"}
          >
            {isCollapsed ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </button>
        </div>

        {/* Navigation Links */}
        <div className="p-3 space-y-4 overflow-y-auto max-h-[calc(100vh-170px)]">
          {navGroups.map((group) => (
            <div key={group.title} className="space-y-1">
              {!isCollapsed && (
                <div
                  className={`px-3 pb-1 text-[10px] font-black tracking-wide ${
                    isDark ? "text-slate-500" : "text-slate-500"
                  }`}
                >
                  {group.title}
                </div>
              )}
              {group.items.map((item) => {
                const isActive = activeTab === item.id;
                const Icon = item.icon;

                return (
                  <button
                    key={item.id}
                    onClick={() => { setActiveTab(item.id); onMobileClose?.(); }}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-2xl text-xs font-bold transition-all relative group ${
                      isActive
                        ? `${item.activeBg} shadow-sm border`
                        : isDark
                        ? "text-slate-400 hover:text-slate-100 hover:bg-slate-900/60"
                        : "text-slate-700 hover:text-slate-950 hover:bg-slate-300/60"
                    } ${isCollapsed ? "justify-center px-2" : ""}`}
                    title={isCollapsed ? item.label : undefined}
                  >
                    {isActive && (
                      <span className="absolute right-0 top-2 bottom-2 w-1 rounded-l-full bg-gradient-to-b from-indigo-500 to-sky-400"></span>
                    )}

                    <div className={`p-1.5 rounded-xl transition-colors ${
                      isActive
                        ? isDark ? "bg-slate-900/80" : "bg-slate-100 shadow-sm"
                        : isDark ? "bg-slate-900/40 group-hover:bg-slate-900" : "bg-slate-300/50 group-hover:bg-slate-300"
                    }`}>
                      <Icon className={`w-4 h-4 ${isActive ? item.color : isDark ? "text-slate-400" : "text-slate-600"}`} />
                    </div>

                    {!isCollapsed && (
                      <div className="flex-1 text-right truncate">
                        <div className="truncate leading-tight font-bold">{item.label}</div>
                        <div className={`text-[10px] truncate font-medium mt-0.5 ${
                          isActive ? (isDark ? "text-slate-300" : "text-slate-700 font-bold") : isDark ? "text-slate-500" : "text-slate-600"
                        }`}>
                          {item.subtitle}
                        </div>
                      </div>
                    )}

                    {!isCollapsed && item.badge && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          item.badgeColor || (isDark ? "bg-sky-500/20 text-sky-400 border border-sky-500/30" : "bg-sky-100 text-sky-800 border border-sky-300")
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {/* Official Website & Online Store Link */}
      <div className="px-3 pb-2 pt-1">
        <a
          href="https://elmostafagroup.com/"
          target="_blank"
          rel="noopener noreferrer"
          title="شركة المصطفى | MG Group — تجهيزات منزلية وتجارية بمعايير الشركات الكبرى"
          className={`flex items-center gap-2.5 p-2 rounded-2xl border transition-all group ${
            isDark
              ? "bg-gradient-to-r from-blue-950/40 to-slate-900/60 border-blue-800/40 hover:border-blue-500/60 text-slate-200 hover:text-white"
              : "bg-gradient-to-r from-blue-50 to-indigo-50/70 border-blue-200/80 hover:border-blue-400 text-slate-800 hover:text-blue-900 shadow-xs hover:shadow-sm"
          }`}
        >
          <div className={`p-2 rounded-xl flex-shrink-0 transition-transform group-hover:scale-105 ${
            isDark ? "bg-blue-600/20 text-blue-400" : "bg-blue-600 text-white shadow-xs"
          }`}>
            <Globe className="w-4 h-4" />
          </div>

          {!isCollapsed && (
            <div className="flex-1 min-w-0 text-right">
              <div className="text-xs font-black truncate flex items-center justify-between">
                <span>متجر MG Group</span>
                <ExternalLink className="w-3 h-3 text-slate-400 group-hover:text-blue-500 transition-colors" />
              </div>
              <div className={`text-[10px] font-medium truncate mt-0.5 ${
                isDark ? "text-slate-400" : "text-slate-500"
              }`}>
                المتجر الإلكتروني المعتمد
              </div>
            </div>
          )}
        </a>
      </div>

      {/* User Card & Logout */}
      <div className={`p-3 border-t ${isDark ? "border-slate-800/80 bg-slate-950/80" : "border-slate-300 bg-slate-200/90"}`}>
        {!isCollapsed ? (
          <div className={`flex items-center justify-between gap-2 p-2 rounded-2xl border ${
            isDark ? "bg-slate-900/40 border-slate-800/60" : "bg-slate-100 border-slate-300 shadow-sm"
          }`}>
            <div className="flex items-center gap-2.5 overflow-hidden">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-600 to-sky-500 flex items-center justify-center text-white font-bold text-xs flex-shrink-0 shadow-md">
                {currentUser.name.charAt(0)}
              </div>
              <div className="truncate">
                <div className={`text-xs font-extrabold truncate flex items-center gap-1.5 ${
                  isDark ? "text-white" : "text-slate-900"
                }`}>
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                  {currentUser.name}
                </div>
                <div className={`text-[10px] font-mono font-bold ${
                  isDark ? "text-indigo-400" : "text-indigo-700"
                }`}>
                  {currentUser.role === "ADMIN" ? "مدير النظام (Admin)" : currentUser.role}
                </div>
              </div>
            </div>

            <button
              onClick={onLogout}
              className={`p-1.5 rounded-xl transition-colors ${
                isDark ? "text-slate-400 hover:text-rose-400 hover:bg-rose-500/10" : "text-slate-600 hover:text-rose-600 hover:bg-rose-100"
              }`}
              title="تسجيل الخروج"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <button
            onClick={onLogout}
            className={`w-full flex items-center justify-center p-2.5 rounded-xl transition-colors ${
              isDark ? "text-slate-400 hover:text-rose-400 hover:bg-rose-500/10" : "text-slate-600 hover:text-rose-600 hover:bg-rose-100"
            }`}
            title="تسجيل الخروج"
          >
            <LogOut className="w-4 h-4" />
          </button>
        )}
      </div>
    </aside>
    </>
  );
}


