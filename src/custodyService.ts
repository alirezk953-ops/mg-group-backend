import prisma from "./prisma";

export interface CustodyActor {
  id: number;
  role: string;
  name?: string;
}

export interface IssueLoadItemInput {
  productId: number;
  quantity: number;
  priceType?: "RETAIL" | "WHOLESALE";
  serialNumbers?: string[];
}

export interface IssueLoadInput {
  tripId?: number | null;
  repId: number;
  maxValueLimit?: number | null;
  items: IssueLoadItemInput[];
}

export interface RepMovementInput {
  loadId: number;
  productId: number;
  movementType: "sale" | "return" | "damaged";
  quantity: number;
  unitId?: number | null;
  serialNumber?: string | null;
  executedPrice?: number | null;
  customerId?: number | null;
  gpsLat?: number | null;
  gpsLng?: number | null;
  gpsAccuracy?: number | null;
  notes?: string | null;
  /** معرّف مشترك لكل أصناف نفس فاتورة البيع */
  saleId?: string | null;
  approvalReason?: string | null;
  clientRequestId?: string | null;
}

export interface SaleInvoiceItemInput {
  loadId: number;
  productId: number;
  quantity: number;
  unitId?: number | null;
  executedPrice: number;
  approvalReason?: string | null;
  clientRequestId?: string | null;
}

export interface SaleInvoiceInput {
  items: SaleInvoiceItemInput[];
  customerName?: string | null;
  customerId?: number | null;
  gpsLat?: number | null;
  gpsLng?: number | null;
  gpsAccuracy?: number | null;
  notes?: string | null;
}

export interface SettleLoadActualItem {
  productId: number;
  actualReturnedQty: number;
  serialNumbersReturned?: string[];
}

const MAX_ALLOWED_GPS_DISTANCE_METERS = 500;
const PRICE_VARIANCE_TOLERANCE_RATIO = 0.05; // 5% سماحية قبل رفع Flag

function haversineDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const CustodyService = {
  /**
   * 1. صرف حمولة جديدة للمندوب داخل Transaction مع قفل المنتجات/الوحدات
   */
  async issueLoad(input: IssueLoadInput, actor: CustodyActor) {
    if (!input.repId || !Array.isArray(input.items) || input.items.length === 0) {
      throw new Error("يجب تحديد المندوب وإضافة صنف واحد على الأقل للحمولة");
    }

    return prisma.$transaction(async (tx: any) => {
      if (input.tripId !== undefined && input.tripId !== null) {
        if (!Number.isInteger(Number(input.tripId)) || Number(input.tripId) <= 0) {
          throw new Error("معرف الرحلة غير صالح");
        }
        const existingTripLoad = await tx.repLoad.findUnique({ where: { tripId: Number(input.tripId) } });
        if (existingTripLoad) return existingTripLoad;
        const trips: any[] = await tx.$queryRaw`
          SELECT * FROM "trips" WHERE "id" = ${Number(input.tripId)} FOR UPDATE
        `;
        const trip = trips[0];
        if (!trip) throw new Error("الرحلة المحددة غير موجودة");
        if (trip.rep_id !== input.repId) throw new Error("الحمولة لا تخص مندوب الرحلة");
        if (trip.status !== "LOADED") throw new Error("لا يمكن صرف الحمولة قبل اعتماد التحميل");
        const sheets: any[] = await tx.$queryRaw`
          SELECT "status" FROM "trip_loading_sheets" WHERE "trip_id" = ${Number(input.tripId)}
        `;
        if (sheets[0]?.status !== "APPROVED") throw new Error("ورقة تحميل الرحلة غير معتمدة");
      }
      // التحقق من وجود المندوب
      const rep = await tx.staff.findUnique({ where: { id: input.repId } });
      if (!rep) throw new Error("المندوب المحدد غير موجود");

      // السقف الحقيقي هو المخزن في إعدادات المندوب، وليس رقماً يرسله العميل.
      const hardCap = Number(rep.maxCustodyLimit || 0);
      if (!Number.isFinite(hardCap) || hardCap <= 0) {
        throw new Error("سقف العهدة غير مضبوط لهذا المندوب؛ اضبطه من إعدادات المندوب أولاً");
      }

      let totalValue = 0;
      const preparedItems: Array<{
        product: any;
        quantity: number;
        priceAtIssue: number;
        units: any[];
      }> = [];

      for (const item of input.items) {
        if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
          throw new Error("الكمية المصروفة يجب أن تكون رقماً صحيحاً أكبر من صفر");
        }

        // قفل صف المنتج أثناء الصرف
        const products: any[] = await tx.$queryRaw`
          SELECT * FROM "Product" WHERE "id" = ${item.productId} FOR UPDATE
        `;
        const product = products[0];
        if (!product) throw new Error(`الصنف رقم ${item.productId} غير موجود`);

        const priceAtIssue =
          item.priceType === "WHOLESALE" && product.wholesalePrice
            ? Number(product.wholesalePrice)
            : Number(product.price);

        const units: any[] = [];
        const serials = (item.serialNumbers || []).map((s) => s.trim()).filter(Boolean);

        if (product.requires_serial || serials.length > 0) {
          if (serials.length !== item.quantity) {
            throw new Error(
              `الصنف "${product.name}" يتطلب تحديد ${item.quantity} رقم تسلسلي (Serial Number)`
            );
          }
          const seen = new Set<string>();
          for (const sn of serials) {
            if (seen.has(sn)) throw new Error(`السيريال ${sn} مكرر في نفس الحمولة`);
            seen.add(sn);
            const existingUnits: any[] = await tx.$queryRaw`
              SELECT * FROM "product_units" WHERE "serial_number" = ${sn} FOR UPDATE
            `;
            const unit = existingUnits[0];
            if (!unit) {
              throw new Error(`السيريال ${sn} غير مسجل في المخزن ولا يمكن صرفه`);
            }
            if ((unit.productId ?? unit.product_id) !== product.id) {
              throw new Error(`السيريال ${sn} مسجل لصنف آخر`);
            }
            if (unit.status !== "in_stock") {
              throw new Error(`السيريال ${sn} غير متاح للصرف (حالته الحالية: ${unit.status})`);
            }
            if (unit.currentLoadId ?? unit.current_load_id) {
              throw new Error(`السيريال ${sn} مرتبط بحمولة أخرى ولا يمكن صرفه`);
            }
            units.push(unit);
          }
        }

        totalValue += item.quantity * priceAtIssue;
        preparedItems.push({ product, quantity: item.quantity, priceAtIssue, units });
      }

      const requestedLimit =
        input.maxValueLimit !== undefined && input.maxValueLimit !== null
          ? Number(input.maxValueLimit)
          : hardCap;
      const maxLimit =
        Number.isFinite(requestedLimit) && requestedLimit > 0
          ? Math.min(requestedLimit, hardCap)
          : hardCap;
      const exceedsLimit = totalValue > maxLimit;
      const initialStatus = exceedsLimit ? "pending_approval" : "open";

      // إنشاء الحمولة
      const load = await tx.repLoad.create({
        data: {
          ...(input.tripId !== undefined && input.tripId !== null ? { tripId: Number(input.tripId) } : {}),
          repId: input.repId,
          status: initialStatus,
          totalValue,
          maxValueLimit: maxLimit,
          issuedById: actor.id,
        },
      });

      // تحديث الوحدات وتسجيل حركات issue في custody_ledger (INSERT-only)
      for (const prep of preparedItems) {
        // خصم مخزون المصنع (warehouse) ذرياً مع منع السالب وعدم ترك الإجمالي غير متناسق
        const stockUpdate = await tx.product.updateMany({
          where: {
            id: prep.product.id,
            warehouseStock: { gte: prep.quantity },
            stock: { gte: prep.quantity },
          },
          data: {
            warehouseStock: { decrement: prep.quantity },
            stock: { decrement: prep.quantity },
          },
        });
        if (stockUpdate.count === 0) {
          throw new Error(
            `المخزون غير كافٍ للصنف "${prep.product.name}" في مخزن المصنع (المطلوب: ${prep.quantity})`
          );
        }

        if (prep.units.length > 0) {
          for (const unit of prep.units) {
            await tx.productUnit.update({
              where: { id: unit.id },
              data: {
                status: "pending_custody",
                currentRepId: input.repId,
                currentLoadId: load.id,
              },
            });

            await tx.custodyLedger.create({
              data: {
                loadId: load.id,
                repId: input.repId,
                productId: prep.product.id,
                unitId: unit.id,
                movementType: "issue",
                quantity: 1,
                priceAtIssue: prep.priceAtIssue,
                createdById: actor.id,
              },
            });
          }
        } else {
          await tx.custodyLedger.create({
            data: {
              loadId: load.id,
              repId: input.repId,
              productId: prep.product.id,
              unitId: null,
              movementType: "issue",
              quantity: prep.quantity,
              priceAtIssue: prep.priceAtIssue,
              createdById: actor.id,
            },
          });
        }
      }

      await tx.custodyAuditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: exceedsLimit ? "LOAD_ISSUED_PENDING_APPROVAL" : "LOAD_ISSUED",
          entityType: "rep_loads",
          entityId: load.id,
          beforeData: null,
          afterData: {
            repId: input.repId,
            status: initialStatus,
            totalValue,
            maxValueLimit: maxLimit,
            itemsCount: preparedItems.length,
          },
        },
      });

      return load;
    });
  },

  /**
   * 2. اعتماد إداري لحمولة تجاوزت الحد الأقصى (pending_approval -> open)
   */
  async approveLoad(loadId: number, actor: CustodyActor) {
    return prisma.$transaction(async (tx: any) => {
      const loads: any[] = await tx.$queryRaw`
        SELECT * FROM "rep_loads" WHERE "id" = ${loadId} FOR UPDATE
      `;
      const load = loads[0];
      if (!load) throw new Error("الحمولة غير موجودة");
      if (load.status !== "pending_approval") {
        throw new Error(`لا يمكن اعتماد حمولة بحالة (${load.status})`);
      }

      const updated = await tx.repLoad.update({
        where: { id: loadId },
        data: { status: "open" },
      });

      await tx.custodyAuditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: "LOAD_APPROVED",
          entityType: "rep_loads",
          entityId: loadId,
          beforeData: { status: load.status },
          afterData: { status: "open" },
        },
      });

      return updated;
    });
  },

  /**
   * 3. تأكيد استلام المندوب للحمولة (open -> confirmed)
   */
  async confirmLoadByRep(loadId: number, repId: number, actor: CustodyActor) {
    return prisma.$transaction(async (tx: any) => {
      const loads: any[] = await tx.$queryRaw`
        SELECT * FROM "rep_loads" WHERE "id" = ${loadId} FOR UPDATE
      `;
      const load = loads[0];
      if (!load) throw new Error("الحمولة غير موجودة");
      if (load.rep_id !== repId && actor.role !== "ADMIN") {
        throw new Error("هذه الحمولة لا تخص حسابك");
      }
      if (load.status !== "open") {
        throw new Error(
          load.status === "pending_approval"
            ? "الحمولة بانتظار الاعتماد الإداري أولاً"
            : `لا يمكن تأكيد حمولة بحالة (${load.status})`
        );
      }

      const now = new Date();
      const updated = await tx.repLoad.update({
        where: { id: loadId },
        data: {
          status: "confirmed",
          confirmedByRepAt: now,
        },
      });

      await tx.productUnit.updateMany({
        where: {
          currentLoadId: loadId,
          status: "pending_custody",
        },
        data: { status: "with_rep" },
      });

      await tx.custodyAuditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: "LOAD_CONFIRMED_BY_REP",
          entityType: "rep_loads",
          entityId: loadId,
          beforeData: { status: load.status },
          afterData: { status: "confirmed", confirmedByRepAt: now.toISOString() },
        },
      });

      return updated;
    });
  },

  /** تأكيد استلام السواق للحمولة المسندة إلى نفس الرحلة. */
  async confirmLoadByDriver(loadId: number, driverId: number, actor: CustodyActor) {
    return prisma.$transaction(async (tx: any) => {
      const loads: any[] = await tx.$queryRaw`
        SELECT * FROM "rep_loads" WHERE "id" = ${loadId} FOR UPDATE
      `;
      const load = loads[0];
      if (!load) throw new Error("الحمولة غير موجودة");
      if (!load.trip_id) throw new Error("هذه الحمولة غير مرتبطة برحلة");
      const trips: any[] = await tx.$queryRaw`
        SELECT * FROM "trips" WHERE "id" = ${load.trip_id} FOR UPDATE
      `;
      const trip = trips[0];
      if (!trip) throw new Error("رحلة الحمولة غير موجودة");
      if (trip.driver_id !== driverId && actor.role !== "ADMIN" && actor.role !== "SUPERVISOR") {
        throw new Error("هذه الحمولة ليست مسندة إلى رحلتك");
      }
      if (!["open", "confirmed"].includes(load.status)) {
        throw new Error(`لا يمكن تأكيد حمولة بحالة (${load.status})`);
      }
      if (load.confirmed_by_driver_at) return load;

      const now = new Date();
      const updated = await tx.repLoad.update({
        where: { id: loadId },
        data: { confirmedByDriverId: driverId, confirmedByDriverAt: now },
      });
      await tx.custodyAuditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: "LOAD_CONFIRMED_BY_DRIVER",
          entityType: "rep_loads",
          entityId: loadId,
          beforeData: { confirmedByDriverAt: load.confirmed_by_driver_at },
          afterData: { confirmedByDriverId: driverId, confirmedByDriverAt: now.toISOString() },
        },
      });
      return updated;
    });
  },

  /**
   * 4. قراءة عهدة المندوب الحالية (الحمولات المؤكدة المفتوحة فقط + الحمولات المعلقة للاستلام)
   *    - لا يُرجع سعر التكلفة (costPrice)
   *    - يحسب الرصيد المتبقي ديناميكياً من custody_ledger
   */
  async getRepMyCustody(repId: number) {
    const [repConfig, allSalesRows, approvedHandoverAgg, pendingHandoverAgg] = await Promise.all([
      prisma.staff.findUnique({ where: { id: repId }, select: { maxCustodyLimit: true } }),
      prisma.custodyLedger.findMany({
        where: { repId, movementType: "sale" },
        select: { quantity: true, executedPrice: true, priceAtIssue: true },
      }),
      prisma.cashHandover.aggregate({
        where: { repId, status: "APPROVED" },
        _sum: { amount: true },
      }),
      prisma.cashHandover.aggregate({
        where: { repId, status: "PENDING_REVIEW" },
        _sum: { amount: true },
      }),
    ]);
    const allTimeSalesCash = allSalesRows.reduce(
      (sum, row) => sum + row.quantity * Number(row.executedPrice ?? row.priceAtIssue ?? 0),
      0
    );
    const handedOver = Number(approvedHandoverAgg._sum.amount || 0);
    const pendingHandoverAmount = Number(pendingHandoverAgg._sum.amount || 0);

    // حمولات بانتظار تأكيد المندوب (open)
    const pendingConfirmLoads = await prisma.repLoad.findMany({
      where: { repId, status: "open" },
      include: {
        ledgerEntries: {
          where: { movementType: "issue" },
          include: {
            product: {
              select: { id: true, name: true, category: true, requiresSerial: true, imageUrl: true },
            },
            unit: {
              select: { id: true, serialNumber: true, status: true },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    // الحمولات المؤكدة المفتوحة فقط
    const confirmedLoads = await prisma.repLoad.findMany({
      where: { repId, status: "confirmed" },
      include: {
        ledgerEntries: {
          include: {
            product: {
              select: {
                id: true,
                name: true,
                category: true,
                requiresSerial: true,
                imageUrl: true,
                warrantyMonths: true,
              },
            },
            unit: {
              select: { id: true, serialNumber: true, status: true },
            },
          },
          orderBy: { serverCreatedAt: "asc" },
        },
        units: {
          where: { status: "with_rep" },
          select: { id: true, productId: true, serialNumber: true, status: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    // تجميع الأصناف المتبقية ديناميكياً من custody_ledger
    const itemsMap = new Map<
      string,
      {
        loadId: number;
        productId: number;
        name: string;
        category: string;
        requiresSerial: boolean;
        imageUrl: string | null;
        priceAtIssue: number;
        issuedQty: number;
        soldQty: number;
        returnedQty: number;
        damagedQty: number;
        remainingQty: number;
        availableUnits: Array<{ id: number; serialNumber: string }>;
      }
    >();

    let totalIssuedValue = 0;
    let totalSalesCash = 0;
    let totalSoldCount = 0;
    let totalReturnedCount = 0;
    let totalDamagedCount = 0;
    const recentSales: Array<{
      ledgerId: number;
      loadId: number;
      productName: string;
      quantity: number;
      executedPrice: number;
      priceAtIssue: number;
      serialNumber?: string | null;
      serverCreatedAt: Date;
    }> = [];

    for (const load of confirmedLoads) {
      for (const entry of load.ledgerEntries) {
        const key = `${load.id}-${entry.productId}`;
        if (!itemsMap.has(key)) {
          itemsMap.set(key, {
            loadId: load.id,
            productId: entry.productId,
            name: entry.product.name,
            category: entry.product.category,
            requiresSerial: entry.product.requiresSerial,
            imageUrl: entry.product.imageUrl || null,
            priceAtIssue: Number(entry.priceAtIssue || 0),
            issuedQty: 0,
            soldQty: 0,
            returnedQty: 0,
            damagedQty: 0,
            remainingQty: 0,
            availableUnits: load.units
              .filter((u: any) => u.productId === entry.productId)
              .map((u: any) => ({ id: u.id, serialNumber: u.serialNumber })),
          });
        }

        const agg = itemsMap.get(key)!;
        if (entry.movementType === "issue") {
          agg.issuedQty += entry.quantity;
          agg.remainingQty += entry.quantity;
          totalIssuedValue += entry.quantity * Number(entry.priceAtIssue || 0);
        } else if (entry.movementType === "sale") {
          agg.soldQty += entry.quantity;
          agg.remainingQty -= entry.quantity;
          totalSoldCount += entry.quantity;
          const execPrice = Number(entry.executedPrice ?? entry.priceAtIssue ?? 0);
          totalSalesCash += entry.quantity * execPrice;
          recentSales.push({
            ledgerId: entry.id,
            loadId: load.id,
            productName: entry.product.name,
            quantity: entry.quantity,
            executedPrice: execPrice,
            priceAtIssue: Number(entry.priceAtIssue || 0),
            serialNumber: entry.unit?.serialNumber || null,
            serverCreatedAt: entry.serverCreatedAt,
          });
        } else if (entry.movementType === "return") {
          agg.returnedQty += entry.quantity;
          agg.remainingQty -= entry.quantity;
          totalReturnedCount += entry.quantity;
        } else if (entry.movementType === "damaged") {
          agg.damagedQty += entry.quantity;
          agg.remainingQty -= entry.quantity;
          totalDamagedCount += entry.quantity;
        } else if (entry.movementType === "adjustment_reversal") {
          agg.remainingQty += entry.quantity;
        }
      }
    }

    const items = Array.from(itemsMap.values()).filter((i) => i.remainingQty > 0);
    const categories = Array.from(new Set(items.map((i) => i.category)));

    return {
      pendingConfirmLoads: pendingConfirmLoads.map((l: any) => ({
        id: l.id,
        loadDate: l.loadDate,
        totalValue: l.totalValue,
        itemsCount: l.ledgerEntries.reduce((s: number, e: any) => s + e.quantity, 0),
        items: l.ledgerEntries.map((e: any) => ({
          productId: e.productId,
          name: e.product.name,
          quantity: e.quantity,
          priceAtIssue: e.priceAtIssue,
          serialNumber: e.unit?.serialNumber || null,
        })),
      })),
      confirmedLoads: confirmedLoads.map((l: any) => ({
        id: l.id,
        loadDate: l.loadDate,
        confirmedByRepAt: l.confirmedByRepAt,
        totalValue: l.totalValue,
      })),
      items,
      categories,
      summary: {
        totalIssuedValue,
        totalSalesCash,
        cashInHand: Math.max(0, allTimeSalesCash - handedOver),
        pendingHandoverAmount,
        maxCashLimit: Number(repConfig?.maxCustodyLimit ?? 0),
        totalSoldCount,
        totalReturnedCount,
        totalDamagedCount,
        totalRemainingQty: items.reduce((s, i) => s + i.remainingQty, 0),
      },
      recentSales: recentSales.reverse().slice(0, 20),
    };
  },
  /**
   * 5. تسجيل حركة بيع / مرتجع / تالف من المندوب داخل Transaction صارم
   */
  async recordRepMovement(input: RepMovementInput, repId: number, actor: CustodyActor) {
    if (!input.loadId || !input.productId) {
      throw new Error("يجب تحديد الحمولة والصنف");
    }
    if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
      throw new Error("الكمية يجب أن تكون رقماً صحيحاً أكبر من صفر");
    }
    if (!["sale", "return", "damaged"].includes(input.movementType)) {
      throw new Error("نوع الحركة غير صالح");
    }
    return prisma.$transaction(async (tx: any) =>
      recordMovementInTx(tx, input, repId, actor)
    );
  },

  /**
   * 5ب. فاتورة بيع واحدة بعدة أصناف: كل الأصناف تُكتب في نفس الـ Transaction
   * وتشترك في saleId واحد، فيطلع إثبات/QR واحد يغطي الفاتورة كلها.
   */
  async recordSaleInvoice(input: SaleInvoiceInput & { clientRequestId?: string | null; saleId?: string | null }, repId: number, actor: CustodyActor) {
    const items = input.items || [];
    if (items.length === 0) throw new Error("أضف صنفاً واحداً على الأقل للفاتورة");
    if (items.length > 20) throw new Error("الحد الأقصى 20 صنفاً في الفاتورة الواحدة");

    const requestedSaleId = String((input as any).saleId || (input as any).clientRequestId || "").trim();
    const saleId = requestedSaleId || `INV-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    if (requestedSaleId) {
      const existing = await prisma.custodyLedger.findMany({ where: { saleId: requestedSaleId, repId, movementType: "sale" }, orderBy: { id: "asc" } });
      if (existing.length > 0) {
        return {
          saleId: requestedSaleId,
          entries: existing,
          total: existing.reduce((sum: number, e: any) => sum + Number(e.executedPrice ?? 0) * Number(e.quantity ?? 0), 0),
          idempotent: true,
        };
      }
    }

    const entries = await prisma.$transaction(async (tx: any) => {
      const created: any[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const entry = await recordMovementInTx(
          tx,
          {
            loadId: item.loadId,
            productId: item.productId,
            movementType: "sale",
            quantity: item.quantity,
            unitId: item.unitId ?? null,
            executedPrice: item.executedPrice,
            customerId: input.customerId ?? null,
            gpsLat: input.gpsLat ?? null,
            gpsLng: input.gpsLng ?? null,
            gpsAccuracy: input.gpsAccuracy ?? null,
            notes: input.notes ?? null,
            saleId,
            approvalReason: item.approvalReason ?? null,
            clientRequestId: (item as any).clientRequestId ?? (requestedSaleId ? `${requestedSaleId}:${i}:${item.productId}` : null),
          },
          repId,
          actor
        );
        created.push(entry.entry);
      }
      return created;
    });

    return {
      saleId,
      entries,
      total: entries.reduce(
        (sum, e) => sum + Number(e.executedPrice ?? 0) * Number(e.quantity ?? 0),
        0
      ),
    };
  },

  /**
   * 9. إثبات فاتورة بيع كاملة بعدة أصناف (QR واحد)
   */
  async getSaleProof(saleId: string) {
    const entries = await prisma.custodyLedger.findMany({
      where: { saleId, movementType: "sale" },
      include: {
        product: { select: { name: true, category: true, warrantyMonths: true } },
        rep: { select: { name: true } },
        unit: { select: { serialNumber: true } },
      },
      orderBy: { id: "asc" },
    });
    if (entries.length === 0) return null;
    return {
      saleId,
      proofId: entries[0].id,
      loadId: entries[0].loadId,
      repName: entries[0].rep.name,
      serverCreatedAt: entries[0].serverCreatedAt,
      items: entries.map((e) => ({
        proofId: e.id,
        productName: e.product.name,
        category: e.product.category,
        warrantyMonths: e.product.warrantyMonths,
        quantity: e.quantity,
        officialPrice: e.priceAtIssue,
        executedPrice: e.executedPrice,
        serialNumber: e.unit?.serialNumber || null,
      })),
      total: entries.reduce(
        (sum, e) => sum + Number(e.executedPrice ?? 0) * Number(e.quantity ?? 0),
        0
      ),
    };
  },


  /**
   * 6. تسوية الحمولة وإغلاقها بواسطة أمين المخزن / الإدارة
   */
  async settleLoad(
    loadId: number,
    actualItems: SettleLoadActualItem[],
    actor: CustodyActor
  ) {
    return prisma.$transaction(async (tx: any) => {
      const loads: any[] = await tx.$queryRaw`
        SELECT * FROM "rep_loads" WHERE "id" = ${loadId} FOR UPDATE
      `;
      const load = loads[0];
      if (!load) throw new Error("الحمولة غير موجودة");
      if (load.status !== "confirmed") {
        throw new Error(`لا يمكن تسوية حمولة بحالة (${load.status})؛ يجب أن تكون مؤكدة أولاً`);
      }

      const entries = await tx.custodyLedger.findMany({
        where: { loadId },
        include: { product: { select: { id: true, name: true } } },
      });

      const summaryMap = new Map<
        number,
        {
          productId: number;
          name: string;
          issued: number;
          sold: number;
          returned: number;
          damaged: number;
          priceAtIssue: number;
        }
      >();

      for (const e of entries) {
        if (!summaryMap.has(e.productId)) {
          summaryMap.set(e.productId, {
            productId: e.productId,
            name: e.product.name,
            issued: 0,
            sold: 0,
            returned: 0,
            damaged: 0,
            priceAtIssue: Number(e.priceAtIssue || 0),
          });
        }
        const row = summaryMap.get(e.productId)!;
        if (e.movementType === "issue") row.issued += e.quantity;
        else if (e.movementType === "sale") row.sold += e.quantity;
        else if (e.movementType === "return") row.returned += e.quantity;
        else if (e.movementType === "damaged") row.damaged += e.quantity;
      }

      const actualMap = new Map<number, SettleLoadActualItem>();
      for (const item of actualItems || []) {
        actualMap.set(item.productId, item);
      }

      const shortages: Array<{ productId: number; name: string; expected: number; actual: number; shortage: number; value: number }> = [];

      for (const [productId, row] of summaryMap.entries()) {
        // "returned" هنا = مرتجع عميل للمندوب أثناء العهدة (ما زال مع المندوب ولم يعد للمخزن بعد).
        // لذلك الكمية التي يجب أن تعود فعلياً للمخزن = المصروف - المباع - التالف.
        const shouldReturnToWarehouse = Math.max(0, row.issued - row.sold - row.damaged);
        const expectedRemaining = shouldReturnToWarehouse;
        const actualObj = actualMap.get(productId);
        const actualReturned = actualObj ? Number(actualObj.actualReturnedQty) : expectedRemaining;

        if (actualReturned < expectedRemaining) {
          const shortageQty = expectedRemaining - actualReturned;
          shortages.push({
            productId,
            name: row.name,
            expected: expectedRemaining,
            actual: actualReturned,
            shortage: shortageQty,
            value: shortageQty * row.priceAtIssue,
          });

          // تسجيل العجز في custody_ledger كـ adjustment_reversal سالب
          await tx.custodyLedger.create({
            data: {
              loadId,
              repId: load.rep_id,
              productId,
              unitId: null,
              movementType: "adjustment_reversal",
              quantity: -shortageQty,
              priceAtIssue: row.priceAtIssue,
              flags: {
                alerts: ["SETTLEMENT_SHORTAGE"],
                expectedRemaining,
                actualReturned,
                shortageQty,
              },
              createdById: actor.id,
            },
          });
        }

        // إعادة الكمية المرتجعة فعلياً إلى مخزن المصنع (تعويض خصم الصرف عند الإصدار)
        const actualReturnedToWarehouse = Math.max(0, Math.min(actualReturned, expectedRemaining));
        if (actualReturnedToWarehouse > 0) {
          await tx.product.update({
            where: { id: productId },
            data: {
              warehouseStock: { increment: actualReturnedToWarehouse },
              stock: { increment: actualReturnedToWarehouse },
            },
          });
        }

        // إرجاع الكمية المرتجعة فعلياً للوحدات السيريالية إلى in_stock
        if (actualObj?.serialNumbersReturned?.length) {
          await tx.productUnit.updateMany({
            where: {
              currentLoadId: loadId,
              serialNumber: { in: actualObj.serialNumbersReturned },
              status: { in: ["with_rep", "returned"] },
            },
            data: {
              status: "in_stock",
              currentRepId: null,
              currentLoadId: null,
            },
          });
        }
      }

      // أي وحدات متبقية في هذه الحمولة بحالة with_rep أو returned لم تُرجع تعود للمخزن أو تتحول تالف لو فيها عجز
      await tx.productUnit.updateMany({
        where: {
          currentLoadId: loadId,
          status: "returned",
        },
        data: {
          status: "in_stock",
          currentRepId: null,
          currentLoadId: null,
        },
      });

      const now = new Date();
      const settled = await tx.repLoad.update({
        where: { id: loadId },
        data: {
          status: "settled",
          settledByWarehouseAt: now,
        },
      });

      await tx.custodyAuditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: shortages.length > 0 ? "LOAD_SETTLED_WITH_SHORTAGE" : "LOAD_SETTLED",
          entityType: "rep_loads",
          entityId: loadId,
          beforeData: { status: load.status },
          afterData: {
            status: "settled",
            settledByWarehouseAt: now.toISOString(),
            shortages,
          },
        },
      });

      return { load: settled, shortages };
    });
  },

  /**
   * 7. ملخص المخاطر والتنبيهات للإدارة
   */
  async getDashboardMetrics() {
    const [activeLoads, pendingApprovalLoads, ledgerRows, recentAudit] = await Promise.all([
      prisma.repLoad.findMany({
        where: { status: { in: ["open", "confirmed"] } },
        include: {
          rep: { select: { id: true, name: true, phone: true } },
          ledgerEntries: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      prisma.repLoad.findMany({
        where: { status: "pending_approval" },
        include: { rep: { select: { id: true, name: true } } },
        orderBy: { createdAt: "desc" },
      }),
      prisma.custodyLedger.findMany({
        orderBy: { serverCreatedAt: "desc" },
        take: 250,
        include: {
          rep: { select: { id: true, name: true } },
          product: { select: { id: true, name: true } },
          unit: { select: { id: true, serialNumber: true } },
        },
      }),
      prisma.custodyAuditLog.findMany({
        orderBy: { serverCreatedAt: "desc" },
        take: 40,
      }),
    ]);

    let openCustodyValue = 0;
    let cashDueFromReps = 0;

    for (const load of activeLoads) {
      const entries = load.ledgerEntries || [];
      let remainingVal = 0;
      for (const e of entries) {
        const p = Number(e.priceAtIssue || 0);
        if (e.movementType === "issue") remainingVal += e.quantity * p;
        else if (e.movementType === "sale") {
          remainingVal -= e.quantity * p;
          cashDueFromReps += e.quantity * Number(e.executedPrice ?? p);
        } else if (["return", "damaged"].includes(e.movementType)) {
          remainingVal -= e.quantity * p;
        }
      }
      openCustodyValue += Math.max(0, remainingVal);
    }

    const flaggedMovements = ledgerRows.filter((r: any) => {
      const alerts = r.flags?.alerts;
      return Array.isArray(alerts) && alerts.length > 0;
    });

    const settlementShortages = ledgerRows.filter(
      (r: any) => r.movementType === "adjustment_reversal" && r.quantity < 0
    );

    const totalShortageValue = settlementShortages.reduce(
      (sum: number, s: any) => sum + Math.abs(s.quantity) * Number(s.priceAtIssue || 0),
      0
    );

    return {
      openCustodyValue: Math.round(openCustodyValue),
      cashDueFromReps: Math.round(cashDueFromReps),
      flaggedCount: flaggedMovements.length,
      shortageCount: settlementShortages.length,
      totalShortageValue: Math.round(totalShortageValue),
      activeLoadsCount: activeLoads.length,
      pendingApprovalCount: pendingApprovalLoads.length,
      pendingApprovalLoads,
      activeLoads: activeLoads.map((l: any) => ({
        id: l.id,
        repId: l.repId,
        repName: l.rep?.name,
        status: l.status,
        totalValue: l.totalValue,
        maxValueLimit: l.maxValueLimit,
        loadDate: l.loadDate,
        confirmedByRepAt: l.confirmedByRepAt,
      })),
      flaggedMovements: flaggedMovements.slice(0, 30),
      recentAudit,
    };
  },

  /**
   * 8. صفحة إثبات البيع للعميل بدون واتساب (QR Proof of Sale)
   */
  async getProofOfSale(ledgerId: number) {
    const entry = await prisma.custodyLedger.findUnique({
      where: { id: ledgerId },
      include: {
        product: { select: { name: true, category: true, warrantyMonths: true } },
        rep: { select: { name: true } },
        unit: { select: { serialNumber: true } },
      },
    });
    if (!entry || entry.movementType !== "sale") return null;

    return {
      proofId: entry.id,
      loadId: entry.loadId,
      productName: entry.product.name,
      category: entry.product.category,
      warrantyMonths: entry.product.warrantyMonths,
      quantity: entry.quantity,
      officialPrice: entry.priceAtIssue,
      executedPrice: entry.executedPrice,
      serialNumber: entry.unit?.serialNumber || null,
      repName: entry.rep.name,
      serverCreatedAt: entry.serverCreatedAt,
    };
  },
};

/**
 * كتابة حركة واحدة داخل Transaction ممرّرة — تُستخدم للحركة المنفردة وللفاتورة متعددة الأصناف.
 */
async function recordMovementInTx(tx: any, input: RepMovementInput, repId: number, actor: CustodyActor) {
  const clientRequestId = String((input as any).clientRequestId || "").trim() || null;
  if (clientRequestId) {
    const existing = await tx.custodyLedger.findUnique({ where: { clientRequestId } });
    if (existing) {
      return { entry: existing, flags: (existing as any).flags?.alerts || [], gpsDistanceMeters: null, idempotent: true };
    }
  }
  const loads: any[] = await tx.$queryRaw`
    SELECT * FROM "rep_loads" WHERE "id" = ${input.loadId} FOR UPDATE
  `;
  const load = loads[0];
  if (!load) throw new Error("الحمولة غير موجودة");
  if (load.rep_id !== repId && actor.role !== "ADMIN") {
    throw new Error("لا تملك صلاحية التسجيل على هذه الحمولة");
  }
  if (load.status !== "confirmed") {
    throw new Error("الحمولة غير مؤكدة أو تم إغلاقها بالفعل");
  }

  if (input.movementType === "sale") {
    const [repConfig, saleRows, handoverAgg] = await Promise.all([
      tx.staff.findUnique({ where: { id: repId }, select: { maxCustodyLimit: true } }),
      tx.custodyLedger.findMany({
        where: { repId, movementType: "sale" },
        select: { quantity: true, executedPrice: true, priceAtIssue: true },
      }),
      tx.cashHandover.aggregate({ where: { repId, status: "APPROVED" }, _sum: { amount: true } }),
    ]);
    const cashInHand = Math.max(
      0,
      saleRows.reduce(
        (sum, row) => sum + row.quantity * Number(row.executedPrice ?? row.priceAtIssue ?? 0),
        0
      ) - Number(handoverAgg._sum.amount || 0)
    );
    const saleValue = input.quantity * Number(input.executedPrice ?? 0);
    const limit = Number(repConfig?.maxCustodyLimit ?? 0);
    if (cashInHand + saleValue > limit) {
      throw new Error(
        `قفل أمني: سقف الكاش ${limit.toLocaleString("ar-EG")} ج.م — الكاش الحالي ${cashInHand.toLocaleString("ar-EG")} ج.م. وردّ الكاش أولاً.`
      );
    }
  }

  const product = await tx.product.findUnique({ where: { id: input.productId } });
  if (!product) throw new Error("الصنف غير موجود");

  const ledgerRows = await tx.custodyLedger.findMany({
    where: { loadId: input.loadId, productId: input.productId },
  });
  let issuedQty = 0;
  let deductedQty = 0;
  let priceAtIssue: number | null = null;
  for (const row of ledgerRows) {
    if (row.movementType === "issue") {
      issuedQty += row.quantity;
      if (row.priceAtIssue !== null) priceAtIssue = Number(row.priceAtIssue);
    } else if (["sale", "return", "damaged", "transfer"].includes(row.movementType)) {
      deductedQty += row.quantity;
    } else if (row.movementType === "adjustment_reversal") {
      issuedQty += row.quantity;
    }
  }
  const remaining = issuedQty - deductedQty;
  if (remaining < input.quantity) {
    throw new Error(`الرصيد المتاح في حمولتك للصنف "${product.name}" هو (${remaining}) فقط`);
  }

  let lockedUnit: any = null;
  if (product.requiresSerial || input.unitId || input.serialNumber) {
    if (input.quantity !== 1) {
      throw new Error("الأصناف السيريالية يجب تسجيلها قطعة بقطعة (الكمية = 1)");
    }
    let unitRows: any[] = [];
    if (input.unitId) {
      unitRows = await tx.$queryRaw`
        SELECT * FROM "product_units" WHERE "id" = ${input.unitId} FOR UPDATE
      `;
    } else if (input.serialNumber) {
      unitRows = await tx.$queryRaw`
        SELECT * FROM "product_units" WHERE "serial_number" = ${input.serialNumber.trim()} FOR UPDATE
      `;
    }
    lockedUnit = unitRows[0];
    if (!lockedUnit) throw new Error("الوحدة السيريالية غير موجودة");
    if (lockedUnit.current_load_id !== input.loadId || lockedUnit.status !== "with_rep") {
      throw new Error("هذا السيريال غير متاح في حمولتك المفتوحة (ربما تم بيعه مسبقاً)");
    }
    const nextUnitStatus =
      input.movementType === "sale" ? "sold" : input.movementType === "return" ? "returned" : "damaged";
    await tx.productUnit.update({
      where: { id: lockedUnit.id },
      data: { status: nextUnitStatus },
    });
  }

  const flags: string[] = [];
  let executedPrice: number | null =
    input.executedPrice !== undefined && input.executedPrice !== null
      ? Number(input.executedPrice)
      : null;
  let priceVariance: number | null = null;
  let priceExceptionApproved = false;
  if (input.movementType === "sale") {
    if (executedPrice === null || !Number.isFinite(executedPrice) || executedPrice <= 0) {
      throw new Error("يرجى إدخال سعر بيع فعلي صحيح أكبر من صفر");
    }
    if (priceAtIssue !== null) {
      priceVariance = Number((executedPrice - priceAtIssue).toFixed(2));
      const allowedDiff = Math.max(1, priceAtIssue * PRICE_VARIANCE_TOLERANCE_RATIO);
      const minAllowed = Number((priceAtIssue - allowedDiff).toFixed(2));
      if (executedPrice < minAllowed) {
        const approverRole = String(actor.role || "");
        const reason = String(input.approvalReason || "").trim();
        const canApprove = approverRole === "ADMIN" || approverRole === "EMPLOYEE";
        if (!canApprove || !reason) {
          throw new Error(
            "السعر أقل من الحد الأدنى المسموح لهذا الصنف. يلزم موافقة مشرف/إدارة صريحة مع سبب موثق قبل التسجيل."
          );
        }
        priceExceptionApproved = true;
        flags.push("PRICE_BELOW_MIN_APPROVED");
        await tx.custodyAuditLog.create({
          data: {
            actorId: actor.id,
            actorRole: actor.role,
            action: "SALE_PRICE_BELOW_MIN_APPROVED",
            entityType: "product",
            entityId: input.productId,
            beforeData: { priceAtIssue, minAllowed },
            afterData: {
              executedPrice,
              priceVariance,
              loadId: input.loadId,
              repId,
              quantity: input.quantity,
              reason,
            },
          },
        });
      } else if (priceVariance > allowedDiff) {
        flags.push("PRICE_VARIANCE_ABOVE");
      }
    }
  }

  let gpsDistanceMeters: number | null = null;
  if (
    typeof input.gpsLat === "number" &&
    typeof input.gpsLng === "number" &&
    Number.isFinite(input.gpsLat) &&
    Number.isFinite(input.gpsLng)
  ) {
    if (input.customerId) {
      const customer = await tx.user.findUnique({ where: { id: input.customerId } });
      if (customer?.latitude && customer?.longitude) {
        gpsDistanceMeters = Math.round(
          haversineDistanceMeters(input.gpsLat, input.gpsLng, customer.latitude, customer.longitude)
        );
        if (gpsDistanceMeters > MAX_ALLOWED_GPS_DISTANCE_METERS) flags.push("GPS_DISTANCE_EXCEEDED");
      }
    }
  } else {
    flags.push("GPS_MISSING");
  }

  const flagsPayload =
    flags.length > 0
      ? { alerts: flags, gpsDistanceMeters, customerId: input.customerId || null, notes: input.notes || null }
      : input.notes
        ? { alerts: [], notes: input.notes }
        : null;

  let entry;
  try {
    entry = await tx.custodyLedger.create({
      data: {
        loadId: input.loadId,
        repId,
        productId: input.productId,
        unitId: lockedUnit ? lockedUnit.id : null,
        movementType: input.movementType,
        quantity: input.quantity,
        priceAtIssue,
        executedPrice,
        priceVariance,
        gpsLat: input.gpsLat ?? null,
        gpsLng: input.gpsLng ?? null,
        gpsAccuracy: input.gpsAccuracy ?? null,
        flags: flagsPayload,
        saleId: input.saleId ?? null,
        clientRequestId,
        createdById: actor.id,
      },
    });
  } catch (e: any) {
    if (e?.code === "P2002" && clientRequestId) {
      const existing = await tx.custodyLedger.findUnique({ where: { clientRequestId } });
      if (existing) return { entry: existing, flags: (existing as any).flags?.alerts || [], gpsDistanceMeters: null, idempotent: true };
    }
    throw e;
  }

  if (flags.length > 0 || input.movementType === "damaged") {
    await tx.custodyAuditLog.create({
      data: {
        actorId: actor.id,
        actorRole: actor.role,
        action: flags.length > 0 ? "MOVEMENT_FLAGGED" : "MOVEMENT_DAMAGED",
        entityType: "custody_ledger",
        entityId: entry.id,
        beforeData: null,
        afterData: {
          loadId: input.loadId,
          productId: input.productId,
          movementType: input.movementType,
          priceAtIssue,
          executedPrice,
          priceVariance,
          flags,
          gpsDistanceMeters,
        },
      },
    });
  }

  return { entry, flags, gpsDistanceMeters };
}
