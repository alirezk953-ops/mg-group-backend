import type { Merchant, Zone } from "../types";

/**
 * واجهة المرحلة الأولى لنظام المندوب الميداني.
 * كل الطلبات تمر عبر window.fetch المُثبّت في apiClient.ts، فيُضاف إليها
 * Authorization تلقائياً، وتُعالج 401 في مكان واحد.
 */

export interface RepIdentity {
  id: number;
  name: string;
  username: string;
  role: string;
  phone: string | null;
  isActive: boolean;
  allowedGpsRadiusMeters: number;
  maxCustodyLimit: number;
  assignedZones: string | null;
  assignedGovernorates: string | null;
  deliveryZones: string | null;
}

export interface RepAttendance {
  id: number;
  repId: number;
  date: string;
  startAt: string | null;
  endAt: string | null;
  status: string;
}

export interface RepTodayStats {
  visits: number;
  orders: number;
  repOrdersTotal?: number;
  repOrdersPending?: number;
  collection: number;
  merchants: number;
  pending: number;
}

export interface ServerVisit {
  id: string;
  clientId: string;
  merchantId: string;
  merchantServerId: number;
  merchantName?: string;
  outcome: string;
  status?: "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  notes?: string;
  orderAmount?: number;
  gpsVerified: boolean;
  distanceM?: number;
  nextVisitAt?: string;
  photoUrl?: string;
  signatureUrl?: string;
  visitedAt: string;
  timestamp: string;
}

export interface PublishedRouteInfo {
  id: number;
  title: string;
  status: string;
  publishedAt: string | null;
  total: number;
}

export interface RepToday {
  date: string;
  attendance: RepAttendance | null;
  route: PublishedRouteInfo | null;
  stats: RepTodayStats;
  visits: ServerVisit[];
  /** خط اليوم الكامل بترتيب الإدارة (فارغ إذا لم يُنشر خط). */
  routeMerchants: Merchant[];
  dueMerchants: Merchant[];
}

export interface GpsPayload {
  latitude?: number | null;
  longitude?: number | null;
  accuracy?: number | null;
  timestamp?: string;
}

export interface RepOrderRecord {
  id: string;
  serverId: number;
  clientId: string;
  merchantId: string;
  merchantServerId: number;
  merchantName: string;
  merchantPhone: string;
  subZone: string;
  amount: number;
  totalAmount: number;
  itemsText: string;
  status: "PENDING_DELIVERY" | "COLLECTED";
  time: string;
  createdAt: string;
  gpsVerified: boolean;
}

export interface RepOrdersResponse {
  date: string;
  orders: RepOrderRecord[];
  stats: {
    pending: number;
    collected: number;
    collection: number;
    cashInHand: number;
    maxCashLimit: number;
  };
}

export interface ServerCustomField {
  id: string;
  label: string;
  key: string;
  type: "text" | "number" | "select" | "date";
  options: string[];
  showToRep: boolean;
  required: boolean;
  placeholder?: string;
  order: number;
}

export interface CashHandoverRecord {
  id: number;
  amount: number;
  method: string;
  reference: string;
  status: string;
  reviewNote?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
}

export interface MerchantHistory {
  merchant: {
    id: number;
    businessName: string;
    phone: string;
    status: string;
    notes: string;
  };
  visits: ServerVisit[];
  orders: RepOrderRecord[];
  summary: {
    totalVisits: number;
    totalOrders: number;
    totalOrderValue: number;
    lastVisitAt: string | null;
    nextVisitAt: string | null;
  };
}

export interface RepPreviewPayload {
  success: true;
  preview: true;
  readOnly: true;
  repId: number;
  identity: { user: RepIdentity; config: RepIdentity };
  today: RepToday;
  cash: { cashInHand: number; maxCashLimit: number };
  generatedAt: string;
}

export interface NewMerchantPayload {
  businessName: string;
  phone: string;
  ownerName?: string;
  whatsappPhone?: string;
  city?: string;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
  customFieldValues?: Record<string, unknown>;
  notes?: string;
}

export interface NewVisitPayload {
  clientId: string;
  merchantId: number;
  outcome: string;
  notes?: string;
  orderAmount?: number;
  gps?: GpsPayload;
  photoUrl?: string;
  signatureUrl?: string;
  nextVisitAt?: string;
  customFieldValues?: Record<string, unknown>;
}

export interface CheckInPayload {
  clientId: string;
  merchantId: number;
  gps: GpsPayload;
}

/**
 * معاينة الأدمن فقط: ترويسة يقرأ بها السيرفر بيانات المندوب المحدد.
 * السيرفر يرفضها من غير ADMIN ويمنع كل طلبات الكتابة عند وجودها.
 */
let activePreviewRepId: number | null = null;
export function setRepPreviewRepId(repId: number | null): void {
  activePreviewRepId = repId && repId > 0 ? repId : null;
}

