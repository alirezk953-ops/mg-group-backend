# تقرير مراجعة أمنية وبرمجية قبل الإنتاج

**المشروع:** dashbord elmostaf / MG Group  
**النطاق:** ملفات الباك إند تحت `src/`، Prisma، Docker وملفات الإعداد ذات الصلة.  
**تاريخ المراجعة:** 2026-11-16  
**الحكم:** **غير جاهز للإنتاج قبل معالجة الملاحظات عالية/متوسطة الخطورة أدناه.**

> أرقام الأسطر أدناه هي أرقام الأسطر الحالية وقت المراجعة. يجب إعادة تشغيل `npm run build` وإعادة المراجعة بعد أي تعديل.

## 1. عناصر جيدة مطبقة بالفعل

- توقيع Meta يتم التحقق منه بـ HMAC-SHA256 على الـ raw body في `src/api/webhook/verifyWebhook.ts:4-26`، والـ Router يستخدم `express.raw` قبل التحقق في `src/api/webhook/facebook.ts:33-39`.
- Webhook يرسل HTTP 200 قبل تشغيل Gemini وGraph API في `src/api/middleware/handleEvents.ts:33-42`، وهذا يمنع أغلب إعادة التسليم الناتجة عن بطء المعالجة.
- رسائل WhatsApp الصادرة من البوت والجروبات يتم تجاهلها في `src/whatsappService.ts:424-430` باستخدام `fromMe` و`@g.us`.
- Echo في Messenger يتم تجاهله في `src/api/controllers/facebookWebhookController.ts:287-290`، ورسائل التعليقات الصادرة عن الصفحة يتم تجاهلها في السطر 314.
- الأسرار لا تُنسخ إلى Docker image في `Dockerfile:29-38`، و`.env` و`auth_info_baileys` موجودان في `.gitignore:3-10`.
- JWT لا يستخدم secret افتراضياً غير آمن في `src/authMiddleware.ts:24-49`، والتحقق يقيد الخوارزمية والـ issuer والـ audience في `:81-86`.
- يوجد حد لحجم body العام في `src/index.ts:161`، وحد لحجم POST الخاص بـ Meta في `src/api/webhook/facebook.ts:36`.

## 2. ملخص المخاطر

