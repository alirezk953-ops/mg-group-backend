import { lazy, Suspense, useEffect, useState } from "react";
import type { Order, Product, Staff } from "./types";
import Sidebar, { type NavTab } from "./Sidebar";
import TopBar from "./TopBar";
import LoginPage from "./LoginPage";
import { Toaster } from "sonner";

const DashboardOverviewLazy = lazy(() => import("./DashboardOverview"));
const OrdersTabLazy = lazy(() => import("./OrdersTab"));
const ProductsTabLazy = lazy(() => import("./ProductsTab"));
const WhatsAppTabLazy = lazy(() => import("./WhatsAppTab"));
const ExpensesTabLazy = lazy(() => import("./ExpensesTab"));
const CustomersTabLazy = lazy(() => import("./CustomersTab"));
const MGCRMLazy = lazy(() => import("./MGCRM"));
const WarrantyTabLazy = lazy(() => import("./WarrantyTab"));
const RepRoutePlannerLazy = lazy(() =>
  import("./b2b/admin/RepRoutePlanner").then((m) => ({ default: m.RepRoutePlanner }))
);
const RepFieldOpsPageLazy = lazy(() =>
  import("./b2b/admin/RepFieldOpsPage").then((m) => ({ default: m.RepFieldOpsPage }))
);
const CustodyManagerPageLazy = lazy(() =>
  import("./b2b/admin/CustodyManagerPage").then((m) => ({ default: m.CustodyManagerPage }))
);
const MerchantsZonesPageLazy = lazy(() =>
  import("./b2b/admin/MerchantsZonesPage").then((m) => ({ default: m.MerchantsZonesPage }))
);
const StaffAndRepsHubPageLazy = lazy(() =>
  import("./b2b/admin/StaffAndRepsHubPage").then((m) => ({ default: m.StaffAndRepsHubPage }))
);
const RepsUnifiedHubPageLazy = lazy(() =>
  import("./b2b/admin/RepsUnifiedHubPage").then((m) => ({ default: m.RepsUnifiedHubPage }))
);
const B2BRepAppLazy = lazy(() => import("./b2b/rep/B2BRepApp").then((m) => ({ default: m.B2BRepApp })));
const DeliveryPortalLazy = lazy(() => import("./DeliveryPortal"));

const API_BASE_URL = "/api";

