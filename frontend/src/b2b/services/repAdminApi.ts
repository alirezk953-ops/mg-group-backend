import type { Merchant, Zone } from "../types";

/**
 * واجهة إدارة خطوط السير اليومية للمناديب.
 * الطلبات تمر عبر window.fetch المُثبّت في apiClient.ts، فيُضاف إليها
 * Authorization تلقائياً لأنها من نفس الأصل وتبدأ بـ /api/.
 */

export interface AdminRepOption {
  id: number;
  username: string;
  name: string;
  isActive: boolean;
}

export interface RouteMerchantOption {
  id: number;
  businessName: string;
  phone: string;
  city: string | null;
  address: string | null;
  status: string;
  zoneName: string;
  subZoneName: string;
  latitude?: number | null;
  longitude?: number | null;
  assignedRepId?: number | null;
  assignedRepName?: string | null;
}

export interface AdminZone {
  id: number;
  name: string;
  city: string;
  subZones: Array<{ id: number; name: string }>;
  merchantCount: number;
  gpsCount: number;
  unassignedCount: number;
  center: { lat: number; lng: number } | null;
  byRep: Record<string, number>;
}

export interface TrackedRep {
  id: number;
  username: string;
  name: string;
  phone: string | null;
  isActive: boolean;
  assignedZones: string | null;
  assignedGovernorates: string | null;
  allowedGpsRadiusMeters: number;
  gps: {
    lat: number;
    lng: number;
    accuracy: number | null;
    timestamp: string | null;
    isOnline: boolean;
  } | null;
  today: {
    visits: number;
    orders: number;
    collection: number;
    cashInHand: number;
    pending: number | null;
  };
  route: { title: string; total: number; publishedAt: string | null } | null;
  custody: { id: number; status: string; totalValue: number; loadDate: string } | null;
  lastVisit: {
    merchantName: string;
    outcome: string;
    gpsVerified: boolean;
    visitedAt: string;
  } | null;
}

export interface TrackingResponse {
  success: boolean;
  date: string;
  serverTime: string;
  reps: TrackedRep[];
  totals: { online: number; visits: number; orders: number; collection: number };
}

export interface AdminRepOrder {
  id: number;
  clientId: string;
  orderDate: string;
  amount: number;
  itemsText: string;
  status: "PENDING" | "COMPLETED" | string;
  gpsVerified: boolean;
  createdAt: string;
  rep: { id: number; name: string; phone: string | null };
  merchant: { id: number; businessName: string; phone: string; subZoneName: string };
}

export interface RepRouteItem {
  id: number;
  merchantId: number;
  orderIndex: number;
  note: string;
  plannedFrom: string | null;
  plannedTo: string | null;
  businessName: string;
  phone: string;
  city: string;
  address: string;
  status: string;
  zoneName: string;
  subZoneName: string;
  latitude?: number | null;
  longitude?: number | null;
}

export interface RepRoute {
  id: number;
  repId: number;
  date: string;
  title: string;
  notes: string;
  status: "DRAFT" | "PUBLISHED" | "ARCHIVED" | string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: RepRouteItem[];
}