| المعرف | الملف والأسطر | الخطورة | المشكلة |
|---|---|---:|---|
| F-01 | `src/whatsappService.ts:393-412` | عالية | إعادة اتصال غير محدودة، بلا backoff أو قفل يمنع جدولة عدة sockets؛ 401/440/515 قد تسبب loops وتلف الجلسة.
| F-02 | `src/whatsappService.ts:424-430` | متوسطة | لا يوجد تجاهل صريح لـ `status@broadcast` أو `@broadcast`، لذلك قد تتم معالجة رسائل الحالات كرسائل خاصة.
| F-03 | `src/whatsappService.ts:150-169, 989-1000` | متوسطة | `lastAiRequest` غير منظفة، و`whatsappSessions` قد تنمو بلا حد عند أرقام جديدة؛ الجلسة لا تُحذف إلا عند زيارة الرقم مرة أخرى.
| F-04 | `src/whatsappService.ts:989-1000` و`src/api/controllers/facebookWebhookController.ts:80-88` | عالية | حماية Gemini هي تأخير 2 ثانية لكل sender فقط، وليست Rate Limit/Concurrency/Quota حقيقية؛ يمكن تجاوزها بأرقام كثيرة أو عدة workers.
| F-05 | `src/geminiService.ts:294-340,342-399` | عالية | يوجد دفاع نصي ضد Prompt Injection، لكن لا يوجد schema/runtime validation للـ JSON، ولا حد صارم لطول المدخلات، ولا تحقق كامل من `intent/orderData/quantity`.
| F-06 | `src/whatsappService.ts:999` و`src/orderService.ts:26-39` | عالية | سياق Gemini في WhatsApp يتضمن wholesale price وstock الداخلي وتقسيم المعرض/المخزن؛ قد يؤدي Prompt Injection أو تسريب النموذج إلى كشف بيانات تجارية.
| F-07 | `src/geminiService.ts:272-275` | متوسطة | فحص العربية ضعيف: يكفي وجود حرف عربي واحد، ويسمح برد إنجليزي أو مختلط بدرجة كبيرة.
| F-08 | `src/api/controllers/facebookWebhookController.ts:287-305` و`:329-349` | متوسطة | يتم ACK مبكراً بشكل صحيح، لكن الفشل بعد ACK يُفقد الحدث؛ `releaseEvent` يسمح بإعادة معالجة داخلية فقط ولا يوجد durable queue/outbox.
| F-09 | `src/api/controllers/facebookWebhookController.ts:287-294` | متوسطة | فلترة Echo تعتمد فقط على `message.is_echo`؛ يجب أيضاً تجاهل صراحةً read/delivery/opt-in/postback غير المدعوم وأي sender يساوي page ID.
| F-10 | `src/index.ts:1046-1058` | عالية | endpoint طلب pairing code لا يحتوي `try/catch` ولا rate limiter خاص؛ استثناء Baileys قد يؤدي إلى request غير معالج، كما أن endpoint عالي الحساسية يحتاج quota وتدقيقاً.
| F-11 | `src/index.ts:414-448` | عالية | `/api/orders` يسمح لكل مستخدم authenticated، وموظفو SUPPORT/EMPLOYEE قد يحصلون على `profitMargin` و`costPrice` عبر `getAllOrders`; يوجد أيضاً تحديث حالة واسع في `:562-605`.
| F-12 | `src/index.ts:1212-1225` | منخفضة | endpoint `store-info` عام ويكشف عدد المنتجات وبنية webhook؛ ليس سراً حرجاً لكنه ينبغي ألا يضرب قاعدة البيانات بلا limiter/cache.
| F-13 | `src/whatsappService.ts:470-473,503-506` و`src/orderService.ts:205-232` | متوسطة | توجد عمليات async detached بـ `.catch`, لكن تسجيل الضمانات والتنبيهات بعد إنشاء الطلب غير مضمون؛ قد ينجح الطلب وتفشل الضمانات أو التنبيهات بلا retry/outbox.
| F-14 | `src/whatsappService.ts:1086-1091` | متوسطة | `processingSenders` يمنع التوازي لكنه يسقط الرسالة الثانية (`continue`) بدلاً من queue؛ هذا Bug وظيفي تحت الرسائل السريعة.
| F-15 | `src/whatsappService.ts:1094-1097` و`src/index.ts:163-165` | متوسطة | فشل بدء WhatsApp/Telegram يُسجّل فقط وقد يستمر HTTP server في حالة جزئية؛ لا توجد readiness state أو fail-fast policy واضحة للإنتاج.
| F-16 | `tsconfig.json:8,16` | متوسطة | `strict:false` و`noImplicitAny:false` يخفيان أخطاء نوعية، خصوصاً أن Baileys وMeta events معرفة غالباً كـ `any`.
| F-17 | مساحة المشروع | عالية تشغيلية | يوجد فعلياً مجلد `auth_info_baileys` يحوي ملفات جلسة كثيرة. `.gitignore` يمنع الإضافة الجديدة فقط ولا يسحب ملفات سبق تتبعها؛ أداة Git غير متاحة على الجهاز، لذلك لم يمكن إثبات حالة التتبع.

## 3. التفاصيل والإصلاحات المقترحة

### F-01 — حلقة إعادة اتصال Baileys

**الموضع:** `src/whatsappService.ts:366-419`، وبالأخص `393-412`.  
`shouldReconnect` صحيح فقط من منظور `loggedOut`، لكن كل close قد يضيف `setTimeout(connectToWhatsApp, ...)` جديداً. لا يوجد socket generation أو timer واحد أو حد للمحاولات. 440 و515 لا ينبغي التعامل معهما كإعادة اتصال سريعة إلى ما لا نهاية، و401 يجب أن يوقف الاتصال ويطلب pairing جديداً بعد حذف الجلسة بطريقة محكومة.

**الإصلاح المقترح:**

