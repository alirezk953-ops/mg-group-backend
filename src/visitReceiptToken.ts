import crypto from "crypto";

type VisitTokenKind = "visit-receipt" | "visit-media";

type Payload = {
  kind: VisitTokenKind;
  id: string; // visit clientId or media filename
  exp: number;
};

function getSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not configured");
  return secret;
}

function b64url(input: string | Buffer): string {
  return Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}
function unb64url(input: string): string {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  return Buffer.from(input.replace(/-/g, "+").replace(/_/g, "/") + pad, "base64").toString("utf8");
}
function sign(data: string): string {
  return b64url(crypto.createHmac("sha256", getSecret()).update(data).digest());
}

export function createVisitToken(kind: VisitTokenKind, id: string, ttlMs = 365 * 24 * 60 * 60 * 1000): string {
  const payload: Payload = { kind, id: String(id), exp: Date.now() + ttlMs };
  const body = b64url(JSON.stringify(payload));
  return `${body}.${sign(body)}`;
}

export function verifyVisitToken(token: string, expectedKind: VisitTokenKind): { id: string } | null {
  try {
    const [body, sig] = String(token || "").split(".");
    if (!body || !sig) return null;
    const expected = sign(body);
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(unb64url(body)) as Payload;
    if (!payload || payload.kind !== expectedKind) return null;
    if (typeof payload.id !== "string" || !payload.id) return null;
    if (!Number.isFinite(payload.exp) || payload.exp < Date.now()) return null;
    return { id: payload.id };
  } catch {
    return null;
  }
}

export function buildVisitReceiptUrl(clientId: string): string {
  return `/api/field/visit-receipt/${encodeURIComponent(createVisitToken("visit-receipt", clientId))}`;
}

export function buildVisitMediaUrl(filename: string): string {
  return `/api/field/visit-media/${encodeURIComponent(createVisitToken("visit-media", filename))}`;
}

export function isVisitMediaFilename(value: string): boolean {
  return /^[a-zA-Z0-9._-]+$/.test(value);
}
