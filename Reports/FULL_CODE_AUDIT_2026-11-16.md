# تقرير فحص برمجي وأمني شامل — MG Group Backend/Frontend

**التاريخ:** 2026-11-16  
**النطاق:** Backend Node.js/TypeScript، Express، Prisma/PostgreSQL، Facebook/Telegram/WhatsApp، Docker وملفات النشر، وReact Frontend.  
**المنهج:** قراءة ملفات المصدر، مراجعة المسارات والصلاحيات، بحث أنماط الأخطاء والأسرار، بناء Backend وFrontend، وفحص Prisma schema/migrations.

## الملخص التنفيذي

تم تنفيذ الفحص على كامل كود المصدر والإعدادات المتاحة. أوامر البناء نجحت:

- Backend: `npm run build` نجح.
- Frontend: `npm run build` نجح.
- `npx prisma validate` نجح.
- `npx prisma migrate status` لم يكتمل لأن PostgreSQL غير متاح على `localhost:5433` وقت الفحص، وأعاد `P1001`.
- `npm audit --omit=dev` لم يعط نتيجة بسبب حجب/فشل اتصال npm advisory endpoint، لذلك لا يمكن اعتماد نتيجة ثغرات الاعتماديات من هذه الجلسة.

**الحكم:** المشروع ليس جاهزاً للإنتاج بعد. توجد بنود حرجة وعالية، أهمها ملف أسرار إنتاجي داخل المشروع، خلل تحميل متغيرات Telegram قبل `dotenv.config()`, احتمال فساد المخزون عند الطلبات المتزامنة، مسار Messenger يدوي غير مركب وغير محمي، وتسريب أسعار التكلفة للأدوار غير الإدارية.

## التصنيف

- **حرج:** 2
- **عالٍ:** 9
- **متوسط:** 11
- **منخفض/تحسين:** 8

---

## البنود الحرجة والعالية

### F-01 — ملف أسرار إنتاجي داخل مجلد المشروع

**الخطورة:** حرجة  
**الملف:** `.secrets/production-credentials.txt`  
**الأسطر:** يحتوي الملف على تعليمات وقيم/حقول `DB_PASSWORD` و`JWT_SECRET` وفق الفحص الآلي، ولم يتم عرض قيمه حفاظاً على السرية.

**الخطر:** وجود أسرار إنتاجية في شجرة المشروع يجعل تسريبها عبر Git أو النسخ الاحتياطي أو مشاركة المشروع ممكناً. وجود `.gitignore` لا يثبت أن الملف غير متتبع، خصوصاً أن Git غير مثبت في بيئة الفحص.

**الإصلاح:**

1. تدوير `JWT_SECRET` وكلمة مرور قاعدة البيانات وأي Telegram/Gemini/Facebook credentials ظهرت في الملف.
2. حذف الملف من المشروع بعد حفظ الأسرار في Secret Manager أو متغيرات بيئة المنصة.
3. على جهاز يحتوي Git نفّذ:

```bash
git ls-files -- .secrets .env "auth_info_baileys/**"
ggit log --all -- .secrets
```

4. إذا كان متتبعاً، استخدم إزالة آمنة من تاريخ Git بعد تدوير الأسرار.

---

### F-02 — Telegram credentials تُقرأ قبل تحميل dotenv

**الخطورة:** عالية/وظيفية  
**الملفات:**

- `src/index.ts:19-21,35`
- `src/adminNotifier.ts:9-10`

`index.ts` يستورد `adminNotifier` قبل تنفيذ `dotenv.config()`. وفي `adminNotifier.ts` يتم التقاط القيم في ثوابت على مستوى الملف:

```ts
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN_CHAT_ID = process.env.ADMIN_TELEGRAM_CHAT_ID;
```