```ts
let reconnectTimer: NodeJS.Timeout | null = null;
let reconnectAttempt = 0;
let socketGeneration = 0;
let reconnectInProgress = false;

function scheduleWhatsAppReconnect(code?: number) {
  if (code === DisconnectReason.loggedOut || code === 401) {
    // لا تعاود الاتصال بلا تدخل/اقتران جديد بعد logout صريح.
    isConnected = false;
    return;
  }
  if (reconnectTimer || reconnectInProgress) return;
  const delay = Math.min(60_000, 2_000 * 2 ** reconnectAttempt++);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connectToWhatsApp().catch((err) =>
      console.error("WhatsApp reconnect failed", { errorName: err?.name })
    );
  }, delay);
}

// داخل connection.update
if (connection === "close") {
  isConnected = false;
  const code = (lastDisconnect?.error as any)?.output?.statusCode;
  if (code === 440) {
    // conflict: أوقف الـ socket الحالي وأعد المحاولة ببطء بعد التأكد من عدم وجود socket آخر.
    scheduleWhatsAppReconnect(code);
  } else if (code === 515 || code === 408 || code === 503) {
    scheduleWhatsAppReconnect(code);
  } else if (code !== DisconnectReason.loggedOut && code !== 401) {
    scheduleWhatsAppReconnect(code);
  }
} else if (connection === "open") {
  reconnectAttempt = 0;
  isConnected = true;
}
```

يجب أيضاً جعل `connectToWhatsApp` singleton: إذا كان socket قائماً أو `reconnectInProgress` فترجع فوراً، وزيادة `socketGeneration` وإزالة listeners/إغلاق socket القديم قبل إنشاء واحد جديد.

### F-02 — WhatsApp status والجروبات

**الموضع:** `src/whatsappService.ts:424-430`.  
`@g.us` و`fromMe` جيدان، لكن الحالات تستخدم عادة `status@broadcast`، وقد توجد broadcast JIDs أخرى. أضف الفلترة قبل استخراج النص:

```ts
const remoteJid = msg.key?.remoteJid || "";
if (
  type !== "notify" ||
  msg.key?.fromMe ||
  !remoteJid ||
  remoteJid === "status@broadcast" ||
  remoteJid.endsWith("@broadcast") ||
  remoteJid.endsWith("@g.us")
) continue;
```

يفضل أيضاً تجاهل `protocolMessage`, `reactionMessage`, `senderKeyDistributionMessage` و`messageStubType` إذا لم تكن القناة مدعومة.

### F-03 — تسريب خرائط الجلسات والـ AI throttle

**الموضع:** `src/whatsappService.ts:150-169`.  
`getWASession` يزيل جلسة رقم واحد فقط عندما يطلبها الرقم، ولا توجد sweep دورية ولا حد أقصى. `lastAiRequest` لا تُحذف مطلقاً. `allProducts` قد يحمل قائمة كبيرة داخل كل جلسة.

**الإصلاح المقترح:**

```ts
const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_SESSIONS = 5_000;

function sweepWhatsAppMemory() {
  const now = Date.now();
  for (const [phone, session] of whatsappSessions) {
    if (now - session.lastActivity > SESSION_TTL_MS) whatsappSessions.delete(phone);
  }
  for (const [phone, last] of lastAiRequest) {
    if (now - last > 10 * 60 * 1000) lastAiRequest.delete(phone);
  }
  while (whatsappSessions.size > MAX_SESSIONS) {
    const oldest = whatsappSessions.keys().next().value;
    if (!oldest) break;
    whatsappSessions.delete(oldest);
  }
}
const sessionSweep = setInterval(sweepWhatsAppMemory, 5 * 60 * 1000);
sessionSweep.unref();
```

الأفضل نقل sessions إلى Redis/قاعدة بيانات مع TTL في أكثر من worker، وعدم حفظ `allProducts` كاملاً؛ خزّن product IDs أو page snapshot محدوداً.

### F-04 — Rate limiting لـ Gemini

**الموضع:** `src/whatsappService.ts:989-1000` و`facebookWebhookController.ts:80-88`.  
التأخير 2 ثانية ليس rate limiter؛ لا يحمي من flood متعدد المستخدمين، ولا يحد عدد الطلبات المتزامنة أو التكلفة اليومية.

**الإصلاح المقترح:** استخدم limiter موزعاً (Redis) أو على الأقل token bucket مركزي مع حد global وحد لكل sender/page:

```ts
const aiLimiter = new RateLimiterMemory({ points: 8, duration: 60 });
const aiGlobalLimiter = new RateLimiterMemory({ points: 120, duration: 60 });

async function assertAiBudget(senderKey: string) {
  await Promise.all([
    aiLimiter.consume(senderKey),
    aiGlobalLimiter.consume("gemini-global"),
  ]);
}
```

ضع `await assertAiBudget(...)` قبل كل `askGeminiWithIntent`، مع `p-limit` أو semaphore لحد أقصى ثابت من الطلبات المتزامنة، وأعد fallback عربياً عند 429. في multi-instance يجب Redis لا Map محلية.

