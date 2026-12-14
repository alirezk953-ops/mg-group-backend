# تقرير الفحص الأمني الشامل وتدعيم النظام (Codebase Security Audit & Hardening Report)
**المشروع:** لوحة تحكم ونظام إدارة الطلبات - MG Group / Elmostafa Group (`dashbord elmostaf`)  
**تاريخ الفحص:** 15 نوفمبر 2026  
**الحالة:** تم اكتمال الفحص الشامل (Comprehensive & Meticulous Audit Completed)  

---

## 1. الملخص التنفيذي (Executive Summary)

تم إجراء مراجعة أمنية وهندسية دقيقة لجميع مكونات النظام:
- **الواجهة الخلفية (Backend API):** خادم Node.js / Express / TypeScript / Prisma ORM.
- **الواجهة الأمامية (Frontend Dashboard):** تطبيق React / Vite / TailwindCSS / Nginx.
- **طبقة التكامل والذكاء الاصطناعي:** تكامل Google Gemini AI، بوت Telegram، وخدمة WhatsApp Baileys.
- **البنية التحتية والتشغيل (DevOps & Deployment):** Docker, Docker Compose, Nginx, PostgreSQL.

### نتيجة التقييم:
النظام يتميز بهندسة خدمات متماسكة وتكامل غني مع قنوات المبيعات (WhatsApp و Telegram)، إلا أنه يعاني من **ثغرات أمنية حرجة (Critical Vulnerabilities)** في طبقة التحقق من الصلاحيات (Authorization) وإدارة كلمات المرور وتوليد قوالب الـ HTML، بالإضافة إلى إعدادات الحاويات (Docker) التي تعرض قاعدة البيانات للإنترنت العام.

---

## 2. جدول تصنيف المخاطر والثغرات المكتشفة

| المعرّف | الثغرة الأمنية | الخطورة | المكون المتأثر | الحالة |
| :--- | :--- | :--- | :--- | :--- |
| **VULN-01** | غياب كلي للمصادقة وتفويض الصلاحيات (BOLA / Missing Auth) | **حرجة (Critical)** | `src/index.ts` (معظم مسارات API) | مكتشفة وتحتاج معالجة فورية |
| **VULN-02** | تخزين وفحص رمز الدخول (PIN) بنص صريح (Plaintext PIN) | **حرجة (Critical)** | `prisma/schema.prisma` و `src/index.ts` | مكتشفة وتحتاج معالجة فورية |
| **VULN-03** | إمكانية التلاعب بأسعار المنتجات من العميل (Price Tampering) | **عالية (High)** | `src/orderService.ts` | مكتشفة وتحتاج معالجة فورية |
| **VULN-04** | ثغرة حقن نصوص برمجية مخزنة (Stored XSS) في الفواتير والمقايسات | **عالية (High)** | `src/invoiceHtmlService.ts` & `src/quotationService.ts` | مكتشفة وتحتاج معالجة فورية |
| **VULN-05** | مفتاح JWT احتياطي مدمج بالكود (Hardcoded Secret) | **عالية (High)** | `src/authMiddleware.ts` & `docker-compose.yml` | مكتشفة وتحتاج معالجة فورية |
| **VULN-06** | مسار إقران الواتساب مفتوح بدون صلاحيات (WhatsApp Hijacking) | **عالية (High)** | `src/index.ts` (`/api/whatsapp/pairing-code`) | مكتشفة وتحتاج معالجة فورية |
| **VULN-07** | انفصال الواجهة الأمامية عن نظام التوكن (Token Disconnect) | **متوسطة (Medium)** | `frontend/src/App.tsx` | يمنع تأمين الـ API تلقائياً |
| **VULN-08** | كشف منافذ قاعدة البيانات والباك إند للإنترنت العام | **متوسطة (Medium)** | `docker-compose.yml` (`5432` & `3000`) | مكتشفة وتحتاج معالجة فورية |
| **VULN-09** | إمكانية التخمين السريع لرمز PIN (ضعف Rate Limiting) | **متوسطة (Medium)** | `src/index.ts` (`/api/auth/login`) | مكتشفة وتحتاج معالجة فورية |
| **VULN-10** | حرق ملف المتغيرات `.env` داخل طبقات صورة Docker | **متوسطة (Medium)** | `Dockerfile` | مكتشفة وتحتاج معالجة فورية |