**الأثر:** في تشغيل محلي يعتمد على `.env` قد تصبح القيم `undefined` وقت الاستيراد، فتتوقف تنبيهات الإدارة حتى لو كانت القيم موجودة في `.env`. هذا يفسر جزءاً من عدم وصول تنبيهات الطلبات.

**الإصلاح المقترح:** استدعاء `dotenv.config()` في ملف bootstrap منفصل قبل أي imports تعتمد على البيئة، أو جعل القراءة داخل الدالة:

```ts
function getTelegramConfig() {
  return {
    token: process.env.TELEGRAM_BOT_TOKEN?.trim(),
    adminChatId: process.env.ADMIN_TELEGRAM_CHAT_ID?.trim(),
  };
}
```

ولا تستخدم ثوابت environment على مستوى module قبل bootstrap.

---

### F-03 — احتمال فساد/سالب للمخزون عند الطلبات المتزامنة

**الملف:** `src/orderService.ts`  
**الأسطر:** `104-125`, `155-181`

يتم فحص المخزون بواسطة `findUnique` قبل بدء transaction، ثم يتم تنفيذ `decrement` داخل transaction بدون شرط `stock >= quantity` وبدون قفل/تحديث مشروط. طلبان متزامنان قد ينجحان كلاهما بعد قراءة نفس الرصيد، فيصبح المخزون سالباً. كما أن تكرار نفس `productId` داخل `items` يسبب فحصاً منفصلاً ثم خصم عدة مرات.

**الإصلاح:**

- دمج العناصر المتكررة حسب `productId` قبل الحساب.
- تنفيذ تحديث مشروط داخل transaction:

```ts
const changed = await tx.product.updateMany({
  where: { id: productId, stock: { gte: quantity } },
  data: {
    stock: { decrement: quantity },
    showroomStock: { decrement: quantity },
  },
});
if (changed.count !== 1) throw new Error("المخزون غير كافٍ");
```

- التحقق أيضاً من رصيد الفرع المختار، وليس `stock` الإجمالي فقط.
- استخدام isolation مناسب أو advisory/row locking عند الحاجة.

---

### F-04 — حذف الطلب قد يحذف السجل مع فشل إعادة المخزون

**الملف:** `src/orderService.ts`  
**الأسطر:** `340-392`

داخل transaction يتم ابتلاع أخطاء تحديث المنتجات في `352-359`، كما يتم ابتلاع أخطاء تنظيف الضمانات في `364-379` ثم يستمر الكود في حذف عناصر الطلب والطلب نفسه.

**الأثر:** يمكن حذف الطلب مع بقاء المخزون ناقصاً أو بقاء ضمانات/تذاكر غير مرتبطة، وهو فساد مالي ومخزني.

**الإصلاح:** إزالة `try/catch` داخل transaction أو إعادة رمي الخطأ. يجب أن تفشل transaction بالكامل إذا فشل أي تحديث:

```ts
await tx.product.update({ ... });
// لا تبتلع الخطأ؛ transaction يجب أن تعمل rollback بالكامل.
```

---

### F-05 — تحويل المقايسة إلى طلب غير ذري وقابل للتكرار

**الملف:** `src/quotationService.ts`  
**الأسطر:** `204-245`

يتم فحص `quote.status` خارج transaction، ثم إنشاء الطلب عبر `OrderService`, ثم تحديث المقايسة إلى `CONVERTED` في عملية منفصلة. طلبان متزامنان يمكن أن ينشئا طلبين قبل أن ينجح تحديث الحالة.

**الإصلاح:** تنفيذ claim ذري للمقايسة أولاً:

```ts
const claimed = await tx.quotation.updateMany({
  where: { id: quotationId, status: "PENDING" },
  data: { status: "CONVERTING" },
});
if (claimed.count !== 1) throw new Error("المقايسة محولة أو قيد المعالجة");
```

ثم إنشاء الطلب وتحديث `CONVERTED` في نفس transaction، أو استخدام idempotency key.

---