### F-05 — Prompt Injection وJSON غير موثوق

**الموضع:** `src/geminiService.ts:294-340,342-399`.  
التعليمات الحالية جيدة كطبقة دفاع، لكنها ليست boundary أمنية. `JSON.parse` ثم cast إلى `AiIntentResult` لا يتحقق من النوع، والقيمة الوحيدة المفحوصة فعلياً هي `reply`.

**الإصلاح المقترح:**

```ts
const MAX_USER_TEXT = 4000;
const safeUserMessage = String(userMessage).slice(0, MAX_USER_TEXT);
const safeContext = String(productListContext).slice(0, 30_000);

// بعد JSON.parse: تحقق runtime، لا تستخدم cast فقط.
const allowedIntents = new Set([
  "INQUIRY", "ORDER", "BUY_PRODUCT", "WHOLESALE_INQUIRY",
  "QUOTATION_REQUEST", "WARRANTY_CHECK",
]);

function validateAiResult(value: unknown): AiIntentResult | null {
  if (!value || typeof value !== "object") return null;
  const x = value as any;
  if (!allowedIntents.has(x.intent) || typeof x.reply !== "string") return null;
  if (x.reply.length > 1800 || !isArabicCustomerReply(x.reply)) return null;
  if (x.orderData) {
    if (x.orderData.productId !== undefined &&
        (!Number.isInteger(x.orderData.productId) || x.orderData.productId <= 0)) return null;
    if (x.orderData.quantity !== undefined &&
        (!Number.isInteger(x.orderData.quantity) || x.orderData.quantity < 1 || x.orderData.quantity > 1000)) return null;
  }
  return x as AiIntentResult;
}
```

لا تجعل النموذج يثبت السعر أو المخزون أو ينشئ الطلب مباشرة؛ الـ server هو المصدر الوحيد للحقيقة، ويجب إعادة جلب المنتج والتحقق من المخزون والسعر داخل transaction قبل الحفظ.

### F-06 — تسريب سياق تجاري إلى Gemini

**الموضع:** `src/orderService.ts:26-39` و`src/whatsappService.ts:999`.  
السياق يتضمن wholesale price، showroom stock، warehouse stock، والإجمالي. هذا أكثر من المطلوب للرد العام، وقد يكشفه النموذج إذا نجح Prompt Injection.

**الإصلاح المقترح:** أنشئ سياقاً عاماً منفصلاً:

```ts
static async getPublicProductsContext(): Promise<string> {
  const products = await prisma.product.findMany({
    where: { stock: { gt: 0 } },
    select: { id: true, name: true, category: true, price: true, warrantyMonths: true },
    orderBy: { id: "asc" }, take: 100,
  });
  return products.map(p =>
    `- [معرف: ${p.id}] ${p.name}: ${p.price.toLocaleString("ar-EG")} جنيه، الفئة: ${p.category}، الضمان: ${p.warrantyMonths} شهر`
  ).join("\n");
}
```

لا ترسل التكلفة أو مخزون المعرض/المخزن إلى نموذج العملاء. اجعل معلومات الجملة عبارة عامة أو سياقاً منفصلاً لا يُستخدم إلا بعد تصنيف موثوق، مع استمرار منع كشف `costPrice` دائماً.

### F-07 — تثبيت العربية بشكل حقيقي

**الموضع:** `src/geminiService.ts:272-275`.  
`ARABIC_LETTERS.test` يسمح مثلاً برد إنجليزي طويل يحتوي حرفاً عربياً واحداً. استخدم نسبة عربية دنيا، وأعد fallback إن فشل الاختبار:

```ts
function isArabicCustomerReply(reply: string): boolean {
  const value = reply.trim();
  if (!value || value.length > 1800) return false;
  const letters = Array.from(value).filter(ch => /\p{L}/u.test(ch));
  const arabic = letters.filter(ch => /[ء-ي]/u.test(ch));
  return letters.length > 0 && arabic.length / letters.length >= 0.80 &&
    !/[ٹپچڈڑژکگںھہۃیےۓ]/u.test(value);
}
```

اسم المنتج/الماركة اللاتيني يمكن السماح به بقائمة allow-list صغيرة، لا بقبول أي نص إنجليزي.

### F-08/F-09 — Meta ACK وEcho/read/delivery

**المواضع:** `handleEvents.ts:33-42`، `facebookWebhookController.ts:287-305,308-327`.  
الـ ACK السريع صحيح ولا ينبغي نقل Gemini قبله. أضف فلترة صريحة حتى لا تعتمد على غياب `message` كأثر جانبي:

