import React from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Home, Map, Package, Plus, Briefcase } from "lucide-react";

export type RepBottomTab = "home" | "route" | "custody" | "orders" | "add_shop";

interface FloatingBottomNavProps {
  activeTab: RepBottomTab;
  onTabChange: (tab: RepBottomTab) => void;
  ordersBadgeCount?: number;
}

export const FloatingBottomNav: React.FC<FloatingBottomNavProps> = ({
  activeTab,
  onTabChange,
  ordersBadgeCount = 0,
}) => {
  const tabs = [
    { id: "home" as RepBottomTab, label: "يومي", Icon: Home },
    { id: "route" as RepBottomTab, label: "خط السير", Icon: Map },
    { id: "custody" as RepBottomTab, label: "العهدة", Icon: Briefcase },
    { id: "orders" as RepBottomTab, label: "الأوردرات", Icon: Package },
  ];

  return (
    <div className="fixed bottom-4 inset-x-0 z-40 px-4 max-w-md mx-auto pointer-events-none" dir="rtl">
      <nav className="pointer-events-auto bg-white/95 backdrop-blur-xl border border-slate-200/80 rounded-2xl shadow-2xl shadow-slate-900/15 px-2 py-2 flex items-center justify-around gap-2">

        {tabs.map(({ id, label, Icon }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onTabChange(id)}
              className="relative flex-1 flex flex-col items-center justify-center py-2 px-3 rounded-xl transition-colors min-h-[52px]"
            >
              {isActive && (
                <motion.div
                  layoutId="tab-active-pill"
                  className="absolute inset-0 bg-blue-600 rounded-xl"
                  transition={{ type: "spring", bounce: 0.25, duration: 0.4 }}
                />
              )}
              <div className="relative z-10 flex flex-col items-center gap-0.5">
                <motion.div
                  animate={{ scale: isActive ? 1.1 : 1 }}
                  transition={{ type: "spring", stiffness: 400, damping: 20 }}
                >
                  {id === "orders" ? (
                    <div className="relative">
                      <Icon
                        className={`w-5 h-5 stroke-[1.75] ${isActive ? "text-white" : "text-slate-500"}`}
                      />
                      <AnimatePresence>
                        {ordersBadgeCount > 0 && (
                          <motion.span
                            key={ordersBadgeCount}
                            initial={{ scale: 0, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            exit={{ scale: 0, opacity: 0 }}
                            transition={{ type: "spring", stiffness: 500, damping: 15 }}
                            className="absolute -top-2 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-black flex items-center justify-center b2b-tabular-nums shadow-sm"
                          >
                            {ordersBadgeCount}
                          </motion.span>
                        )}
                      </AnimatePresence>
                    </div>
                  ) : (
                    <Icon
                      className={`w-5 h-5 stroke-[1.75] ${isActive ? "text-white" : "text-slate-500"}`}
                    />
                  )}
                </motion.div>
                <span
                  className={`text-[11px] font-bold leading-tight ${
                    isActive ? "text-white" : "text-slate-500"
                  }`}
                >
                  {label}
                </span>
              </div>
            </button>
          );
        })}

        {/* FAB-style Add Shop Center Button */}
        <div className="flex flex-col items-center justify-center -mt-5 relative">
          <motion.button
            type="button"
            onClick={() => onTabChange("add_shop")}
            whileTap={{ scale: 0.88 }}
            className="relative w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-500 via-blue-600 to-indigo-600 shadow-lg shadow-blue-500/40 flex items-center justify-center border-4 border-white"
          >
            {activeTab === "add_shop" && (
              <span className="absolute inset-0 rounded-2xl ring-2 ring-blue-300" />
            )}
            <Plus className="w-7 h-7 text-white stroke-[2.5] relative z-10" />
          </motion.button>
          <span
            className={`text-[11px] font-bold mt-1 ${
              activeTab === "add_shop" ? "text-blue-600" : "text-slate-500"
            }`}
          >
            إضافة محل
          </span>
        </div>
      </nav>
    </div>
  );
};