### F-06 — أي مستخدم مسجل يمكنه رؤية costPrice وبيانات داخلية

**الملف:** `src/index.ts`  
**الأسطر:** `274-301`, خصوصاً `295-298`

المستخدم غير المسجل يحصل على select عام، لكن أي مستخدم مسجل — بما فيه `SUPPORT`, `EMPLOYEE`, `DELIVERY` — يحصل على `prisma.product.findMany()` بدون select، وبالتالي يتلقى `costPrice`, `wholesalePrice`, وتقسيم المخزون.

**الإصلاح:** قصر الحقول الكاملة على `ADMIN` فقط، واستخدم select allow-list لباقي الأدوار:

```ts
if (req.user?.role !== "ADMIN") {
  return res.json(await prisma.product.findMany({
    select: { id: true, name: true, category: true, price: true,
      stock: true, warrantyMonths: true, createdAt: true, updatedAt: true },
  }));
}
```

---

### F-07 — مسار Messenger اليدوي غير مركب وغير محمي

**الملف:** `src/api/messenger/respond.ts:8-25`

المسار لا يحتوي `authMiddleware` أو rate limiter. كما أن البحث في `src/index.ts` لم يجد `messengerRespondRouter` أو mount للمسار.

**الأثر:** حالياً هو dead code ولا يعمل من خلال Express. إذا تم تركيبه مستقبلاً بلا middleware، فسيكون endpoint مفتوحاً يمكنه استهلاك Gemini وإرسال رسائل Messenger نيابة عن النظام.

**الإصلاح:** إما حذف المسار غير المستخدم، أو تركيبه صراحة مع:

```ts
app.use(
  "/api/messenger",
  authMiddleware,
  rateLimit({ windowMs: 60_000, limit: 30 }),
  messengerRespondRouter
);
```

مع allow-list لصلاحية المستخدم والتحقق من `senderId` على الخادم.

---

### F-08 — حذف المنتج بالقوة يحذف OrderItems مباشرة ويترك طلبات ناقصة

**الملف:** `src/index.ts`  
**الأسطر:** `385-415`, خصوصاً `407-410`

عند `?force=true` يتم حذف `quotationItem` و`orderItem` مباشرة ثم حذف المنتج، بينما تبقى الطلبات نفسها بلا بنود، وقد تبقى سجلات ضمان مرتبطة بالطلب. هذا يفسد التاريخ المالي.

**الإصلاح:** منع حذف المنتج المرتبط بأي طلب/مقايسة بشكل دائم، واستخدام soft delete مثل `isActive=false` أو `archivedAt`. لا تستخدم `force` لحذف سجلات تاريخية.

---

### F-09 — Render يستخدم اسم قاعدة مختلفاً عن إعدادات المشروع

**الملف:** `render.yaml:30-36`

الإعداد الحالي يعرّف:

```yaml
databaseName: mggroup
```

بينما `.env`, Docker وPrisma في المشروع تستخدم `mggroup_db`. كما أن `render.yaml` لا يعرّف متغيرات Facebook (`FB_PAGE_ACCESS_TOKEN`, `FB_VERIFY_TOKEN`, `FB_APP_SECRET`, `FB_GRAPH_API_VERSION`).

**الأثر:** بيئة Render قد تنشئ قاعدة مختلفة أو يربط التطبيق بقاعدة غير المقصودة، وFacebook webhook لن يعمل على Render بدون secrets الخاصة به.

**الإصلاح:** توحيد اسم قاعدة الإنتاج في كل المنصات، وإضافة متغيرات Facebook كـ `sync: false` في Render أو Secret Manager.

---

### F-10 — جلسة Baileys غير مناسبة لـ Render/بيئة ephemeral

**الملفات:** `render.yaml:20`, `src/whatsappService.ts:418-420`

`AUTH_FOLDER` محلي داخل filesystem الخدمة. على منصات ephemeral قد تضيع جلسة WhatsApp عند restart/redeploy، وقد تظهر تعارضات جلسات أو QR متكرر.