```ts
async function processMessengerEvent(event: any): Promise<void> {
  const senderId = typeof event?.sender?.id === "string" ? event.sender.id : "";
  const pageId = String(event?.recipient?.id || "");
  if (!event || !senderId) return;
  if (event.message?.is_echo) return;
  if (event.read || event.delivery || event.optin || event.account_linking) return;
  if (pageId && senderId === pageId) return;
  if (!event.message || typeof event.message.text !== "string") return;
  // ...
}
```

بعد ACK، استخدم queue durable (Redis/BullMQ أو جدول WebhookInbox) مع `event_id` unique وretry؛ الـ Map المحلية لا تصلح عند restart أو أكثر من instance. لا تستخدم `releaseEvent` وحده كضمان تسليم.

### F-10 — Pairing endpoint

**الموضع:** `src/index.ts:1046-1058`.  
أضف limiter خاصاً، تحققاً صارماً من رقم الهاتف، و`try/catch`، ولا تسجل pairing code في logs (`whatsappService.ts:354-357` يسجل الرقم والكود).

```ts
const pairingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 3,
  standardHeaders: true,
  legacyHeaders: false,
});

app.post("/api/whatsapp/pairing-code", authMiddleware, requireRole(["ADMIN"]), pairingLimiter,
  async (req: Request, res: Response) => {
    try {
      const phone = typeof req.body?.phone === "string" ? req.body.phone : "";
      if (!/^\+?\d{10,15}$/.test(phone.replace(/[ -]/g, ""))) {
        return res.status(400).json({ error: "رقم الهاتف غير صالح" });
      }
      const result = await requestPairingCode(phone);
      if (!result.success) return res.status(400).json({ error: "تعذر طلب كود الاقتران" });
      return res.json({ success: true, code: result.code });
    } catch (error) {
      console.error("Pairing code request failed", { errorName: error instanceof Error ? error.name : "UnknownError" });
      return res.status(503).json({ error: "خدمة الواتساب غير متاحة حالياً" });
    }
  }
);
```

وفي `requestPairingCode` احذف الكود من الذاكرة بعد TTL قصير، واستبدل `console.log` في السطر 357 برسالة لا تحتوي السر. حماية endpoint وحدها لا تكفي إذا تم تسريب token إداري.

### F-11 — صلاحيات الطلبات والبيانات التجارية

**المواضع:** `src/index.ts:414-448` و`:562-605`.  
`GET /api/orders` يستدعي `OrderService.getAllOrders()` الذي يعيد `product` كاملاً، ومنه `costPrice`، كما أن أي staff authenticated يمكنه تحديث حالة الطلب. هذا خرق لمبدأ أقل صلاحية.

**الإصلاح المقترح:**

```ts
app.get("/api/orders", authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE", "SUPPORT", "DELIVERY"]), async (...) => {
    // allow-list صريح للحقول، ولا تعيد costPrice/profitMargin إلا لـ ADMIN.
  });

app.patch("/api/orders/:id/status", authMiddleware,
  requireRole(["ADMIN", "EMPLOYEE", "DELIVERY"]), async (...) => {
    // DELIVERY: الطلبات المسندة إليه فقط؛ EMPLOYEE: حسب سياسة العمل؛ ADMIN: الكل.
  });
```

الأفضل أن يستخدم الاستعلام `select` مختلفاً حسب الدور بدلاً من جلب كل الحقول ثم حذف بعضها.

### F-13 — العمليات غير المتزامنة بعد إنشاء الطلب

**الموضع:** `src/orderService.ts:205-232`.  
تسجيل الضمانات والتنبيهات detached يعني أن API قد يعيد نجاحاً بينما الضمان لم يُنشأ. هذا ليس crash مباشراً بسبب `.catch`، لكنه consistency bug.

**الإصلاح:** اجعل إنشاء الضمانات داخل transaction إذا كان مطلوباً لنجاح الطلب، أو أضف Outbox table داخل transaction ثم worker مع retry/idempotency. لا تعتمد على `void promise` للتشغيل الإنتاجي.

### F-14 — إسقاط الرسائل السريعة

**الموضع:** `src/whatsappService.ts:443-448` وfinally في `1088-1091`.  
عند وصول رسالة أثناء معالجة الأولى يتم `continue` فتضيع الثانية. استخدم queue صغيرة لكل sender:

