import { useEffect, useState } from "react";
import type { Order, Product, Staff } from "./types";
import Sidebar, { type NavTab } from "./Sidebar";
import TopBar from "./TopBar";
import DashboardOverview from "./DashboardOverview";
import OrdersTab from "./OrdersTab";
import ProductsTab from "./ProductsTab";
import WhatsAppTab from "./WhatsAppTab";
import InvoicesTab from "./InvoicesTab";
import LoginPage from "./LoginPage";
import ExpensesTab from "./ExpensesTab";
import CustomersTab from "./CustomersTab";
import WarrantyTab from "./WarrantyTab";
import { RepsUnifiedHubPage } from "./b2b/admin/RepsUnifiedHubPage";

import { lazy, Suspense } from "react";


const B2BRepAppLazy = lazy(() => import("./b2b/rep/B2BRepApp").then((m) => ({ default: m.B2BRepApp })));
const DeliveryPortalLazy = lazy(() => import("./DeliveryPortal"));
import { Toaster } from "sonner";

const API_BASE_URL = "/api";

export default function App() {
  // SECURITY: never hydrate the authenticated identity/role from localStorage.
  // It is user-editable. The token is validated against /api/auth/me, which
  // re-checks the staff account and role in the database.
  const [currentUser, setCurrentUser] = useState<Staff | null>(null);
  const [authChecking, setAuthChecking] = useState<boolean>(true);

  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    try {
      const legacy: Record<string, NavTab> = {
        b2b_merchants: "settings",
        b2b_fields: "settings",
        custody_manager: "settings",
        staff: "settings",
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
        setActiveTab={setActiveTab}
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
        />

        {/* جسم الصفحة الرئيسي بحسب التبويب النشط */}
        <main className="flex-1 p-4 md:p-8 overflow-y-auto max-w-7xl w-full mx-auto">
          {activeTab === "dashboard" && (
            <DashboardOverview
              orders={orders}
              products={products}
              currentUser={currentUser}
              onNavigate={(tab) => setActiveTab(tab)}
              theme={theme}
            />
          )}

          {activeTab === "settings" && <RepsUnifiedHubPage currentRole={currentUser.role} />}

          {activeTab === "orders" && (
            <OrdersTab
              orders={orders}
              products={products}
              currentUser={currentUser}
              loading={loading}
              onRefresh={refreshAll}
              onToggleStatus={toggleOrderStatus}
              updatingId={updatingId}
              theme={theme}
            />
          )}

          {activeTab === "products" && (
            <ProductsTab products={products} onRefresh={fetchProducts} />
          )}

          {activeTab === "expenses" && <ExpensesTab />}

          {activeTab === "warranty" && <WarrantyTab theme={theme} />}

          {activeTab === "customers" && <CustomersTab />}

          {activeTab === "whatsapp" && <WhatsAppTab />}

          {activeTab === "invoices" && (
            <InvoicesTab orders={orders} onRefresh={refreshAll} />
          )}

        </main>
      </div>

      <Toaster richColors position="top-center" dir="rtl" />
    </div>
  );
}


