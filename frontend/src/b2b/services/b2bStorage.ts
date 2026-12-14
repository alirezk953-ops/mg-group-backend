import type { Merchant, Zone, B2BKpiStats } from "../types";
import { safeDateKey } from "../rep/repUtils";

const STORAGE_KEYS = {
  MERCHANTS: "mg_b2b_merchants_v1",
  ZONES: "mg_b2b_zones_v1",
};

export const b2bStorage = {
  getMerchants(): Merchant[] {
    const raw = localStorage.getItem(STORAGE_KEYS.MERCHANTS);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  saveMerchants(merchants: Merchant[]) {
    localStorage.setItem(STORAGE_KEYS.MERCHANTS, JSON.stringify(merchants));
  },

  getZones(): Zone[] {
    const raw = localStorage.getItem(STORAGE_KEYS.ZONES);
    if (!raw) return [];
    try {
      const stored = JSON.parse(raw);
      return Array.isArray(stored) ? stored : [];
    } catch {
      return [];
    }
  },

  saveZones(zones: Zone[]) {
    localStorage.setItem(STORAGE_KEYS.ZONES, JSON.stringify(zones));
  },

  /** أرقام حقيقية من البيانات المتاحة فقط — بدون قيم افتراضية ملفّقة. */
  getKpiStats(merchants: Merchant[]): B2BKpiStats {
    const today = safeDateKey(new Date().toISOString());
    const todayVisits = merchants.reduce(
      (count, m) => count + m.visits.filter((v) => safeDateKey(v.timestamp) === today).length,
      0
    );
    const whatsappReviewCount = merchants.filter(
      (m) => m.isWhatsAppLead || m.status === "WHATSAPP_LEAD"
    ).length;
    const totalWholesaleOrders = merchants.reduce((sum, m) => sum + m.totalOrdersCount, 0);

    return {
      totalMerchants: merchants.length,
      todayVisits,
      whatsappReviewCount,
      totalWholesaleOrders,
      todayVisitsChangePercent: 0,
      totalMerchantsChangePercent: 0,
    };
  },
};