---

## 3. تفاصيل الثغرات وخطة المعالجة التقنية (Detailed Findings & Remediation)

### 🔴 VULN-01: غياب التحقق من الصلاحيات (Broken Access Control)
- **الوصف:** جميع مسارات الـ API الحساسة مثل:
  - إدارة العملاء وبياناتهم الشخصية: `GET /api/users`
  - إدارة المنتجات والأسعار والمخزون: `POST/PUT/DELETE /api/products`
  - إدارة وحذف وتعديل الطلبات: `GET/POST/PUT/DELETE /api/orders`
  - إدارة الرواتب وعمولات الموظفين: `GET/POST/PUT/DELETE /api/staff`
  - المصروفات والخزينة: `GET/POST/DELETE /api/expenses`
  - جلسات الدعم الفني والواتساب: `GET/POST /api/handover`, `/api/whatsapp/...`
  تعمل حالياً **بدون أي حماية أو فحص لـ `authMiddleware`**، بينما المسار الوحيد المحمي هو `GET /api/auth/me`.
- **الأثر الأمني:** يستطيع أي شخص على شبكة الإنترنت استعراض بيانات العملاء (الهواتف والعناوين)، وحذف الطلبات، والاطلاع على رواتب الموظفين ورموز دخولهم.
- **خطوات المعالجة (Remediation):**
  1. تطبيق `authMiddleware` على جميع المسارات الإدارية.
  2. تطبيق `requireRole(["ADMIN"])` على المسارات الحساسة للغاية (مثل إدارة الموظفين، الرواتب، حذف المنتجات أو الطلبات).

---

### 🔴 VULN-02: تخزين رمز PIN بنص صريح (Plaintext Storage)
- **الوصف:** يتم تخزين الـ PIN الافتراضي `"1234"` بنص صريح في جدول `Staff`، ويتم التحقق في مسار تسجيل الدخول عبر:
  ```typescript
  if (!staff || staff.pin !== String(pin).trim()) { ... }
  ```
- **الأثر الأمني:** أي وصول لقاعدة البيانات أو عبر ثغرة تسريب يكشف كافة رموز دخول الموظفين والأدمن فوراً.
- **خطوات المعالجة (Remediation):**
  1. استخدام مكتبة `bcryptjs` (المثبتة بالفعل في المشروع) لتشفير الـ PIN قبل الحفظ:
     ```typescript
     const hashedPin = await bcrypt.hash(String(pin), 10);
     ```
  2. التحقق عند تسجيل الدخول باستخدام:
     ```typescript
     const isMatch = await bcrypt.compare(String(pin), staff.pin);
     ```

---

### 🟠 VULN-03: التلاعب بأسعار الطلبات من جانب العميل (Price Tampering)
- **الوصف:** في ملف `src/orderService.ts` السطور (85-93):
  ```typescript
  let appliedPrice = it.unitPrice;
  if (!appliedPrice) {
    appliedPrice = product.price;
  }
  ```
  يقبل السيرفر سعر الوحدة المرسل من العميل `it.unitPrice` مباشرة دون التحقق من صحته مقابل قاعدة البيانات.
- **الأثر الأمني:** يمكن لأي مهاجم إرسال طلب شراء جهاز ثمنه 10,000 ج.م وتمرير `unitPrice: 1` ليتم تسجيل الطلب وحسابه بجنيه واحد فقط.
- **خطوات المعالجة (Remediation):**
  يجب دائماً استرجاع السعر من سجل `product` المسجل في قاعدة البيانات بناءً على نوع العميل (`customerType`)، وتجاهل أي سعر وارد في الـ Request body.

---

### 🟠 VULN-04: ثغرة حقن نصوص XSS في الفواتير والمقايسات
- **الوصف:** في ملفات `src/invoiceHtmlService.ts` و `src/quotationService.ts`:
  يتم دمج حقول الإدخال مثل: `order.user.name` و `order.user.address` و `quote.customerName` و `quote.notes` مباشرة داخل قوالب HTML دون عمل HTML Entity Escaping:
  ```typescript
  ${order.user.name} - ${order.user.address}
  ```
