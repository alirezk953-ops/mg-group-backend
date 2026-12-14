// B2B UI Design System Types

export type MerchantStatus = "ACTIVE" | "FOLLOW_UP" | "WHATSAPP_LEAD" | "LEAD_PENDING_REVIEW" | "CLOSED" | "DELETED";

export type VisitOutcome = 
  | "ORDER_PLACED"     // طلب أوردر
  | "INTERESTED"       // مهتم / متابعة
  | "FOLLOW_UP"        // زيارة متابعة ثانية في نفس اليوم
  | "SHOP_CLOSED"      // المحل مقفول
  | "NOT_INTERESTED";  // غير مهتم

export interface VisitRecord {
  id: string;
  merchantId: string;
  repName: string;
  timestamp: string;
  outcome: VisitOutcome;
  notes?: string;
  orderAmount?: number;
  nextVisitAt?: string;
  photoUrl?: string;
  signatureUrl?: string;
}

export interface Zone {
  id: string;
  name: string;
  city: string;
  subZones: SubZone[];
}

export interface SubZone {
  id: string;
  name: string;
  zoneId: string;
}

export type CustomFieldType = "text" | "number" | "select" | "date";

export interface CustomFieldDefinition {
  id: string;
  label: string;
  key: string;
  type: CustomFieldType;
  options?: string[]; // for select
  showToRep: boolean;
  required: boolean;
  placeholder?: string;
  order: number;
}

export interface Merchant {
  id: string;
  businessName: string;
  ownerName: string;
  phone: string;
  whatsappPhone?: string;
  city: string;
  zoneName: string;
  subZoneName: string;
  address: string;
  latitude: number | null; // null = لم يُضبط موقعه بعد — لا نزرع إحداثيات وهمية
  longitude: number | null;
  assignedRepId?: number | null;
  assignedRepName?: string | null;
  status: MerchantStatus;
  isWhatsAppLead?: boolean;
  leadNotes?: string;
  lastVisitDate?: string;
  lastVisitRep?: string;
  totalOrdersCount: number;
  totalSpent: number;
  customFieldValues: Record<string, any>;
  visits: VisitRecord[];
  createdAt: string;
}

export interface B2BKpiStats {
  totalMerchants: number;
  todayVisits: number;
  whatsappReviewCount: number;
  totalWholesaleOrders: number;
  todayVisitsChangePercent: number;
  totalMerchantsChangePercent: number;
}