**الإصلاح:** تشغيل WhatsApp على خدمة ذات persistent disk مخصص، أو تخزين auth state مشفراً في persistent storage، مع منع تشغيل أكثر من replica. لا تستخدم autoscaling replicas لنفس جلسة Baileys.

---

### F-11 — معالجة uncaughtException تستمر بعد حالة غير معروفة

**الملف:** `src/index.ts:7-13`

الكود يسجل `uncaughtException` و`unhandledRejection` لكنه لا يغلق العملية ولا ينفذ graceful shutdown.

**الأثر:** قد تستمر العملية ببيانات/اتصالات غير سليمة بعد exception، خصوصاً مع Prisma وBaileys.

**الإصلاح:** سجّل الخطأ، أوقف استقبال طلبات جديدة، أغلق Prisma وTelegram/WhatsApp، ثم `process.exit(1)` للـ uncaughtException. بالنسبة للـ rejection، تعامل معه مركزياً ولا تتركه مجهولاً.

---

## بنود متوسطة

### F-12 — `trust proxy` مضبوط افتراضياً على 1

**الملف:** `src/index.ts:97-99`

إذا لم يكن هناك Reverse Proxy فعلي أمام التطبيق، يمكن أن يؤثر `X-Forwarded-For` على تحديد IP وبالتالي على rate limiting. اجعل القيمة الافتراضية `false` أو اضبطها فقط في الإنتاج خلف Proxy موثوق:

```ts
app.set("trust proxy", process.env.TRUST_PROXY_HOPS
  ? Number(process.env.TRUST_PROXY_HOPS)
  : false);
```

### F-13 — التحقق من مبالغ وأسهم المنتجات غير صارم

**الملف:** `src/index.ts:304-380`

`Number()` و`isNaN` لا يطبقان حدوداً كاملة على `price`, `costPrice`, `stock`, `showroomStock`, `warehouseStock`, و`warrantyMonths`. يمكن إرسال قيم سالبة أو `Infinity` أو علاقات غير منطقية بين المخزون الإجمالي ومخزون الفروع.

**الإصلاح:** دوال validation مشتركة لـ `finite non-negative number` وinteger ranges، مع invariant مثل:

```text
stock = showroomStock + warehouseStock
```

### F-14 — أموال النظام مخزنة كـ Float

**الملف:** `prisma/schema.prisma:49-51,84-85,116-118`

استخدام `Float` للمبالغ قد ينتج أخطاء كسور في الإجماليات والخصومات والأرباح.

**الإصلاح:** migration إلى `Decimal(12,2)` للمبالغ والأسعار والربح والخصم، مع تحويلات واضحة في TypeScript.

### F-15 — `CustomerService` يجمع العناوين بطريقة خاطئة

**الملف:** `src/customerService.ts:61-64`

الكود يستخدم `user.address` في كل عنصر بدلاً من عنوان الطلب:

```ts
new Set([user.address, ...user.orders.map((o) => user.address)])
```

**الإصلاح:** إما إضافة عنوان إلى Order، أو عدم الادعاء بأن القائمة تاريخ عناوين. حالياً الصحيح هو `new Set([user.address])` فقط.

### F-16 — جلسات Telegram بدون TTL أو حد أقصى

**الملف:** `src/telegramBot.ts:34-47`

`userSessions` Map تكبر مع كل chat ID ولا يوجد تنظيف دوري أو حد أقصى، ما يفتح باب memory leak طويل الأمد.

**الإصلاح:** إضافة `lastActivity`, TTL، وحد أقصى مع حذف الأقدم، مثل آلية WhatsApp.

### F-17 — Telegram يرسل أخطاء داخلية للمستخدم

**الملف:** `src/telegramBot.ts:95-97,118-120,148-150,297-308`