function withPreviewHeaders(init?: RequestInit): RequestInit | undefined {
  if (!activePreviewRepId) return init;
  const headers = new Headers(init?.headers);
  headers.set("X-Preview-Rep-Id", String(activePreviewRepId));
  return { ...init, headers };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/field${path}`, withPreviewHeaders(init));
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || `فشل الطلب (${response.status})`);
  }
  return data as T;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export const repApi = {
  /**
   * نبض موقع المندوب للوحة التتبع. يمر عبر نفس الـ fetch المركزي في apiClient.ts
   * فيُضاف إليه الـ JWT تلقائياً. الإحداثيات الوهمية مرفوضة في السيرفر.
   */
  pingLocation: async (gps: GpsPayload): Promise<void> => {
    if (gps.latitude == null || gps.longitude == null) return;
    try {
      const response = await fetch("/api/rep-admin/live-ping", jsonInit("POST", {
        lat: gps.latitude,
        lng: gps.longitude,
        accuracy: gps.accuracy ?? null,
      }));
      // الفشل صامت: التتبع غير متاح مؤقتاً لا يمنع المندوب من العمل.
      if (!response.ok) await response.json().catch(() => null);
    } catch {
      // offline: لا شيء يُحفظ محلياً كبديل عن السيرفر.
    }
  },

  me: () => request<{ user: RepIdentity; config: RepIdentity }>("/me"),
  today: () => request<RepToday>("/today"),
  merchants: (params?: { search?: string; status?: string }) => {
    const query = new URLSearchParams();
    if (params?.search) query.set("search", params.search);
    if (params?.status) query.set("status", params.status);
    const suffix = query.toString();
    return request<{ merchants: Merchant[]; zones: string[] }>(`/merchants${suffix ? `?${suffix}` : ""}`);
  },
  zones: () => request<{ zones: Zone[] }>("/zones"),
  startDay: (gps: GpsPayload) => request<RepAttendance>("/attendance/start", jsonInit("POST", gps)),
  endDay: (gps: GpsPayload) => request<RepAttendance>("/attendance/end", jsonInit("POST", gps)),
  addMerchant: (payload: NewMerchantPayload) =>
    request<Merchant>("/merchants", jsonInit("POST", payload)),
  syncWhatsapp: () => request<{ created: number; skipped: number; total: number }>("/merchants/sync-whatsapp", {
    method: "POST",
  }),
  saveVisit: (payload: NewVisitPayload) => request<ServerVisit>("/visits", jsonInit("POST", payload)),
  checkIn: (payload: CheckInPayload) => request<ServerVisit>("/visits/check-in", jsonInit("POST", payload)),
  checkOut: (payload: NewVisitPayload) => request<ServerVisit>("/visits/check-out", jsonInit("POST", payload)),

  orders: () => request<RepOrdersResponse>("/orders"),
  merchantHistory: (merchantId: number | string) =>
    request<MerchantHistory>(`/merchant-history/${encodeURIComponent(String(merchantId))}`),
  updateMerchantLocation: (payload: { merchantId: number; gps: GpsPayload }) =>
    request<{ ok: true; merchantId: number; latitude: number; longitude: number; accuracy: number }>(
      "/merchant-location",
      jsonInit("POST", payload)
    ),
  /** معاينة الأدمن: لا تستخدم توكن المندوب، والسيرفر يمنع أي كتابة فيها. */
  previewAsRep: async (repId: number): Promise<RepPreviewPayload> => {
    const response = await fetch(`/api/rep-admin/reps/${repId}/preview`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error || `فشل تحميل المعاينة (${response.status})`);
    return data as RepPreviewPayload;
  },
  createOrder: (payload: {
    clientId: string;
    merchantId: number;
    visitId: number;
    amount: number;
    itemsText?: string;
    gps: GpsPayload;
  }) => request<RepOrderRecord>("/orders", jsonInit("POST", payload)),

  customFields: (all = false) =>
    request<{ fields: ServerCustomField[] }>(`/custom-fields${all ? "?all=true" : ""}`),
  createCustomField: (payload: Partial<ServerCustomField>) =>
    request<{ field: ServerCustomField }>("/custom-fields", jsonInit("POST", payload)),
  updateCustomField: (id: string, payload: Partial<ServerCustomField>) =>
    request<{ field: ServerCustomField }>(`/custom-fields/${id}`, jsonInit("PATCH", payload)),
  deleteCustomField: (id: string) =>
    request<{ ok: boolean }>(`/custom-fields/${id}`, { method: "DELETE" }),

  cashHandovers: () =>
    request<{
      handovers: CashHandoverRecord[];
      cashInHand: number;
      pendingHandoverAmount?: number;
      maxCashLimit: number;
    }>("/cash-handovers"),
  createCashHandover: (payload: {
    clientId?: string;
    amount: number;
    method: "INSTAPAY" | "VODAFONE_CASH" | "TREASURY";
    reference: string;
    gps: GpsPayload;
  }) =>
    request<{
      handover: CashHandoverRecord;
      cashInHand: number;
      pendingHandoverAmount?: number;
      maxCashLimit: number;
    }>(
      "/cash-handovers",
      jsonInit("POST", payload)
    ),
};

/** يُنشأ مرة واحدة لكل عملية ثم يُخزّن في B2BRepApp ويُعاد استخدامه عند إعادة المحاولة. */
export function makeClientId(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}
