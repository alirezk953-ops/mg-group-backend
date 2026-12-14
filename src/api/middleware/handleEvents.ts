import { Request, Response } from "express";
import { processFacebookWebhookPayload } from "../controllers/facebookWebhookController";

export function handleEvents(req: Request, res: Response): void {
  if (!Buffer.isBuffer(req.body)) {
    res.status(400).json({ error: "Invalid webhook body" });
    return;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(req.body.toString("utf8"));
  } catch {
    res.status(400).json({ error: "Invalid JSON payload" });
    return;
  }

  if (!payload || typeof payload !== "object" || !Array.isArray((payload as any).entry)) {
    res.status(400).json({ error: "Invalid webhook payload" });
    return;
  }

  const entries = (payload as any).entry as any[];
  const eventCount = entries.reduce((total, entry) =>
    total + (Array.isArray(entry?.messaging) ? entry.messaging.length : 0) +
    (Array.isArray(entry?.changes) ? entry.changes.length : 0), 0);
  console.info("Facebook webhook received", {
    object: typeof (payload as any).object === "string" ? (payload as any).object : "unknown",
    entryCount: entries.length,
    eventCount,
  });

  // Meta expects a prompt 2xx acknowledgment. AI and Graph API calls run after
  // acknowledgment so provider latency does not trigger repeated deliveries.
  res.status(200).send("EVENT_RECEIVED");
  setImmediate(() => {
    void processFacebookWebhookPayload(payload).catch((error) => {
      console.error("Facebook webhook batch processing failed", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    });
  });
}
