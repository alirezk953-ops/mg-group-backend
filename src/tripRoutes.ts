import { Router, Response } from "express";
import { authMiddleware, requireRole, AuthenticatedRequest } from "./authMiddleware";
import { TripService } from "./tripService";

export const tripRouter: Router = Router();

function actor(req: AuthenticatedRequest) {
  return { id: req.user!.id, role: req.user!.role, name: req.user!.name };
}

function positiveId(raw: string, label: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${label} غير صالح`);
  return value;
}

function clientError(res: Response, error: unknown) {
  const message = error instanceof Error ? error.message : "تعذر تنفيذ العملية";
  return res.status(400).json({ error: message.slice(0, 240) });
}

tripRouter.get("/vehicles", authMiddleware, requireRole(["ADMIN", "SUPERVISOR", "WAREHOUSE_CHECKER", "EMPLOYEE"]), async (_req, res) => {
  try {
    res.json({ success: true, data: await TripService.listVehicles() });
  } catch {
    res.status(500).json({ error: "تعذر تحميل قائمة العربيات" });
  }
});

tripRouter.post("/vehicles", authMiddleware, requireRole(["ADMIN"]), async (req: AuthenticatedRequest, res) => {
  try {
    res.status(201).json({ success: true, data: await TripService.createVehicle(req.body || {}) });
  } catch (error) {
    return clientError(res, error);
  }
});

tripRouter.get("/", authMiddleware, async (req: AuthenticatedRequest, res) => {
  try {
    res.json({ success: true, data: await TripService.listTrips(actor(req)) });
  } catch {
    res.status(500).json({ error: "تعذر تحميل الرحلات" });
  }
});

tripRouter.post("/", authMiddleware, requireRole(["ADMIN", "SUPERVISOR", "EMPLOYEE"]), async (req: AuthenticatedRequest, res) => {
  try {
    const trip = await TripService.createTrip(req.body || {}, actor(req));
    res.status(201).json({ success: true, data: trip });
  } catch (error) {
    return clientError(res, error);
  }
});

tripRouter.post("/:id/loading", authMiddleware, requireRole(["ADMIN", "SUPERVISOR", "WAREHOUSE_CHECKER", "EMPLOYEE"]), async (req: AuthenticatedRequest, res) => {
  try {
    const tripId = positiveId(req.params.id, "الرحلة");
    const sheet = await TripService.createLoadingSheet(tripId, req.body?.items || [], actor(req));
    res.status(201).json({ success: true, data: sheet });
  } catch (error) {
    return clientError(res, error);
  }
});

tripRouter.post("/:id/loading/count", authMiddleware, requireRole(["ADMIN", "SUPERVISOR", "WAREHOUSE_CHECKER", "EMPLOYEE"]), async (req: AuthenticatedRequest, res) => {
  try {
    const tripId = positiveId(req.params.id, "الرحلة");
    const sheet = await TripService.countLoadingSheet(tripId, req.body?.items || [], actor(req));
    res.json({ success: true, data: sheet });
  } catch (error) {
    return clientError(res, error);
  }
});

tripRouter.post("/:id/loading/approve", authMiddleware, requireRole(["ADMIN", "SUPERVISOR"]), async (req: AuthenticatedRequest, res) => {
  try {
    const tripId = positiveId(req.params.id, "الرحلة");
    const sheet = await TripService.approveLoadingSheet(tripId, actor(req));
    res.json({ success: true, data: sheet });
  } catch (error) {
    return clientError(res, error);
  }
});

tripRouter.post("/:id/state", authMiddleware, requireRole(["ADMIN", "SUPERVISOR", "DRIVER", "DELIVERY", "SALES_REP", "EMPLOYEE"]), async (req: AuthenticatedRequest, res) => {
  try {
    const tripId = positiveId(req.params.id, "الرحلة");
    const updated = await TripService.transition(tripId, String(req.body?.state || ""), actor(req));
    res.json({ success: true, data: updated });
  } catch (error) {
    return clientError(res, error);
  }
});

// يُستدعى دورياً من الجهاز، وليس كل ثانية؛ clientId يمنع تكرار النقطة عند ضعف الشبكة.
tripRouter.post("/:id/location", authMiddleware, requireRole(["ADMIN", "SUPERVISOR", "DRIVER", "DELIVERY", "SALES_REP", "EMPLOYEE"]), async (req: AuthenticatedRequest, res) => {
  try {
    const tripId = positiveId(req.params.id, "الرحلة");
    const location = await TripService.recordLocation(tripId, {
      clientId: String(req.body?.clientId || ""),
      latitude: Number(req.body?.latitude ?? req.body?.lat),
      longitude: Number(req.body?.longitude ?? req.body?.lng),
      accuracyM: Number(req.body?.accuracyM ?? req.body?.accuracy),
      capturedAt: String(req.body?.capturedAt ?? req.body?.timestamp ?? ""),
    }, actor(req));
    return res.status(201).json({ success: true, data: location });
  } catch (error) {
    return clientError(res, error);
  }
});