- **الأثر الأمني:** إذا أدخل العميل اسمه كـ `<script>alert(document.cookie)</script>` أو كود خبيث، فإنه سيتم تنفيذه في متصفح المسؤول عند فتح أو طباعة الفاتورة أو المقايسة.
- **خطوات المعالجة (Remediation):**
  إنشاء دالة تعقيم بسيطة:
  ```typescript
  function escapeHtml(str: string): string {
    return str
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }
  ```
  وتمرير جميع البيانات المدخلة عبرها قبل وضعها في HTML.

---

### 🟠 VULN-05: مفتاح JWT الاحتياطي (Hardcoded Fallback Secret)
- **الوصف:** في `src/authMiddleware.ts`:
  ```typescript
  const JWT_SECRET = process.env.JWT_SECRET || "erp_super_secret_jwt_key_2026";
  ```
- **الأثر الأمني:** في حال نسيان تمرير `JWT_SECRET` في البيئة الإنتاجية، يستطيع أي مهاجم توليد توكن بصلاحية `ADMIN` والتوقيع بنفس المفتاح الثابت.
- **خطوات المعالجة (Remediation):**
  منع السيرفر من العمل بدون مفتاح سري حقيقي في الإنتاج:
  ```typescript
  if (!process.env.JWT_SECRET && process.env.NODE_ENV === "production") {
    throw new Error("FATAL: JWT_SECRET environment variable is missing in production!");
  }
  ```

---

### 🟡 VULN-07: انفصال الواجهة الأمامية عن نظام المصادقة
- **الوصف:** يقوم ملف `LoginPage.tsx` بحفظ التوكن في `localStorage.getItem("erp_token")`، ولكن جميع دوال الـ `fetch` داخل `App.tsx` وباقي التابات تستدعي الـ API بدون ترويسة:
  `headers: { Authorization: "Bearer " + token }`
- **خطوات المعالجة (Remediation):**
  إنشاء دالة موحدة للـ `apiFetch` في الفرونت إند تضيف التوكن تلقائياً لكل الطلبات:
  ```typescript
  export async function apiFetch(url: string, options: RequestInit = {}) {
    const token = localStorage.getItem("erp_token");
    const headers = {
      ...(options.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      "Content-Type": "application/json",
    };
    return fetch(url, { ...options, headers });
  }
  ```

---

### 🟡 VULN-08: كشف المنافذ الحساسة في Docker Compose
- **الوصف:** في `docker-compose.yml`:
  - كشف `5432:5432` لقاعدة بيانات PostgreSQL على شبكة الإنترنت المفتوحة.
  - كشف `3000:3000` للباك إند مباشرة بدلاً من حصر المرور عبر Nginx.
- **خطوات المعالجة (Remediation):**
  1. إزالة كشف منفذ `5432` تماماً في الإنتاج (حيث يتواصل الباك إند معها عبر الشبكة الداخلية `mg-network`).
  2. قصر منفذ الباك إند `3000` على الاستماع الداخلي أو ربطه بـ `127.0.0.1:3000:3000`، وجعل Nginx (المنفذين `80` و `443`) هو الواجهة الوحيدة المعرضة للإنترنت.

---

### 🟡 VULN-09: ضعف الـ Rate Limiter على تسجيل الدخول
- **الوصف:** الـ Rate Limiter المطبق عام (120 طلب / دقيقة)، ورمز الـ PIN مكون من 4 أرقام فقط (10,000 احتمال)، مما يسمح بكسر الحساب بالتخمين السريع في أقل من 85 دقيقة.
- **خطوات المعالجة (Remediation):**
  تطبيق Rate Limiter مخصص وصارم لمسار تسجيل الدخول:
  ```typescript
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 دقيقة
    max: 5, // 5 محاولات خاطئة فقط
    message: { error: "تم حظر محاولات الدخول مؤقتاً لكثرة المحاولات الخاطئة. يرجى المحاولة بعد 15 دقيقة." }
  });
  app.post("/api/auth/login", loginLimiter, ...);
  ```

---

### 🟡 VULN-10: نسخ ملف `.env.production` في صورة Docker
- **الوصف:** في `Dockerfile`:
  ```dockerfile
  COPY .env.production .env
  ```
  هذا يحرق المتغيرات السرية داخل طبقات الصورة (Image Layers).
