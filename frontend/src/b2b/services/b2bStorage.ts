import type { Merchant, Zone, CustomFieldDefinition, B2BKpiStats } from "../types";
import { safeDateKey } from "../rep/repUtils";

const STORAGE_KEYS = {
  MERCHANTS: "mg_b2b_merchants_v1",
  ZONES: "mg_b2b_zones_v1",
  CUSTOM_FIELDS: "mg_b2b_custom_fields_v1",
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

  getCustomFields(): CustomFieldDefinition[] {
    // الحقول الآن من السيرفر؛ لا نزرع حقولاً افتراضية في المتصفح.
    const raw = localStorage.getItem(STORAGE_KEYS.CUSTOM_FIELDS);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  },

  saveCustomFields(fields: CustomFieldDefinition[]) {
    localStorage.setItem(STORAGE_KEYS.CUSTOM_FIELDS, JSON.stringify(fields));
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
