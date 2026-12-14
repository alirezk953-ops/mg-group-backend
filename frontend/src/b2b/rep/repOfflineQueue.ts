import type { GpsPayload, NewVisitPayload, RepOrderRecord, ServerVisit } from "../services/repApi";

export type OfflineActionType =
  | "visit"
  | "visit_checkout"
  | "order"
  | "attendance_start"
  | "attendance_end"
  | "cash_handover"
  | "merchant_location";

export type OfflineQueueStatus = "pending" | "syncing" | "failed" | "synced";

export interface OfflineQueueItem {
  id: string;
  clientId: string;
  type: OfflineActionType;
  payload: any;
  createdAt: string;
  updatedAt: string;
  attempts: number;
  status: OfflineQueueStatus;
  error?: string;
  lastAttemptAt?: string;
  syncedAt?: string;
  result?: any;
}

const KEY_BASE = "rep-offline-queue-v1";
let queueScope = "anonymous";
const MAX_ITEMS = 400;

function storageKey() {
  return `${KEY_BASE}:${queueScope}`;
}

export function setQueueScope(scope: string | number | null | undefined) {
  const next = String(scope ?? "").trim();
  queueScope = next || "anonymous";
}

function nowIso() {
  return new Date().toISOString();
}

function uid(prefix: string) {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${random}`;
}

function read(): OfflineQueueItem[] {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) {
      // migrate legacy shared queue once (best effort)
      const legacy = localStorage.getItem(KEY_BASE);
      if (!legacy) return [];
      const parsedLegacy = JSON.parse(legacy);
      return Array.isArray(parsedLegacy) ? (parsedLegacy as OfflineQueueItem[]) : [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueueItem[]) : [];
  } catch {
    return [];
  }
}

let lastQueueWarning: string | null = null;
export function getQueueWarning() { return lastQueueWarning; }

function write(items: OfflineQueueItem[]) {
  let compact = items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (compact.length > MAX_ITEMS) {
    const synced = compact.filter((i) => i.status === "synced");
    const unsynced = compact.filter((i) => i.status !== "synced");
    if (unsynced.length <= MAX_ITEMS) {
      // drop oldest synced only
      const keepSynced = synced.slice(-(MAX_ITEMS - unsynced.length));
      compact = [...unsynced, ...keepSynced].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      lastQueueWarning = "تم حذف عناصر مُزامنة قديمة فقط لتوفير مساحة الطابور.";
    } else {
      // never silently drop unsynced actions
      compact = unsynced;
      lastQueueWarning = `طابور المزامنة ممتلئ (${unsynced.length} عنصر غير مُزامن). لا يمكن إسقاط عناصر غير مُزامنة — زامن الآن.`;
    }
  } else {
    lastQueueWarning = null;
  }
  localStorage.setItem(storageKey(), JSON.stringify(compact));
}

export function getQueueItems(): OfflineQueueItem[] {
  return read().sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getQueueStats() {
  const items = read();
  return {
    total: items.length,
    pending: items.filter((i) => i.status === "pending" || i.status === "syncing").length,
    failed: items.filter((i) => i.status === "failed").length,
    synced: items.filter((i) => i.status === "synced").length,
    lastSyncedAt: items.filter((i) => i.syncedAt).map((i) => i.syncedAt!).sort().at(-1) || null,
  };
}

export function enqueue(
  type: OfflineActionType,
  payload: any,
  clientId?: string
): OfflineQueueItem {
  const items = read();
  const resolvedClientId = clientId || String(payload?.clientId || uid(type));
  const existing = items.find((i) => i.clientId === resolvedClientId && i.type === type);
  if (existing) {
    existing.payload = payload;
    existing.status = "pending";
    existing.error = undefined;
    existing.updatedAt = nowIso();
    write(items);
    return existing;
  }
  const item: OfflineQueueItem = {
    id: uid("queue"),
    clientId: resolvedClientId,
    type,
    payload,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    attempts: 0,
    status: "pending",
  };
  items.push(item);
  write(items);
  return item;
}

export function updateQueueItem(id: string, patch: Partial<OfflineQueueItem>) {
  const items = read();
  const idx = items.findIndex((i) => i.id === id);
  if (idx < 0) return;
  items[idx] = { ...items[idx], ...patch, updatedAt: nowIso() };
  write(items);
}

export function removeQueueItem(id: string) {
  write(read().filter((i) => i.id !== id));
}

export function clearSyncedItems() {
  write(read().filter((i) => i.status !== "synced"));
}

export function retryFailedItems() {
  const items = read();
  for (const item of items) {
    if (item.status === "failed") {
      item.status = "pending";
      item.error = undefined;
    }
  }
  write(items);
}

function isNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const msg = error.message.toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("load failed") ||
    msg.includes("network request failed") ||
    msg.includes("fetch")
  );
}

export function shouldQueueError(error: unknown): boolean {
  if (isNetworkError(error)) return true;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  return false;
}

export type QueueExecutor = (item: OfflineQueueItem) => Promise<any>;

export async function flushQueue(executor: QueueExecutor): Promise<{ synced: number; failed: number; pending: number }> {
  const items = read()
    .filter((i) => i.status === "pending" || i.status === "failed")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  let synced = 0;
  let failed = 0;

  for (const item of items) {
    updateQueueItem(item.id, { status: "syncing", lastAttemptAt: nowIso(), attempts: item.attempts + 1 });
    try {
      const result = await executor({ ...item, attempts: item.attempts + 1 });
      updateQueueItem(item.id, { status: "synced", syncedAt: nowIso(), error: undefined, result });
      synced++;
    } catch (error) {
      const message = error instanceof Error ? error.message : "فشلت المزامنة";
      const queueAgain = shouldQueueError(error);
      updateQueueItem(item.id, {
        status: queueAgain ? "pending" : "failed",
        error: message,
      });
      if (!queueAgain) failed++;
      if (queueAgain) break; // offline: stop trying remaining items now
    }
  }

  const stats = getQueueStats();
  return { synced, failed, pending: stats.pending };
}

export function makeVisitOptimistic(payload: NewVisitPayload, repName: string, merchantName?: string): ServerVisit {
  const now = new Date().toISOString();
  return {
    id: `offline-${payload.clientId}`,
    clientId: payload.clientId,
    merchantId: String(payload.merchantId),
    merchantServerId: payload.merchantId,
    merchantName,
    outcome: payload.outcome,
    notes: payload.notes,
    orderAmount: payload.orderAmount,
    gpsVerified: Boolean(payload.gps?.latitude && payload.gps?.longitude),
    distanceM: undefined,
    nextVisitAt: payload.nextVisitAt,
    visitedAt: now,
    timestamp: new Date().toLocaleString("ar-EG"),
    __offline: true,
    __repName: repName,
  } as ServerVisit;
}

export function makeOrderOptimistic(payload: {
  clientId: string;
  merchantId: number;
  amount: number;
  itemsText?: string;
  merchantName?: string;
  merchantPhone?: string;
  subZone?: string;
}): RepOrderRecord {
  const now = new Date().toISOString();
  return {
    id: `offline-${payload.clientId}`,
    serverId: -1,
    clientId: payload.clientId,
    merchantId: String(payload.merchantId),
    merchantServerId: payload.merchantId,
    merchantName: payload.merchantName || "عميل",
    merchantPhone: payload.merchantPhone || "",
    subZone: payload.subZone || "",
    amount: payload.amount,
    totalAmount: payload.amount,
    itemsText: payload.itemsText || "",
    status: "PENDING_DELIVERY",
    time: new Date().toLocaleString("ar-EG"),
    createdAt: now,
    gpsVerified: true,
    __offline: true,
  } as RepOrderRecord;
}

export function attachGps(payload: any, gps: GpsPayload | null | undefined) {
  if (!gps || gps.latitude == null || gps.longitude == null) return payload;
  return { ...payload, gps };
}
