import crypto from "crypto";
import express, { Router } from "express";
import { handleEvents } from "../middleware/handleEvents";
import { verifyFacebookSignature } from "../middleware/verifyWebhook";

export const facebookWebhookRouter: Router = Router();

// Mounted at /api/webhook/facebook in index.ts. Keep the POST parser route-local
// so the signature is checked against the exact bytes Meta signed.
facebookWebhookRouter.get("/", (req, res) => {
  const mode = req.query["hub.mode"];
  const verifyToken = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  const expectedToken = process.env.FB_VERIFY_TOKEN;
  const suppliedBytes = typeof verifyToken === "string" ? Buffer.from(verifyToken, "utf8") : Buffer.alloc(0);
  const expectedBytes = typeof expectedToken === "string" ? Buffer.from(expectedToken, "utf8") : Buffer.alloc(0);

  if (
    mode === "subscribe" &&
    typeof verifyToken === "string" &&
    typeof challenge === "string" &&
    typeof expectedToken === "string" &&
    expectedBytes.length > 0 &&
    suppliedBytes.length === expectedBytes.length &&
    crypto.timingSafeEqual(suppliedBytes, expectedBytes)
  ) {
    return res.status(200).type("text/plain").send(challenge);
  }

  return res.sendStatus(403);
});

facebookWebhookRouter.post(
  "/",
  // Do not replace this with express.json(): HMAC validation needs the raw body.
  express.raw({ type: "application/json", limit: "1mb" }),
  verifyFacebookSignature,
  handleEvents
);
