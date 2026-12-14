import prisma from "./prisma";

export type TripActor = { id: number; role: string; name?: string };

export type CreateTripInput = {
  clientId?: string | null;
  tripDate: string;
  vehicleId: number;
  driverId: number;
  repId: number;
  supervisorId?: number | null;
  zone?: string | null;
  notes?: string | null;
};

export type LoadingItemInput = {
  productId: number;
  requestedQty: number;
  note?: string | null;
};

const TRIP_STATES = ["DRAFT", "LOADING", "LOADED", "STARTED", "PAUSED", "COMPLETED", "CLOSED"] as const;
type TripState = (typeof TRIP_STATES)[number];

const TRANSITIONS: Record<TripState, readonly TripState[]> = {
  DRAFT: ["LOADING"],
  LOADING: ["LOADED"],
  LOADED: ["STARTED"],
  STARTED: ["PAUSED", "COMPLETED"],
  PAUSED: ["STARTED", "COMPLETED"],
  COMPLETED: ["CLOSED"],
  CLOSED: [],
};

function assertPositiveInt(value: unknown, field: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${field} غير صالح`);
  return parsed;
}

function assertDateKey(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error("تاريخ الرحلة يجب أن يكون بصيغة YYYY-MM-DD");
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error("تاريخ الرحلة غير صالح");
  }
  return value;
}

function assertQty(value: unknown, field: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 100000) {
    throw new Error(`${field} يجب أن يكون رقماً صحيحاً بين 1 و100000`);
  }
  return parsed;
}

function assertCountedQty(value: unknown, field: string): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100000) {
    throw new Error(`${field} يجب أن يكون رقماً صحيحاً بين 0 و100000`);
  }
  return parsed;
}

function auditDetails(input: Record<string, unknown>): Record<string, unknown> {
  return input;
}

async function writeAudit(tx: any, actor: TripActor, action: string, entityType: string, entityId: number, details: Record<string, unknown>) {
  await tx.auditLog.create({
    data: {
      action,
      entityType,
      entityId,
      performedById: actor.id,
      details,
    },
  });
}

async function assertTripStaff(tx: any, driverId: number, repId: number, supervisorId: number | null) {
  const ids = [driverId, repId, supervisorId].filter((id): id is number => id !== null);
  const staff = await tx.staff.findMany({
    where: { id: { in: ids }, isActive: true },
    select: { id: true, role: true, staffType: true },
  });
  const byId = new Map<number, { id: number; role: string; staffType: string }>(
    staff.map((member: any) => [member.id, member] as [number, { id: number; role: string; staffType: string }])
  );
  const driver = byId.get(driverId);
  const rep = byId.get(repId);
  if (!driver || !["DELIVERY", "DRIVER"].includes(driver.role) || driver.staffType !== "DRIVER") {
    throw new Error("السواق المحدد غير موجود أو ليس حساب سائق نشط");
  }
  if (!rep || !["DELIVERY", "SALES_REP"].includes(rep.role) || rep.staffType !== "REP") {
    throw new Error("المندوب المحدد غير موجود أو ليس حساب مندوب نشط");
  }
  if (supervisorId !== null) {
    const supervisor = byId.get(supervisorId);
    if (!supervisor || !["ADMIN", "SUPERVISOR", "EMPLOYEE"].includes(supervisor.role)) {
      throw new Error("المشرف المحدد غير موجود أو لا يملك دور مشرف");
    }
  }
}

export const TripService = {
  async createTrip(input: CreateTripInput, actor: TripActor) {
    const tripDate = assertDateKey(input.tripDate);
    const vehicleId = assertPositiveInt(input.vehicleId, "العربية");
    const driverId = assertPositiveInt(input.driverId, "السواق");
    const repId = assertPositiveInt(input.repId, "المندوب");
    const supervisorId = input.supervisorId == null ? null : assertPositiveInt(input.supervisorId, "المشرف");
    const clientId = input.clientId ? String(input.clientId).trim().slice(0, 128) : null;

    return prisma.$transaction(async (tx: any) => {
      if (clientId) {
        const existing = await tx.trip.findUnique({ where: { clientId }, include: { vehicle: true } });
        if (existing) return existing;
      }

      const vehicle = await tx.vehicle.findUnique({ where: { id: vehicleId } });
      if (!vehicle || vehicle.status !== "ACTIVE") throw new Error("العربية غير موجودة أو غير متاحة للتشغيل");
      await assertTripStaff(tx, driverId, repId, supervisorId);

      const conflictingTrip = await tx.trip.findFirst({
        where: {
          tripDate,
          status: { notIn: ["COMPLETED", "CLOSED"] },
          OR: [{ driverId }, { repId }, { vehicleId }],
        },
        select: { tripCode: true },
      });
      if (conflictingTrip) throw new Error("السواق أو المندوب أو العربية مرتبطون برحلة مفتوحة في نفس اليوم");

      const trip = await tx.trip.create({
        data: {
          clientId,
          tripDate,
          vehicleId,
          driverId,
          repId,
          supervisorId,
          createdById: actor.id,
          zone: input.zone ? String(input.zone).trim().slice(0, 120) : null,
          notes: input.notes ? String(input.notes).trim().slice(0, 1000) : null,
        },
        include: { vehicle: true, loadingSheet: true },
      });
      await writeAudit(tx, actor, "TRIP_CREATED", "trip", trip.id, auditDetails({ tripCode: trip.tripCode, tripDate, vehicleId, driverId, repId, supervisorId }));
      return trip;
    });
  },

  async listTrips(actor: TripActor) {
    const isManager = ["ADMIN", "SUPERVISOR", "EMPLOYEE", "WAREHOUSE_CHECKER"].includes(actor.role);
    return prisma.trip.findMany({
      where: isManager ? undefined : { OR: [{ driverId: actor.id }, { repId: actor.id }] },
      include: {
        vehicle: { select: { id: true, code: true, plateNumber: true, label: true, status: true } },
        driver: { select: { id: true, name: true, staffType: true } },
        rep: { select: { id: true, name: true, staffType: true } },
        supervisor: { select: { id: true, name: true } },
        loadingSheet: { include: { items: { include: { product: { select: { id: true, name: true, category: true } } } } } },
      },
      orderBy: [{ tripDate: "desc" }, { id: "desc" }],
      take: 200,
    });
  },

  async listVehicles() {
    return prisma.vehicle.findMany({ orderBy: { code: "asc" } });
  },

  async createVehicle(input: { code?: string; plateNumber?: string | null; label?: string | null; notes?: string | null }) {
    const code = String(input.code || "").trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(code)) throw new Error("كود العربية يجب أن يحتوي على حرفين أو رقمين على الأقل");
    return prisma.vehicle.create({
      data: {
        code,
        plateNumber: input.plateNumber ? String(input.plateNumber).trim().slice(0, 32) : null,
        label: input.label ? String(input.label).trim().slice(0, 120) : null,
        notes: input.notes ? String(input.notes).trim().slice(0, 500) : null,
      },
    });
  },

  async createLoadingSheet(tripId: number, items: LoadingItemInput[], actor: TripActor) {
    const id = assertPositiveInt(tripId, "الرحلة");
    if (!Array.isArray(items) || items.length === 0 || items.length > 500) throw new Error("يجب إضافة أصناف ورقة التحميل");
    const normalized = items.map((item) => ({ productId: assertPositiveInt(item.productId, "الصنف"), requestedQty: assertQty(item.requestedQty, "الكمية المطلوبة"), note: item.note ? String(item.note).trim().slice(0, 300) : null }));
    const uniqueProducts = new Set(normalized.map((item) => item.productId));
    if (uniqueProducts.size !== normalized.length) throw new Error("لا يمكن تكرار الصنف داخل ورقة التحميل");

    return prisma.$transaction(async (tx: any) => {
      const tripRows: any[] = await tx.$queryRaw`SELECT * FROM "trips" WHERE "id" = ${id} FOR UPDATE`;
      const trip = tripRows[0];
      if (!trip) throw new Error("الرحلة غير موجودة");
      if (!["DRAFT", "LOADING"].includes(trip.status)) throw new Error("لا يمكن تعديل ورقة تحميل بعد اعتمادها أو بدء الرحلة");

      const products = await tx.product.findMany({ where: { id: { in: normalized.map((item) => item.productId) }, isActive: true }, select: { id: true } });
      if (products.length !== normalized.length) throw new Error("يوجد صنف غير موجود أو غير نشط");

      const existing = await tx.tripLoadingSheet.findUnique({ where: { tripId: id }, include: { items: true } });
      if (existing && ["COUNTED", "APPROVED"].includes(existing.status)) return existing;

      const sheet = existing
        ? await tx.tripLoadingSheet.update({ where: { id: existing.id }, data: { status: "DRAFT", preparedById: actor.id, preparedAt: new Date(), checkedById: null, checkedAt: null, approvedById: null, approvedAt: null, items: { deleteMany: {}, create: normalized } }, include: { items: true } })
        : await tx.tripLoadingSheet.create({ data: { tripId: id, status: "DRAFT", preparedById: actor.id, preparedAt: new Date(), items: { create: normalized } }, include: { items: true } });

      if (trip.status === "DRAFT") await tx.trip.update({ where: { id }, data: { status: "LOADING" } });
      await writeAudit(tx, actor, "TRIP_LOADING_PREPARED", "trip", id, auditDetails({ itemCount: normalized.length }));
      return sheet;
    });
  },

  async countLoadingSheet(tripId: number, counts: Array<{ productId: number; countedQty: number }>, actor: TripActor) {
    const id = assertPositiveInt(tripId, "الرحلة");
    if (!Array.isArray(counts)) throw new Error("بيانات العد غير صالحة");
    return prisma.$transaction(async (tx: any) => {
      const sheet = await tx.tripLoadingSheet.findUnique({ where: { tripId: id }, include: { items: true } });
      if (!sheet) throw new Error("ورقة التحميل غير موجودة");
      if (sheet.status !== "DRAFT") throw new Error(`لا يمكن عد ورقة بحالة ${sheet.status}`);
      const countMap = new Map(counts.map((row) => [assertPositiveInt(row.productId, "الصنف"), assertCountedQty(row.countedQty, "الكمية المعدودة")]));
      if (countMap.size !== sheet.items.length || sheet.items.some((item: any) => !countMap.has(item.productId))) throw new Error("يجب تسجيل العد لكل أصناف ورقة التحميل");
      for (const item of sheet.items) {
        await tx.tripLoadingItem.update({ where: { id: item.id }, data: { countedQty: countMap.get(item.productId) } });
      }
      const updated = await tx.tripLoadingSheet.update({ where: { id: sheet.id }, data: { status: "COUNTED", checkedById: actor.id, checkedAt: new Date() }, include: { items: true } });
      await writeAudit(tx, actor, "TRIP_LOADING_COUNTED", "trip", id, auditDetails({ itemCount: sheet.items.length }));
      return updated;
    });
  },

  async approveLoadingSheet(tripId: number, actor: TripActor) {
    const id = assertPositiveInt(tripId, "الرحلة");
    return prisma.$transaction(async (tx: any) => {
      const tripRows: any[] = await tx.$queryRaw`SELECT * FROM "trips" WHERE "id" = ${id} FOR UPDATE`;
      const trip = tripRows[0];
      if (!trip) throw new Error("الرحلة غير موجودة");
      const sheet = await tx.tripLoadingSheet.findUnique({ where: { tripId: id }, include: { items: true } });
      if (!sheet || sheet.status !== "COUNTED") throw new Error("يجب مراجعة وعد ورقة التحميل قبل اعتمادها");
      if (sheet.items.some((item: any) => item.countedQty === null || item.countedQty !== item.requestedQty)) throw new Error("لا يمكن اعتماد ورقة بها فرق؛ سجّل تسوية أو أعد العد قبل الاعتماد");
      const now = new Date();
      const updated = await tx.tripLoadingSheet.update({ where: { id: sheet.id }, data: { status: "APPROVED", approvedById: actor.id, approvedAt: now }, include: { items: true } });
      await tx.trip.update({ where: { id }, data: { status: "LOADED" } });
      await writeAudit(tx, actor, "TRIP_LOADING_APPROVED", "trip", id, auditDetails({ itemCount: sheet.items.length, approvedAt: now.toISOString() }));
      return updated;
    });
  },

  async transition(tripId: number, nextState: string, actor: TripActor) {
    const id = assertPositiveInt(tripId, "الرحلة");
    if (!TRIP_STATES.includes(nextState as TripState)) throw new Error("حالة الرحلة غير صالحة");
    return prisma.$transaction(async (tx: any) => {
      const rows: any[] = await tx.$queryRaw`SELECT * FROM "trips" WHERE "id" = ${id} FOR UPDATE`;
      const trip = rows[0];
      if (!trip) throw new Error("الرحلة غير موجودة");
      const current = trip.status as TripState;
      const managerRoles = ["ADMIN", "SUPERVISOR", "EMPLOYEE"];
      if (!managerRoles.includes(actor.role)) {
        if (actor.id !== trip.driver_id && actor.id !== trip.rep_id) {
          throw new Error("لا تملك صلاحية تغيير حالة هذه الرحلة");
        }
        if (nextState === "CLOSED") {
          throw new Error("إغلاق الرحلة يحتاج اعتماد المشرف أو الإدارة");
        }
      }
      if (!TRANSITIONS[current]?.includes(nextState as TripState)) throw new Error(`لا يمكن نقل الرحلة من ${current} إلى ${nextState}`);
      if (nextState === "STARTED") {
        const sheet = await tx.tripLoadingSheet.findUnique({ where: { tripId: id }, select: { status: true } });
        if (!sheet || sheet.status !== "APPROVED") throw new Error("لا يمكن بدء الرحلة قبل اعتماد التحميل");
        const loads: any[] = await tx.$queryRaw`
          SELECT "confirmed_by_rep_at", "confirmed_by_driver_at"
          FROM "rep_loads" WHERE "trip_id" = ${id} FOR UPDATE
        `;
        const load = loads[0];
        if (!load) throw new Error("لا يمكن بدء الرحلة قبل صرف الحمولة وربطها بالرحلة");
        if (!load.confirmed_by_rep_at || !load.confirmed_by_driver_at) {
          throw new Error("لا يمكن بدء الرحلة قبل تأكيد استلام المندوب والسواق للحمولة");
        }
      }
      const now = new Date();
      const data: Record<string, unknown> = { status: nextState };
      if (nextState === "STARTED") data.startedAt = trip.started_at || now;
      if (nextState === "PAUSED") data.pausedAt = now;
      if (nextState === "COMPLETED") data.completedAt = now;
      if (nextState === "CLOSED") data.closedAt = now;
      const updated = await tx.trip.update({ where: { id }, data });
      await writeAudit(tx, actor, "TRIP_STATE_CHANGED", "trip", id, auditDetails({ from: current, to: nextState }));
      return updated;
    });
  },

  async recordLocation(tripId: number, input: { clientId: string; latitude: number; longitude: number; accuracyM: number; capturedAt: string }, actor: TripActor) {
    const id = assertPositiveInt(tripId, "الرحلة");
    const clientId = String(input.clientId || "").trim().slice(0, 128);
    const latitude = Number(input.latitude);
    const longitude = Number(input.longitude);
    const accuracyM = Number(input.accuracyM);
    const capturedAt = new Date(input.capturedAt);
    if (!clientId || !Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(accuracyM) || !Number.isFinite(capturedAt.getTime())) throw new Error("بيانات الموقع غير صالحة");
    if (latitude < 21 || latitude > 32 || longitude < 24 || longitude > 37 || accuracyM < 0 || accuracyM > 150) throw new Error("إحداثيات أو دقة GPS غير صالحة");
    if (Math.abs(Date.now() - capturedAt.getTime()) > 10 * 60 * 1000) throw new Error("بيانات GPS قديمة؛ أعد المحاولة");
    const managers = ["ADMIN", "SUPERVISOR", "EMPLOYEE", "WAREHOUSE_CHECKER"];
    return prisma.$transaction(async (tx: any) => {
      const trip = await tx.trip.findUnique({ where: { id } });
      if (!trip) throw new Error("الرحلة غير موجودة");
      if (!managers.includes(actor.role) && actor.id !== trip.driverId && actor.id !== trip.repId) throw new Error("لا تملك صلاحية تسجيل موقع هذه الرحلة");
      if (!["STARTED", "PAUSED"].includes(trip.status)) throw new Error("لا يمكن تتبع رحلة غير مبدوءة أو مغلقة");
      const existing = await tx.tripLocation.findUnique({ where: { clientId } });
      if (existing) return existing;
      const location = await tx.tripLocation.create({ data: { clientId, tripId: id, actorId: actor.id, latitude, longitude, accuracyM, capturedAt } });
      await tx.trip.update({ where: { id }, data: { lastGpsLat: latitude, lastGpsLng: longitude, lastGpsAccuracyM: accuracyM, lastGpsAt: new Date() } });
      return location;
    });
  },
};