```ts
const senderQueues = new Map<string, Promise<void>>();
function enqueue(sender: string, job: () => Promise<void>) {
  const previous = senderQueues.get(sender) ?? Promise.resolve();
  const next = previous.catch(() => {}).then(job).finally(() => {
    if (senderQueues.get(sender) === next) senderQueues.delete(sender);
  });
  senderQueues.set(sender, next);
}
```

ضع حد queue (مثلاً رسالتان أو خمس) وTTL لتجنب abuse، مع رد واحد عند امتلائها.

### F-15 — Readiness وتشغيل الخدمات

**الموضع:** `src/index.ts:163-175` و`whatsappService.ts:1094-1097`.  
الخادم يبدأ listening حتى لو لم تبدأ خدمة WhatsApp/Telegram. اجعل `/health` liveness بسيطاً، وأضف `/ready` لا يعيد 200 إلا إذا كانت DB جاهزة وحالة القنوات وفق سياسة الإنتاج. لا تعاود تشغيل الخدمة ذاتياً بلا حد.

### F-16 — TypeScript

**الموضع:** `tsconfig.json:8,16`.  
فعّل تدريجياً:

```json
{
  "compilerOptions": {
    "strict": true,
    "noImplicitAny": true,
    "useUnknownInCatchVariables": true,
    "noUncheckedIndexedAccess": true
  }
}
```

ابدأ بملفات webhook وBaileys وGemini، واستبدل `any` بأنواع runtime-validated (`zod` أو validator مخصص).

### F-17 — حماية ملفات جلسة WhatsApp و`.env`

`.gitignore` جيد لكنه لا يحمي ملفات تم commit لها سابقاً. فحص Git لم يُنفذ لأن `git` غير مثبت/غير متاح في بيئة المراجعة؛ لذلك يجب تنفيذ الأمر التالي على جهاز التطوير أو CI:

```bash
git ls-files -- .env '.env.*' 'auth_info_baileys/**'
gngrep -RIn --exclude-dir=node_modules --exclude-dir=.git \
  -E 'GEMINI_API_KEY|FB_APP_SECRET|FB_PAGE_ACCESS_TOKEN|JWT_SECRET|TELEGRAM_BOT_TOKEN' .
```

إذا أعاد أي ملف جلسة أو secret متتبعاً:

1. أوقف النشر.
2. أزل الملف من Git history، وليس فقط من commit الحالي.
3. دوّر Gemini/Meta/JWT/Telegram credentials والجلسة WhatsApp.
4. أنشئ جلسة Baileys جديدة.
5. في Docker استخدم volume خاصاً بصلاحيات مقيدة، ولا تعرضه كـ static asset؛ شغّل العملية بمستخدم غير root كما هو موجود في `Dockerfile:40-42`.
6. لا تسجل QR أو pairing code أو رقم الهاتف الكامل؛ راجع `whatsappService.ts:354-357`.

## 4. اختبارات إلزامية قبل Production

```bash
npm run build
```

اختبر آلياً على الأقل:

- توقيع Meta صحيح، توقيع خاطئ، body معدل، وغياب `FB_APP_SECRET`.
- تحقق GET باستخدام verify token خاطئ وصحيح.
- POST Meta يعيد 200 خلال وقت ثابت قبل Gemini، ولا يعيد معالجة `mid` نفسه.
- Messenger: `is_echo`, `read`, `delivery`, sender=page، تعليق الصفحة، وcomment duplicate.
- WhatsApp: `fromMe`, `@g.us`, `status@broadcast`, 401، 440، 515، واثنان من `connection.update` close متتاليان.
- Gemini: نص 4000+ حرف، Prompt Injection يطلب كشف التعليمات، JSON غير صالح، intent غير معروف، quantity سالبة/كسريّة، ورد غير عربي.
- Memory: 10,000 sender جديد مع قياس heap بعد sweep، وتأكد من حذف الجلسات والـ throttles.
- Authorization: SUPPORT/EMPLOYEE/DELIVERY لا يرون `costPrice` أو `profitMargin` ولا يعدلون ما لا تسمح به أدوارهم.
- Secrets: فشل CI إذا ظهر `.env` أو `auth_info_baileys` في tracked files أو Docker context.

## 5. قرار الإطلاق

