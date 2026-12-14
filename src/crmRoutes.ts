import { Prisma } from "@prisma/client";
import { Router, type Request, type Response } from "express";
import prisma from "./prisma";
import { authMiddleware, requireRole } from "./authMiddleware";

const crmRouter: ReturnType<typeof Router> = Router();
// Role split (03-P): read is wider; writes are scoped. Offer/pricing changes are restricted further.
const READ_ROLES = ["ADMIN", "EMPLOYEE", "SUPERVISOR", "SUPPORT", "SALES_REP"] as const;
const WRITE_ROLES = ["ADMIN", "EMPLOYEE", "SUPERVISOR", "SUPPORT", "SALES_REP"] as const; // keep existing no-break for merchant/status notes
const OFFER_MANAGE_ROLES = ["ADMIN", "EMPLOYEE", "SUPERVISOR"] as const; // original/discount/final control
const workspaceId = 1;
const statuses = new Set(["جديد", "تم الاتصال", "مهتم", "متابعة", "تم التعاقد/طلب عرض", "غير مهتم"]);

crmRouter.use(authMiddleware);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readText(value: unknown, field: string, maxLength: number, required = false): string {
  if (value === undefined || value === null) {
    if (required) throw new Error(`حقل ${field} مطلوب`);
    return "";
  }
  if (typeof value !== "string") throw new Error(`قيمة ${field} غير صالحة`);
  const clean = value.trim();
  if (required && !clean) throw new Error(`حقل ${field} مطلوب`);
  if (clean.length > maxLength) throw new Error(`حقل ${field} أطول من المسموح`);
  return clean;
}

function readId(value: unknown, field: string): number {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error(`معرّف ${field} غير صالح`);
  return id;
}

function readNumber(value: unknown, field: string, max = 1_000_000_000): number {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > max) throw new Error(`قيمة ${field} غير صالحة`);
  return number;
}

function normalizeWorkspace(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("بيانات CRM غير صالحة");
  const merchantRows = value.merchants ?? [];
  const offerRows = value.offers ?? [];
  const rawRegions = value.regions ?? {};
  if (!Array.isArray(merchantRows) || merchantRows.length > 10000) throw new Error("عدد سجلات التجار غير صالح");
  if (!Array.isArray(offerRows) || offerRows.length > 2000) throw new Error("عدد العروض غير صالح");
  if (!isRecord(rawRegions) || Object.keys(rawRegions).length > 1000) throw new Error("بيانات المناطق غير صالحة");

  const merchants = merchantRows.map((item) => {
    if (!isRecord(item)) throw new Error("أحد سجلات التجار غير صالح");
    const status = readText(item.status, "الحالة", 80, true);
    if (!statuses.has(status)) throw new Error("حالة أحد التجار غير معروفة");
    const phone = readText(item.phone, "الهاتف", 100, true);
    const phonesRaw = Array.isArray(item.phones) ? item.phones : [phone];
    if (phonesRaw.length > 20) throw new Error("عدد أرقام الهاتف غير صالح");
    const phones = phonesRaw.map((phoneValue) => readText(phoneValue, "الهاتف", 100)).filter(Boolean);
    const historyRaw = item.history ?? [];
    if (!Array.isArray(historyRaw) || historyRaw.length > 1000) throw new Error("سجل مكالمات أحد التجار غير صالح");
    const history = historyRaw.map((entry) => {
      if (!isRecord(entry)) throw new Error("إحدى المكالمات غير صالحة");
      return {
        date: readText(entry.date, "تاريخ المكالمة", 120, true),
        result: readText(entry.result, "نتيجة المكالمة", 80, true),
        note: readText(entry.note, "ملاحظات المكالمة", 5000),
      };
    });
    return {
      id: readId(item.id, "التاجر"),
      company: readText(item.company, "الشركة", 200, true),
      contact: readText(item.contact, "المسؤول", 200),
      phone,
      phones: phones.length ? phones : [phone],
      governorate: readText(item.governorate, "المحافظة", 120),
      area: readText(item.area, "المنطقة", 160),
      address: readText(item.address, "العنوان", 1000),
      status,
      last: readText(item.last, "آخر تواصل", 120),
      next: readText(item.next, "موعد المتابعة", 40),
      interest: readText(item.interest, "الاهتمام", 1000),
      notes: readText(item.notes, "الملاحظات", 5000),
      history,
    };
  });

  const offers = offerRows.map((item) => {
    if (!isRecord(item)) throw new Error("سجل العرض غير صالح");
    if (typeof item.active !== "boolean") throw new Error("حالة تفعيل العرض غير صالحة");
    const original = readNumber(item.original, "السعر الأصلي");
    const discount = readNumber(item.discount, "الخصم", 100);
    const final = readNumber(item.final, "السعر النهائي");
    if (discount < 0 || discount > 100) throw new Error("نسبة الخصم يجب أن تكون بين 0 و100");
    const expectedFinal = Math.max(0, original * (1 - discount / 100));
    // allow small rounding tolerance
    if (Math.abs(final - expectedFinal) > 0.05) {
      throw new Error(`السعر النهائي لا يطابق السعر الأصلي والخصم (المتوقع ${expectedFinal.toFixed(2)})`);
    }
    return {
      id: readId(item.id, "العرض"),
      name: readText(item.name, "اسم العرض", 200, true),
      original,
      discount,
      final: Number(expectedFinal.toFixed(2)),
      quantity: readText(item.quantity, "الكمية", 200),
      notes: readText(item.notes, "شروط العرض", 2000),
      active: item.active,
    };
  });

  const regions: Record<string, string[]> = {};
  for (const [governorate, rawAreas] of Object.entries(rawRegions)) {
    const cleanGovernorate = readText(governorate, "المحافظة", 120, true);
    if (!Array.isArray(rawAreas) || rawAreas.length > 1000) throw new Error("قائمة المناطق غير صالحة");
    regions[cleanGovernorate] = Array.from(new Set(rawAreas.map((area) => readText(area, "المنطقة", 160)).filter(Boolean)));
  }

  return { merchants, offers, regions };
}

