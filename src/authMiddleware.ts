import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import prisma from "./prisma";

/**
 * الأمان مركزي هنا: لا يوجد سر افتراضي، والتوكن يُفحص مقابل قاعدة البيانات
 * في كل طلب. لذلك تعطيل الموظف أو تغيير دوره أو رفع tokenVersion يقطع
 * صلاحيته فوراً بدل انتظار انتهاء مدة التوكن.
 */
function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32 || /^(erp_super_secret|your_|change_me|test)/i.test(secret)) {
    throw new Error("JWT_SECRET must be a strong secret of at least 32 characters");
  }
  return secret;
}

export interface AuthUser {
  id: number;
  username: string;
  name: string;
  role: "ADMIN" | "SUPERVISOR" | "WAREHOUSE_CHECKER" | "SALES_REP" | "DRIVER" | "SUPPORT" | "EMPLOYEE" | "DELIVERY";
  // السائق والمندوب الميداني كلاهما DELIVERY؛ النوع يُقرأ من DB في كل طلب.
  staffType?: "REP" | "DRIVER";
  tokenVersion?: number;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

function tokenExpiry(): string {
  const value = String(process.env.JWT_EXPIRES_IN || "24h").trim();
  return /^(\d+)(s|m|h|d)$/.test(value) ? value : "24h";
}

export function generateToken(user: AuthUser): string {
  const payload = {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    tokenVersion: user.tokenVersion ?? 0,
  };
  return jwt.sign(payload, getJwtSecret(), { expiresIn: tokenExpiry() as jwt.SignOptions["expiresIn"] });
}

/** الحالة الحقيقية للمستخدم من DB — مصدر الحقيقة الوحيد للصلاحية. */
async function resolveLiveUser(token: string): Promise<AuthUser | null> {
  let decoded: AuthUser;
  try {
    decoded = jwt.verify(token, getJwtSecret()) as AuthUser;
  } catch {
    return null;
  }
  if (!decoded?.id) return null;

  const staff = await prisma.staff.findUnique({
    where: { id: decoded.id },
    select: { id: true, username: true, name: true, role: true, staffType: true, isActive: true, tokenVersion: true },
  });
  if (!staff || !staff.isActive) return null;
  if ((decoded.tokenVersion ?? 0) !== (staff.tokenVersion ?? 0)) return null;

  return {
    id: staff.id,
    username: staff.username,
    name: staff.name,
    role: staff.role as AuthUser["role"],
    staffType: (staff.staffType as AuthUser["staffType"]) ?? "REP",
    tokenVersion: staff.tokenVersion,
  };
}

export async function authMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "غير مصرح لك، يرجى تسجيل الدخول أولاً" });
  }
  try {
    const user = await resolveLiveUser(authHeader.split(" ")[1]);
    if (!user) {
      return res.status(401).json({ error: "انتهت صلاحية الجلسة أو تغيرت الصلاحيات، يرجى إعادة تسجيل الدخول" });
    }
    req.user = user;
    return next();
  } catch (error) {
    console.error("authMiddleware error:", error);
    return res.status(503).json({ error: "خدمة المصادقة غير متاحة حالياً" });
  }
}

/** المندوب الميداني فقط (السائق بدور DELIVERY لكنه ليس مندوباً ميدانياً). */
export function isFieldRep(user: AuthUser | undefined): boolean {
  return (user?.role === "DELIVERY" || user?.role === "SALES_REP") && (user.staffType ?? "REP") === "REP";
}

export function requireRole(allowedRoles: AuthUser["role"][]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ error: "عذراً، لا تملك الصلاحية الكافية للقيام بهذا الإجراء" });
    }
    next();
  };
}

/** للمسارات العامة فقط؛ أي توكن تالف يُعامل كضيف WITHOUT رفض Page. */
export async function optionalAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return next();
  try {
    const user = await resolveLiveUser(authHeader.split(" ")[1]);
    if (user) req.user = user;
  } catch {
    // لا نُسقط طلباً عاماً بسبب مشكلة في التوكن.
  }
  next();
}

export function assertJwtSecret() {
  getJwtSecret();
}