رسائل `err.message` تخرج مباشرة للمستخدم. قد تحتوي أسماء جداول أو تفاصيل مزود خارجي.

**الإصلاح:** أرسل رسالة عامة للمستخدم وسجّل التفاصيل داخلياً فقط.

### F-18 — Telegram notifier بلا timeout

**الملف:** `src/adminNotifier.ts:29-37`

`fetch` لا يستخدم `AbortSignal.timeout`. عطل الشبكة قد يعلق notification promise.

**الإصلاح:** إضافة timeout 10 ثوانٍ، وعدم طباعة body الخام من Telegram إذا احتوى بيانات لا حاجة لها.

### F-19 — access token الخاص بـ Facebook في query string

**الملف:** `src/services/facebookGraphApi.ts:15-17`

وضع `access_token` في URL قد يظهر في proxy logs أو tracing. الأفضل استخدام header `Authorization: Bearer` إن كان مدعومًا، أو ضمان redaction قوي في كل طبقات الشبكة.

### F-20 — معلومات صحية غير دقيقة

**الملف:** `src/index.ts:175-184`

`/health` يعيد `status: ok` حتى لو قاعدة البيانات أو التكاملات غير متاحة. هذا يجعل Docker/Load Balancer يعتبر الخدمة سليمة وهي غير جاهزة.

**الإصلاح:** فصل `/live` عن `/ready`; افحص Prisma في readiness، وأعد 503 عند عدم جاهزية قاعدة البيانات.

### F-21 — لا يوجد graceful shutdown لـ Prisma والاتصالات

**الملفات:** `src/prisma.ts:1-5`, `src/index.ts:1351-1353`

لا توجد handlers لـ SIGTERM/SIGINT لإغلاق Prisma وBaileys/Telegraf. هذا يسبب اتصالات معلقة أثناء deploy.

### F-22 — فحص الحالات والبيانات في Warranty غير كافٍ

**الملفات:** `src/index.ts:833-845`, `src/warrantyService.ts:154-169,186-197`

`warrantyMonths` قد يكون سالباً أو غير محدود، و`status` وticket status يقبلان أي string. أضف enums/allow-list وقيوداً رقمية.

---

## بنود منخفضة وتحسينات

### F-23 — `strict: false` و`noImplicitAny: false`

**الملف:** `tsconfig.json:8,12`

هذا يخفي أخطاء أنواع كثيرة، ويتضح ذلك من كثرة `any` في المسارات والخدمات. ابدأ تدريجياً بـ `noImplicitAny`, `strictNullChecks`, ثم `strict`.

### F-24 — وجود lockfiles لمديرَي npm وpnpm

**الملفات:** `package-lock.json`, `pnpm-lock.yaml`

Docker وscripts تستخدم pnpm بينما التشغيل المحلي يستخدم npm أحياناً. هذا يسبب اختلاف شجرة الاعتماديات.

**الإصلاح:** اختيار مدير واحد وحذف lockfile الآخر بعد توحيد CI/Docker/scripts.

### F-25 — `services/webhookService.ts` نسخة قديمة غير مستخدمة

**الملف:** `src/services/webhookService.ts:1-9`

يحتوي على تحقق قديم من `VERIFY_TOKEN` و`APP_SECRET` ولا يستخدم HMAC raw body. وجوده يسبب drift واحتمال استخدامه خطأً مستقبلاً. احذفه أو استبدله بتصدير middleware الرسمي من `api/middleware`.

### F-26 — `CustomerService` يعيد `orders: any[]`

**الملف:** `src/customerService.ts:12`

استخدم Prisma payload type أو DTO allow-list بدلاً من `any`، خصوصاً لأن سجل الطلب يحتوي بيانات شخصية وأسعاراً داخلية.

### F-27 — تسجيل أرقام العملاء والنصوص في Logs

**الملفات:** `src/whatsappService.ts:50,504,513,570`, `src/adminNotifier.ts:56,82,130,157,172`