function sendConflict(res: Response) {
  return res.status(409).json({ error: "تغيرت بيانات CRM من جلسة أخرى. أعد تحميل القسم قبل الحفظ لتجنب استبدال التحديثات." });
}

crmRouter.get("/workspace", async (_req: Request, res: Response) => {
  try {
    const record = await prisma.crmWorkspace.findUnique({ where: { id: workspaceId } });
    res.json({
      workspace: record?.payload ?? { merchants: [], offers: [], regions: {} },
      revision: record?.revision ?? 0,
      updatedAt: record?.updatedAt ?? null,
    });
  } catch (error) {
    console.error("CRM read error:", error);
    res.status(500).json({ error: "تعذر تحميل بيانات CRM من قاعدة البيانات" });
  }
});

crmRouter.put("/workspace", async (req: Request, res: Response) => {
  const expectedRevision = Number(req.body?.expectedRevision);
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) {
    return res.status(400).json({ error: "رقم إصدار بيانات CRM غير صالح" });
  }

  let payload: Record<string, unknown>;
  try {
    payload = normalizeWorkspace(req.body?.workspace);
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "بيانات CRM غير صالحة" });
  }

  try {
    const existing = await prisma.crmWorkspace.findUnique({ where: { id: workspaceId } });

    // 03-P: changing offers/pricing requires OFFER_MANAGE_ROLES (least privilege)
    const role = String((req as any).user?.role || "");
    const incomingOffers = JSON.stringify((payload as any).offers || []);
    const existingOffers = JSON.stringify(((existing?.payload as any)?.offers) || []);
    if (incomingOffers !== existingOffers && !OFFER_MANAGE_ROLES.includes(role as any)) {
      return res.status(403).json({ error: "تعديل العروض/الخصومات يتطلب صلاحية مدير أو مشرف أو موظف مخوّل." });
    }

    if (!existing) {
      if (expectedRevision !== 0) return sendConflict(res);
      const created = await prisma.crmWorkspace.create({
        data: { id: workspaceId, revision: 1, payload: payload as Prisma.InputJsonValue },
      });
      return res.json({ workspace: created.payload, revision: created.revision, updatedAt: created.updatedAt });
    }
    if (existing.revision !== expectedRevision) return sendConflict(res);

    const updated = await prisma.crmWorkspace.updateMany({
      where: { id: workspaceId, revision: expectedRevision },
      data: { payload: payload as Prisma.InputJsonValue, revision: { increment: 1 }, updatedAt: new Date() },
    });
    if (updated.count !== 1) return sendConflict(res);
    const saved = await prisma.crmWorkspace.findUnique({ where: { id: workspaceId } });
    if (!saved) return res.status(500).json({ error: "تعذر تأكيد حفظ بيانات CRM" });
    return res.json({ workspace: saved.payload, revision: saved.revision, updatedAt: saved.updatedAt });
  } catch (error) {
    if (isRecord(error) && error.code === "P2002") return sendConflict(res);
    console.error("CRM write error:", error);
    return res.status(500).json({ error: "تعذر حفظ بيانات CRM في قاعدة البيانات" });
  }
});

export { crmRouter };