export default function App() {
  // SECURITY: never hydrate the authenticated identity/role from localStorage.
  // It is user-editable. The token is validated against /api/auth/me, which
  // re-checks the staff account and role in the database.
  const [currentUser, setCurrentUser] = useState<Staff | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [ordersSubTab, setOrdersSubTab] = useState<"orders" | "quotations" | "invoices">(() => {
    try {
      return new URLSearchParams(window.location.search).get("tab") === "invoices" ? "invoices" : "orders";
    } catch {
      return "orders";
    }
  });
  const [settingsSection, setSettingsSection] = useState<"dynamic_fields" | "rep_app_preview">("dynamic_fields");

  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    try {
      const legacy: Record<string, NavTab> = {
        b2b_merchants: "merchants",
        b2b_fields: "settings",
        custody_manager: "custody",
        staff: "staff",
        invoices: "orders",
        settings: "settings",
      };
      const p = new URLSearchParams(window.location.search).get("tab") as NavTab;
      if (p) return legacy[p] || p;
      if (window.location.hash.toLowerCase().includes("rep")) return "b2b_rep_app";
    } catch {}
    return "dashboard";
  });
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState<boolean>(false);
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    return (localStorage.getItem("erp_theme") as "dark" | "light") || "dark";
  });

  const isDark = theme === "dark";

  const handleToggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    localStorage.setItem("erp_theme", next);
  };

  const handleLogout = () => {
    localStorage.removeItem("erp_token");
    localStorage.removeItem("erp_user");
    setCurrentUser(null);
  };

  const handleLoginSuccess = (user: Staff) => {
    setCurrentUser(user);
  };

  // Validate the stored JWT on every page load instead of trusting the cached
  // user object. Expired/deleted/demoted accounts are rejected by the server.
  useEffect(() => {
    let cancelled = false;

    const verifySession = async () => {
      const token = localStorage.getItem("erp_token");
      if (!token) {
        if (!cancelled) setAuthChecking(false);
        return;
      }

      try {
        const res = await fetch("/api/auth/me");
        if (!res.ok) throw new Error("unauthorized");
        const data = await res.json();
        if (!cancelled && data?.user) {
          setCurrentUser(data.user);
          localStorage.setItem("erp_user", JSON.stringify(data.user));
        }
      } catch {
        localStorage.removeItem("erp_token");
        localStorage.removeItem("erp_user");
        if (!cancelled) setCurrentUser(null);
      } finally {
        if (!cancelled) setAuthChecking(false);
      }
    };

    verifySession();

    const onAuthExpired = () => {
      setCurrentUser(null);
      setAuthChecking(false);
    };
    window.addEventListener("auth:expired", onAuthExpired);

    return () => {
      cancelled = true;
      window.removeEventListener("auth:expired", onAuthExpired);
    };
  }, []);

  // جلب الطلبات
  const fetchOrders = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/orders`);
      if (response.ok) {
        const data = await response.json();
        setOrders(data);
      }
    } catch (error) {
      console.error("خطأ في الاتصال بالـ Backend لجلب الطلبات:", error);
    }
  };

  // جلب المنتجات
  const fetchProducts = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/products`);
      if (response.ok) {
        const data = await response.json();
        setProducts(data);
      }
    } catch (error) {
      console.error("خطأ في الاتصال بالـ Backend لجلب المنتجات:", error);
    }
  };

  const refreshAll = async () => {
    setLoading(true);
    await Promise.all([fetchOrders(), fetchProducts()]);
    setLoading(false);
  };

  useEffect(() => {
    if (!currentUser) {
      setLoading(false);
      return;
    }

    refreshAll();
    const interval = setInterval(() => {
      fetchOrders();
      fetchProducts();
    }, 12000);
    return () => clearInterval(interval);
  }, [currentUser]);

  // تغيير حالة الأوردر
  const toggleOrderStatus = async (order: Order) => {
    const newStatus = order.status === "Pending" ? "Completed" : "Pending";
    setUpdatingId(order.id);
    try {
      const response = await fetch(`${API_BASE_URL}/orders/${order.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
      });

      if (response.ok) {
        setOrders((prev) =>
          prev.map((o) => (o.id === order.id ? { ...o, status: newStatus } : o))
        );
      } else {
        const data = await response.json().catch(() => ({}));
        alert(data.error || "تعذّر تحديث حالة الطلب");
      }
    } catch (error) {
      console.error("خطأ أثناء تحديث حالة الطلب:", error);
    } finally {
      setUpdatingId(null);
    }
  };

  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center" dir="rtl">
        <div className="flex flex-col items-center gap-3 text-slate-400">
          <span className="w-8 h-8 border-2 border-indigo-500/30 border-t-indigo-400 rounded-full animate-spin"></span>
          <span className="text-xs font-semibold">جارٍ التحقق من الجلسة...</span>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return <LoginPage onLoginSuccess={handleLoginSuccess} />;
  }

  // السائقون (DRIVER) يستخدمون بوابة التوصيل؛ المندوبون الميدانيون (REP) صفحة المندوب.
  if (currentUser.role === "DELIVERY") {
    if (currentUser.staffType === "DRIVER") {
      return (
        <div className="min-h-screen bg-slate-900 flex justify-center" dir="rtl">
          <div className="w-full max-w-md min-h-screen bg-slate-50 shadow-2xl">
          <Suspense fallback={<div className="p-6 text-center text-slate-400">Loading...</div>}>
              <DeliveryPortalLazy currentUser={currentUser} orders={orders} onRefresh={fetchOrders} onLogout={handleLogout} />
            </Suspense>
          </div>
          <Toaster position="bottom-center" richColors />
        </div>
      );
    }
    return (
      <div className="min-h-screen bg-slate-900 flex justify-center" dir="rtl">
        <div className="w-full max-w-md min-h-screen bg-slate-50 shadow-2xl">
          <Suspense fallback={<div className="p-6 text-center text-slate-400">Loading...</div>}>
            <B2BRepAppLazy currentUser={currentUser} onLogout={handleLogout} />
          </Suspense>
        </div>
        <Toaster position="bottom-center" richColors />
      </div>
    );
  }

  if (activeTab === "b2b_rep_app") {
    return (
      <div className="min-h-screen bg-slate-900 flex justify-center" dir="rtl">
        <div className="w-full max-w-md min-h-screen bg-slate-50 shadow-2xl">
          <Suspense fallback={<div className="p-6 text-center text-slate-400">Loading...</div>}>
            <B2BRepAppLazy
              currentUser={currentUser}
              onBackToAdmin={() => setActiveTab("settings")}
              backLabel="لوحة الإدارة"
            />
          </Suspense>
        </div>
        <Toaster position="bottom-center" richColors />
      </div>
    );
  }

  const lowStockCount = products.filter((p) => p.stock <= (p.minStockThreshold || 3)).length;

  const handleSelectTab = (tab: NavTab) => {
    if (tab === "settings") setSettingsSection("dynamic_fields");
    if (tab === "orders") setOrdersSubTab("orders");
    setActiveTab(tab);
  };

  return (
    <div
      className={`min-h-screen flex flex-row transition-colors duration-200 ${
        isDark ? "bg-slate-950 text-slate-100" : "bg-slate-200/90 text-slate-900"
      }`}
      dir="rtl"
    >
      {/* 1. Sidebar الجانبي الفخم */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={handleSelectTab}
        currentUser={currentUser}
        onLogout={handleLogout}
        isCollapsed={isSidebarCollapsed}
        setIsCollapsed={setIsSidebarCollapsed}
        mobileOpen={mobileMenuOpen}
        onMobileClose={() => setMobileMenuOpen(false)}
        theme={theme}
        orderCount={orders.length}
        lowStockCount={lowStockCount}
      />

      {/* 2. منطقة المحتوى الرئيسية */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* TopBar العلوي النظيف */}
        <TopBar
          theme={theme}
          onToggleTheme={handleToggleTheme}
          currentUser={currentUser}
          onRefresh={refreshAll}
          loading={loading}
          onMenuClick={() => setMobileMenuOpen(true)}
          onOpenRepPreview={() => {
            setSettingsSection("rep_app_preview");
            setActiveTab("settings");
          }}
        />

        {/* جسم الصفحة الرئيسي بحسب التبويب النشط */}
        <main className="flex-1 p-4 md:p-8 overflow-y-auto max-w-7xl w-full mx-auto">
          <Suspense
            fallback={
              <div className="py-16 text-center text-xs font-bold text-slate-400">
                جارٍ تحميل القسم...
              </div>
            }
          >
            {activeTab === "dashboard" && (
              <DashboardOverviewLazy
                orders={orders}
                products={products}
                currentUser={currentUser}
                onNavigate={(tab) => setActiveTab(tab)}
                theme={theme}
              />
            )}

            {activeTab === "orders" && (
              <OrdersTabLazy
                orders={orders}
                products={products}
                currentUser={currentUser}
                loading={loading}
                onRefresh={refreshAll}
                onToggleStatus={toggleOrderStatus}
                updatingId={updatingId}
                theme={theme}
                initialSubTab={ordersSubTab}
              />
            )}

            {activeTab === "products" && (
              <ProductsTabLazy products={products} onRefresh={fetchProducts} />
            )}

            {activeTab === "expenses" && <ExpensesTabLazy />}

            {activeTab === "routes" && <RepRoutePlannerLazy />}

            {activeTab === "field_ops" && (
              <div className={isDark ? "rounded-3xl bg-slate-100/95 text-slate-900 p-4 sm:p-6 border border-slate-800 shadow-xl" : ""}>
                <RepFieldOpsPageLazy />
              </div>
            )}

            {activeTab === "custody" && (
              <div className={isDark ? "rounded-3xl bg-slate-100/95 text-slate-900 p-4 sm:p-6 border border-slate-800 shadow-xl" : ""}>
                <CustodyManagerPageLazy />
              </div>
            )}

            {activeTab === "merchants" && (
              <div className={isDark ? "rounded-3xl bg-slate-100/95 text-slate-900 p-4 sm:p-6 border border-slate-800 shadow-xl" : ""}>
                <MerchantsZonesPageLazy />
              </div>
            )}

            {activeTab === "staff" && (
              <StaffAndRepsHubPageLazy currentRole={currentUser.role} theme={theme} />
            )}

            {activeTab === "warranty" && <WarrantyTabLazy theme={theme} />}

            {activeTab === "customers" && <CustomersTabLazy />}

            {activeTab === "crm" && <MGCRMLazy />}

            {activeTab === "whatsapp" && <WhatsAppTabLazy />}

            {activeTab === "settings" && (
              <RepsUnifiedHubPageLazy
                currentRole={currentUser.role}
                initialSection={settingsSection}
              />
            )}
          </Suspense>
        </main>
      </div>

      <Toaster richColors position="top-center" dir="rtl" />
    </div>
  );
}