- **خطوات المعالجة (Remediation):**
  حذف هذا السطر والاعتماد على تمرير المتغيرات البيئية من خلال `docker-compose.yml` أو مدير البيئات الخاص بالسيرفر (Environment Variables / Secrets).

---

## 4. تعليمات النشر والتشغيل الآمن على السيرفر (Secure Deployment Instructions)

### 1. إعداد المتغيرات البيئية على السيرفر
أنشئ ملف `.env` في مسار المشروع الإنتاجي بالقيم الحقيقية والقوية:
```bash
# توليد مفتاح JWT عشوائي وآمن:
# openssl rand -base64 32
JWT_SECRET="<YOUR_STRONG_RANDOM_SECRET>"

# إعدادات قاعدة البيانات السرية
DB_USER="mggroup_admin"
DB_PASSWORD="<STRONG_RANDOM_PASSWORD>"
DB_NAME="mggroup_db"

DATABASE_URL="postgresql://${DB_USER}:${DB_PASSWORD}@postgres:5432/${DB_NAME}"
NODE_ENV="production"
PORT=3000

# مفاتيح التكامل
TELEGRAM_BOT_TOKEN="<YOUR_TELEGRAM_BOT_TOKEN>"
ADMIN_TELEGRAM_CHAT_ID="<YOUR_ADMIN_CHAT_ID>"
GEMINI_API_KEY="<YOUR_GEMINI_API_KEY>"
AUTH_FOLDER="auth_info_baileys"
```

### 2. تجهيز إعدادات Nginx مع ترويسات الأمان (Security Headers)
في ملف `nginx.conf`:
```nginx
# ترويسات الحماية من هجمات Clickjacking و XSS والتضمين
add_header X-Frame-Options "SAMEORIGIN" always;
add_header X-Content-Type-Options "nosniff" always;
add_header X-XSS-Protection "1; mode=block" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
server_tokens off;
```

### 3. بناء وتشغيل الحاويات في وضع الإنتاج
```bash
# 1. إيقاف أي حاويات قديمة
docker compose down

# 2. بناء الصور المحدثة بدون كاش
docker compose build --no-cache

# 3. تشغيل الحاويات في الخلفية
docker compose up -d

# 4. تطبيق تحديثات قاعدة البيانات Prisma
docker compose exec backend pnpm exec prisma db push
```

### 4. النسخ الاحتياطي الدوري لقاعدة البيانات (Automated Backups)
قم بجدولة Cron Job لأخذ نسخة احتياطية يومية من PostgreSQL:
```bash
0 3 * * * docker exec mg-postgres pg_dump -U mggroup_admin mggroup_db | gzip > /backups/db_$(date +\%Y\%m\%d).sql.gz
```

---

## 5. ملاحظة بخصوص رسالة خطأ Hermes Agent

حدث الخطأ أثناء تشغيل أداة Hermes:
```text
ValueError: Model qwen2.5:latest has a context window of 32,768 tokens, which is below the minimum 64,000 required by Hermes Agent.
```
**السبب:** نظام Hermes Agent يحتاج إلى ذاكرة سياق (Context Window) لا تقل عن **64,000 رمز (tokens)** لأن تعليمات النظام والذاكرة وسجل الأدوات ضخمة، بينما خادم Ollama المحلي يشغل نموذج `qwen2.5:latest` بسياق افتراضي قدره 32,768 رمزاً فقط.

**الحل إذا أردت تشغيل Hermes لاحقاً:**
1. إذا كنت تستخدم Ollama، قم بزيادة الـ Context في ملف النموذج `Modelfile`:
   ```dockerfile
   FROM qwen2.5:latest
   PARAMETER num_ctx 65536
   ```
   أو بتشغيل: `ollama run qwen2.5:latest` مع متغير بيئي `OLLAMA_CONTEXT_LENGTH=65536`.
2. أو ربط Hermes بمفتاح API سحابي ذو سياق كبير (مثل Gemini أو Claude أو DeepSeek) عبر إعدادات Hermes.

---
**تم إعداد التقرير وحفظه في:**  
`C:\Users\free comp\Desktop\sh8ll\elmostafa grop\dashbord elmostaf\Reports\SECURITY_AUDIT_AND_HARDENING_REPORT.md`