interface ApiResponse {
  success?: boolean;
  error?: string;
  [key: string]: unknown;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/rep-admin${path}`, init);
  const data = (await response.json().catch(() => ({}))) as ApiResponse;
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

export const repAdminApi = {
  /** قائمة المناديب للاختيار (من_endpoint الإدارة الموجود). */
  reps: async (): Promise<AdminRepOption[]> => {
    const data = await request<{ success: boolean; reps: AdminRepOption[] }>("/reps");
    return data.reps ?? [];
  },

  routeMerchants: async (search = "", limit = 500): Promise<RouteMerchantOption[]> => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    params.set("limit", String(limit));
    const data = await request<{ success: boolean; merchants: RouteMerchantOption[] }>(
      `/route-merchants?${params.toString()}`
    );
    return data.merchants ?? [];
  },

  /** المناطق ومراكزها المحسوبة من إحداثيات معارضها (بدون قيم وهمية). */
  zones: async (): Promise<AdminZone[]> => {
    const data = await request<{ success: boolean; zones: AdminZone[] }>("/zones");
    return data.zones ?? [];
  },

  adminMerchants: () =>
    request<{
      success: boolean;
      todayVisitsCount: number;
      merchants: Merchant[];
      zones: Zone[];
    }>("/merchants"),

  syncWhatsappToDb: () =>
    request<{ success: boolean; created: number; skipped: number; total: number }>(
      "/merchants/sync-whatsapp",
      { method: "POST" }
    ),

  createMerchant: (payload: {
    businessName: string;
    ownerName?: string;
    phone: string;
    whatsappPhone?: string;
    city?: string;
    zoneName?: string;
    subZoneName?: string;
    address?: string;
    status?: string;
    latitude?: number | null;
    longitude?: number | null;
    assignedRepId?: number | null;
    notes?: string;
  }) =>
    request<{ success: boolean; merchant: RouteMerchantOption; adminMerchant?: Merchant }>(
      "/merchants",
      jsonInit("POST", payload)
    ),

  updateMerchant: (
    id: number,
    payload: {
      businessName?: string;
      ownerName?: string;
      phone?: string;
      whatsappPhone?: string;
      city?: string;
      zoneName?: string;
      subZoneName?: string;
      address?: string;
      status?: string;
      latitude?: number | null;
      longitude?: number | null;
      assignedRepId?: number | null;
      notes?: string;
    }
  ) =>
    request<{ success: boolean; adminMerchant?: Merchant }>(
      `/merchants/${id}`,
      jsonInit("PUT", payload)
    ),

  /** أرشفة التاجر وإخفاؤه من القوائم دون حذف الزيارات والطلبات التاريخية. */
  deleteMerchant: (id: number) =>
    request<{ success: boolean; id: number }>(`/merchants/${id}`, { method: "DELETE" }),

  /** تحديد/تعديل موقع المعرض الذي سيُنزل عنده المندوب. */
  setMerchantGps: (id: number, latitude: number | null, longitude: number | null) =>
    request<{ success: boolean; merchant: { id: number; businessName: string } }>(
      `/merchants/${id}/gps`,
      jsonInit("PUT", { latitude, longitude })
    ),

  /** إسناد معارض بعينها إلى مندوب؛ repId=null يلغي الإسناد. */
  assignMerchants: (merchantIds: number[], repId: number | null) =>
    request<{ success: boolean; updated: number }>(
      "/merchants/assign",
      jsonInit("POST", { merchantIds, repId })
    ),

  /** توزيع كل معارض منطقة (أو فرعية) على مندوب واحد. */
  assignZone: (payload: { zoneId: number; subZoneId?: number | null; repId: number | null; onlyUnassigned?: boolean }) =>
    request<{ success: boolean; updated: number }>("/zones/assign", jsonInit("POST", payload)),

  /** أين المناديب الآن وماذا فعلوا اليوم — من السيرفر فقط. */
  tracking: async (): Promise<TrackingResponse> => request<TrackingResponse>("/tracking"),

  getRoute: (repId: number, date: string) =>
    request<{ success: boolean; date: string; route: RepRoute | null }>(
      `/routes?repId=${repId}&date=${encodeURIComponent(date)}`
    ),

  /** ينشئ مسودة أو يحدّث المسودة الحالية لنفس المندوب/اليوم. */
  saveRoute: (payload: {
    repId: number;
    date: string;
    title?: string;
    notes?: string;
    merchantIds: number[];
  }) => request<{ success: boolean; route: RepRoute }>("/routes", jsonInit("POST", payload)),

  updateRoute: (
    id: number,
    payload: {
      title?: string;
      notes?: string;
      items?: Array<{ merchantId: number; note?: string }>;
    }
  ) => request<{ success: boolean; route: RepRoute }>(`/routes/${id}`, jsonInit("PUT", payload)),

  deleteRoute: (id: number) =>
    request<{ success: boolean; message: string }>(`/routes/${id}`, { method: "DELETE" }),

  publish: (id: number) =>
    request<{ success: boolean }>(`/routes/${id}/publish`, { method: "POST" }),

  unpublish: (id: number) =>
    request<{ success: boolean }>(`/routes/${id}/unpublish`, { method: "POST" }),

  clone: (
    id: number,
    payload: { sourceRepId?: number; sourceDate?: string }
  ) => request<{ success: boolean; route: RepRoute }>(`/routes/${id}/clone`, jsonInit("POST", payload)),

  repOrders: async (status?: string): Promise<AdminRepOrder[]> => {
    const query = status ? `?status=${encodeURIComponent(status)}` : "";
    const data = await request<{ success: boolean; orders: AdminRepOrder[] }>(`/rep-orders${query}`);
    return data.orders ?? [];
  },

  updateRepOrderStatus: (id: number, status: "PENDING" | "COMPLETED") =>
    request<{ success: boolean }>(`/rep-orders/${id}/status`, jsonInit("PATCH", { status })),

  deleteVisit: (id: number) =>
    request<{ success: boolean }>(`/visits/${id}`, { method: "DELETE" }),

  maintenanceCleanup: (targets: { expiredBotSessions?: boolean; testVisits?: boolean; testCustodyLoads?: boolean }) =>
    request<{ success: boolean; result: any }>(`/maintenance/cleanup`, jsonInit("POST", { confirm: "CLEANUP_TEST_DATA", targets })),
};