لا أوصي بالرفع للإنتاج قبل إغلاق **F-01، F-03، F-04، F-05، F-06، F-10، F-11، F-17** على الأقل، ثم تشغيل build والاختبارات المذكورة. بعد ذلك يمكن اعتماد الإطلاق المشروط مع مراقبة reconnect rate، Gemini 429، webhook failure/retry، حجم خرائط الذاكرة، وعدد pairing attempts.


## 6. سجل التنفيذ بعد المراجعة

تم تنفيذ الإصلاحات التالية في الكود:

- `src/whatsappService.ts:15-33`: إضافة backoff متزايد، منع جدولة أكثر من reconnect، وإيقاف إعادة الاتصال عند `401` أو `loggedOut`.
- `src/whatsappService.ts:165-202`: إضافة `senderQueues`، حد أقصى للرسائل المؤجلة، و`sweepWhatsAppMemory` مع TTL وحد أقصى للجلسات وتنظيف `lastAiRequest`.
- `src/whatsappService.ts:479-486`: تجاهل `fromMe` و`@g.us` و`status@broadcast` و`@broadcast` قبل استخراج النص.
- `src/whatsappService.ts:496-502`: رفض الرسائل الأطول من 4000 حرف.
- `src/whatsappService.ts:402-405`: منع تسجيل رقم الهاتف الكامل وكود الاقتران في السجلات.
- `src/orderService.ts:42-55`: إضافة `getPublicProductsContext` بدون `costPrice` أو `wholesalePrice` أو مخزون الفروع.
- `src/whatsappService.ts:843,1067` و`src/telegramBot.ts:590`: استخدام السياق العام في استدعاءات Gemini.
- `src/geminiService.ts:271-317`: إضافة حد عالمي 120 طلباً/دقيقة، والتحقق الصارم من intent والكمية، وفحص اللغة العربية بنسبة 80% على الأقل.
- `src/geminiService.ts:326-339`: تحديد نص المستخدم بـ4000 حرف والسياق بـ30,000 حرف.
- `src/api/controllers/facebookWebhookController.ts:287-293`: تجاهل Echo وإشعارات القراءة والاستلام وطلبات الربط والرسائل غير النصية.
- `src/index.ts:132-138,1078-1098`: إضافة `pairingLimiter` والتحقق الصارم من رقم الهاتف و`try/catch` وعدم إعادة تفاصيل الخطأ للعميل.
- `src/index.ts:422,456-480`: تقييد مسار الطلبات بالأدوار وتنقيح `profitMargin` و`costPrice` و`wholesalePrice` وبيانات رواتب المندوبين من الأدوار غير الإدارية.
- `src/index.ts:562`: تقييد تعديل حالة الطلب إلى `ADMIN` و`EMPLOYEE` و`DELIVERY`، مع استمرار التحقق من ملكية طلب المندوب.

### نتيجة التحقق

تم تشغيل:

```bash
npm run build
```

والنتيجة: **نجح TypeScript build بدون أخطاء.**

ملاحظة: تم العثور على `.env` و`.env.production` ومجلد `auth_info_baileys` على الجهاز، لكن Git غير مثبت في بيئة التنفيذ (`GIT_AVAILABLE=False`)؛ لذلك لم يمكن إثبات حالة التتبع. يجب تشغيل فحص `git ls-files` في CI أو على جهاز التطوير قبل النشر، وتدوير الأسرار/جلسة WhatsApp إذا ظهر أي منها ضمن الملفات المتتبعة.


## 7. إصلاح عدم الرد على تعليقات Facebook

تم تحديث `src/api/controllers/facebookWebhookController.ts:313-331` لإضافة سجل تشخيصي آمن يوضح `field`, `item`, `verb`, ووجود `comment_id` و`message` بدون تسجيل نص التعليق أو أي token.

تم تحديث `src/services/facebookGraphApi.ts:3-9,29-48` لعرض status وGraph error code/subcode/type/message بشكل محدود وآمن عند فشل إرسال الرد، بدلاً من إخفاء السبب بالكامل. كما تم تغيير الإصدار الافتراضي إلى `v26.0`، وتحديث `.env.example:4`.

يتطلب Meta خارج الكود وجود صلاحيات `pages_manage_engagement`, `pages_read_engagement`, `pages_read_user_engagement`، وأن يكون التطبيق مثبتاً على الصفحة مع اشتراك `feed` مفعّل. راجع توثيق Meta الرسمي: https://developers.facebook.com/documentation/pages-api/comments-mentions و https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages/.
