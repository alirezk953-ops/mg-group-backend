import crypto from "crypto";
import { NextFunction, Request, Response } from "express";

export function verifyFacebookSignature(req: Request, res: Response, next: NextFunction): void {
  const appSecret = process.env.FB_APP_SECRET;
  const signature = req.get("x-hub-signature-256");

  if (!appSecret || !Buffer.isBuffer(req.body) || !signature) {
    res.sendStatus(appSecret ? 401 : 503);
    return;
  }

  const match = /^sha256=([a-f0-9]{64})$/i.exec(signature);
  if (!match) {
    res.sendStatus(401);
    return;
  }

  const expected = crypto.createHmac("sha256", appSecret).update(req.body).digest();
  const supplied = Buffer.from(match[1], "hex");
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    res.sendStatus(401);
    return;
  }

  next();
}