بعض Logs تحتوي رقم الهاتف، نص العميل، العنوان، وربما تفاصيل الطلب. قلل PII في production، استخدم request/event IDs وmasking.

### F-28 — تنبيهات الإدارة تُرسل بيانات شخصية كاملة

**الملف:** `src/adminNotifier.ts:91-103,140-152`

هذا قد يكون مقصوداً، لكنه يحتاج retention/access policy وتأكيد أن `ADMIN_CHAT_ID` شات خاص موثوق، وليس مجموعة واسعة.

### F-29 — الاعتماد على `Math.random()` لأكواد المقايسات والضمان

**الملفات:** `src/quotationService.ts:126`, `src/warrantyService.ts:33`

الأكواد ليست secrets، لكن يمكن استخدام `crypto.randomInt` وتقوية uniqueness. يجب أيضاً التعامل مع collision عبر unique constraint/retry.

### F-30 — واجهة React تخزن JWT في localStorage

**الملفات:** `frontend/src/LoginPage.tsx:40-41`, `frontend/src/main.tsx:5-24`

هذا يجعل token قابلاً للسرقة عند XSS. لا يوجد `dangerouslySetInnerHTML` في الفحص، لذلك الخطر أقل حالياً، لكن الأفضل cookie HttpOnly/Secure/SameSite إن كان النشر يسمح بذلك.

---

## Facebook/Meta تحديداً

المسار الرسمي الحالي في `src/api/webhook/facebook.ts` يستخدم raw body وHMAC في `verifyWebhook.ts`، وهذا صحيح مبدئياً. كما أن ACK السريع في `handleEvents.ts:33-42` صحيح ويمنع retries بسبب بطء Gemini.

لكن عدم الرد على التعليقات لا يمكن إثباته من البناء وحده. عند التشغيل يجب تسجيل الحد الأدنى التالي فقط:

```text
Facebook webhook received
Facebook feed change received
Facebook comment auto-reply failed
Facebook Graph API request failed
```

يجب التحقق من أن الحدث يحتوي `field=feed`, `item=comment`, `verb=add`, و`comment_id/message`. كما يجب التأكد من Meta permissions مثل `pages_manage_engagement`, `pages_read_engagement`, اشتراك `feed`, وتثبيت التطبيق على الصفحة. لا تطبع payload كاملاً في الإنتاج.

---

## توصية ترتيب الإصلاح

1. تدوير وحذف أسرار `.secrets/production-credentials.txt` والتحقق من Git history.
2. إصلاح تحميل dotenv قبل `adminNotifier`.
3. إصلاح transaction المخزون وحذف الطلب وفصل `force delete` إلى archive.
4. قصر `/api/products` على allow-list للأدوار غير الإدارية.
5. جعل تحويل المقايسة idempotent/atomic.
6. توحيد Render/Docker/`.env` على قاعدة واحدة وإضافة Meta env vars.
7. إضافة readiness وgraceful shutdown وtimeout للتكاملات.
8. إضافة TTL لجلسات Telegram وتقليل PII في Logs.
9. حذف المسارات والخدمات القديمة غير المستخدمة.
10. رفع TypeScript strictness وتوحيد package manager.

## خلاصة الاختبارات

| الاختبار | النتيجة |
|---|---|
| Backend `npm run build` | ناجح |
| Frontend `npm run build` | ناجح |
| `npx prisma validate` | ناجح |
| `npx prisma migrate status` | فشل اتصال P1001 لأن PostgreSQL غير متاح على `localhost:5433` وقت الفحص |
| `npm audit --omit=dev` | لم يكتمل بسبب فشل اتصال npm advisory endpoint |
| فحص أسرار نصية | تم العثور على ملف `.secrets/production-credentials.txt` وحقول أسرار يجب تدويرها |
| فحص مسارات Messenger | المسار اليدوي غير مركب في `index.ts` |
