import prisma from "../../prisma";
import {
  askGeminiWithIntent,
  extractPhoneFromText,
  findProductByName,
  extractOrderFromFreeText,
} from "../../geminiService";
import { OrderService } from "../../orderService";
import { replyToFacebookComment, sendMessengerText } from "../../services/facebookGraphApi";
import { botStateClaim, botStateDelete, botStateGet, botStateSet } from "../../botStateStore";

type WebhookPayload = { object?: unknown; entry?: any[] };
type Channel = "messenger" | "comment";

const MAX_EVENTS_PER_DELIVERY = 100;

// عبارات التأكيد الكاذبة المحظورة في ردود الـ AI قبل أن يتم تسجيل الطلب فعلاً في الـ DB
const FALSE_CONFIRMATION_PATTERNS = [
  /أكدنا\s*طلبك/,
  /أكدت\s*طلبك/,
  /تم\s*(تأكيد|تسجيل|حجز)\s*طلبك/,
  /طلبك\s*(اتسجل|اتأكد|جاهز)/,
  /سجلنا\s*طلبك/,
  /طلبك\s*مؤكد/,
];

function sanitizeAiReply(reply: string): string {
  for (const pattern of FALSE_CONFIRMATION_PATTERNS) {
    if (pattern.test(reply)) {
      // استبدل الرد بطلب بيانات الطلب خطوة بخطوة
      return "أهلاً بك يا فندم! عشان نكمل الطلب صح، محتاج اسمك بالكامل أولاً 📝";
    }
  }
  return reply;
}
const EVENT_DEDUPE_TTL_MS = 24 * 60 * 60 * 1000;
const processedEvents = new Map<string, number>();
const MESSENGER_ORDER_SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_MESSENGER_ORDER_SESSIONS = 5000;

type MessengerOrderStep = "quantity" | "name" | "address" | "phone" | "confirm";
interface MessengerOrderSession {
  step: MessengerOrderStep;
  productId: number;
  productName: string;
  quantity: number;
  stock: number;
  retailPrice: number;
  wholesalePrice: number | null;
  customerName?: string;
  customerAddress?: string;
  customerPhone?: string;
  expiresAt: number;
}

const messengerOrderSessions = new Map<string, MessengerOrderSession>();

async function claimEvent(key: string): Promise<boolean> {
  return botStateClaim(`fb:dedupe:${key}`, "fb_dedupe", EVENT_DEDUPE_TTL_MS);
}

async function releaseEvent(key: string): Promise<void> {
  await botStateDelete(`fb:dedupe:${key}`);
}

async function buildPublicInventoryContext(): Promise<string> {
  try {
    const products = await prisma.product.findMany({
    where: { stock: { gt: 0 }, isActive: true },
      select: { id: true, name: true, category: true, price: true, stock: true, warrantyMonths: true },
      orderBy: { name: "asc" },
      take: 100,
    });

    if (!products.length) return "لا توجد منتجات متاحة حالياً في المخزون.";
    return products
      .map((product) =>
        `- [معرف: ${product.id}] ${product.name}: ${product.price.toLocaleString("en-US")} جنيه مصري | الفئة: ${product.category} | المتاح: ${product.stock} | الضمان: ${product.warrantyMonths} شهر`
      )
      .join("\n");
  } catch (error) {
    console.error("Facebook auto-reply inventory lookup failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return "تعذر التحقق من المخزون والأسعار الآن؛ لا تؤكد أي سعر أو توفر غير موجود في البيانات.";
  }
}

function limitReply(reply: string, maxCodePoints: number): string {
  const cleaned = reply.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();
  const chars = Array.from(cleaned);
  return chars.length > maxCodePoints ? `${chars.slice(0, maxCodePoints - 1).join("")}…` : cleaned;
}

async function generateReply(text: string, channel: Channel): Promise<string> {
  const productContext = await buildPublicInventoryContext();
  const safePrompt = channel === "comment"
    ? `${text}\n\nملاحظة للقناة: هذا تعليق عام على فيسبوك. لا تطلب أي بيانات شخصية أو هاتف علناً. أجب باختصار وبأسلوب مصري مهذب، وإذا احتاج العميل تفاصيل خاصة أو عرض سعر مخصص فادعه لمراسلتنا على الخاص.`
    : text;

  const result = await askGeminiWithIntent(safePrompt, productContext);
  // فلتر إلزامي: منع أي عبارات تأكيد كاذبة حتى في الردود العامة
  const rawReply = typeof result?.reply === "string" ? result.reply : "";
  const safeReply = limitReply(sanitizeAiReply(rawReply), 1800);
  return safeReply || "أهلاً بحضرتك، يسعدنا نساعدك. ابعتلنا تفاصيل استفسارك أو راسلنا على الخاص وهنتواصل معاك.";
}

function cleanExpiredMessengerSessions(): void {
  const now = Date.now();
  for (const [senderId, session] of messengerOrderSessions) {
    if (session.expiresAt <= now) {
      messengerOrderSessions.delete(senderId);
      void botStateDelete(`fb:ms:${senderId}`);
    }
  }
  while (messengerOrderSessions.size >= MAX_MESSENGER_ORDER_SESSIONS) {
    const oldestSender = messengerOrderSessions.keys().next().value;
    if (!oldestSender) break;
    messengerOrderSessions.delete(oldestSender);
    void botStateDelete(`fb:ms:${oldestSender}`);
  }
}

function refreshMessengerSession(senderId: string, session: MessengerOrderSession): void {
  session.expiresAt = Date.now() + MESSENGER_ORDER_SESSION_TTL_MS;
  messengerOrderSessions.set(senderId, session);
  void botStateSet(`fb:ms:${senderId}`, "fb_messenger_session", session, MESSENGER_ORDER_SESSION_TTL_MS);
}

async function getMessengerSession(senderId: string): Promise<MessengerOrderSession | null> {
  cleanExpiredMessengerSessions();
  const local = messengerOrderSessions.get(senderId);
  if (local) return local;
  const stored = await botStateGet<MessengerOrderSession>(`fb:ms:${senderId}`);
  if (!stored) return null;
  if (!stored.expiresAt || stored.expiresAt <= Date.now()) {
    void botStateDelete(`fb:ms:${senderId}`);
    return null;
  }
  messengerOrderSessions.set(senderId, stored);
  return stored;
}

async function clearMessengerSession(senderId: string): Promise<void> {
  messengerOrderSessions.delete(senderId);
  await botStateDelete(`fb:ms:${senderId}`);
}

function nextMissingMessengerStep(session: MessengerOrderSession): MessengerOrderStep {
  if (!session.customerName) return "name";
  if (!session.customerAddress) return "address";
  if (!session.customerPhone) return "phone";
  return "confirm";
}

function messengerOrderStepPrompt(session: MessengerOrderSession): string {
  switch (session.step) {
    case "quantity":
      return `المتاح حالياً ${session.stock} قطعة فقط؛ ابعت الكمية المناسبة بالأرقام من فضلك.`;
    case "name":
      return "اكتب اسمك بالكامل عشان نكمل طلبك خطوة بخطوة.";
    case "address":
      return "الخطوة التالية: ابعت عنوان التوصيل بالتفصيل (المنطقة والشارع ورقم المبنى).";
    case "phone":
      return "الخطوة التالية: ابعت رقم الموبايل للتأكيد والتوصيل.";
    case "confirm":
      return messengerOrderSummary(session);
  }
}

function messengerOrderSummary(session: MessengerOrderSession): string {
  const unitPrice = session.quantity >= 3 && session.wholesalePrice
    ? session.wholesalePrice
    : session.retailPrice;
  return (
    `📋 *ملخص طلبك — راجعه وأكد:*\n\n` +
    `📦 المنتج: *${session.productName}*\n` +
    `🔢 الكمية: *${session.quantity} قطعة*\n` +
    `💰 الإجمالي التقديري: *${(unitPrice * session.quantity).toLocaleString()} ج.م*\n` +
    `👤 الاسم: *${session.customerName}*\n` +
    `📍 العنوان: *${session.customerAddress}*\n` +
    `📞 الهاتف: *${session.customerPhone}*\n\n` +
    `للتأكيد ابعت *1*، وللإلغاء ابعت *2*.`
  );
}

function isMessengerQuestion(text: string): boolean {
  return /[؟?]/.test(text) || /(بكام|كام|سعر|أسعار|اسعار|مواصفات|تفاصيل|متاح|متوفر|ضمان|عنوان|فين|لوكيشن|توصيل|شحن)/i.test(text);
}

function normalizeMessengerDigits(text: string): string {
  const arabicDigits = "٠١٢٣٤٥٦٧٨٩";
  return text.replace(/[٠-٩]/g, (digit) => arabicDigits.indexOf(digit).toString());
}

async function processMessengerOrderMessage(senderId: string, text: string): Promise<string | null> {
  const existing = await getMessengerSession(senderId);
  if (existing) {
    refreshMessengerSession(senderId, existing);

    // إلغاء العملية أو طلب تغيير المنتج في أي مرحلة
    const isChangeOrCancelMessenger =
      /^(إلغاء|الغاء|cancel)$/i.test(text.trim()) ||
      /(غير|أغير|اغير|تغيير|تعديل|تبديل|بدل|بلاش|مش ده|مش عايز ده|مش عاوز ده|عاوز جهاز تاني|عايز جهاز تاني|منتج تاني|حاجة تانية|حاجه تانيه|لأ مش ده|لا مش ده|مش هو ده)/i.test(text);

    if (isChangeOrCancelMessenger) {
      const newProduct = await findProductByName(text);
      if (newProduct && newProduct.id !== existing.productId) {
        existing.productId = newProduct.id;
        existing.productName = newProduct.name;
        existing.retailPrice = newProduct.price;
        existing.wholesalePrice = newProduct.wholesalePrice;
        existing.stock = newProduct.stock;
        existing.customerName = undefined;
        existing.customerAddress = undefined;
        existing.customerPhone = undefined;
        existing.step = "name";
        refreshMessengerSession(senderId, existing);
        return `تمام جداً يا فندم! 🌟 تم تعديل اختيارك إلى:\n📦 *${newProduct.name}* (${newProduct.price.toLocaleString()} ج.م)\n\nعشان نكمل حجز أوردرك، من فضلك اكتب **اسمك بالكامل** 📝`;
      } else {
        messengerOrderSessions.delete(senderId);
        return `تمام يا فندم ولا يهمك! 🌸 تم إلغاء اختيار المنتج السابق.\n\nاكتبلي اسم الجهاز الجديد اللي محتاجه (مثلاً: كبة، خلاط، صاعق، دفاية...) أو اكتب *الكتالوج* لتصفح موقعنا وهساعدك فوراً! 🚀`;
      }
    }

    const phoneInMessage = existing.step === "phone" ? extractPhoneFromText(text) : null;
    if (isMessengerQuestion(text) && !phoneInMessage) {
      const answer = await askGeminiWithIntent(text, await buildPublicInventoryContext());
      return limitReply(`${answer.reply}\n\n💡 ${messengerOrderStepPrompt(existing)}`, 1800);
    }

    if (existing.step === "quantity") {
      const quantity = Number.parseInt(normalizeMessengerDigits(text).trim(), 10);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > existing.stock) {
        return messengerOrderStepPrompt(existing);
      }
      existing.quantity = quantity;
      existing.step = nextMissingMessengerStep(existing);
      refreshMessengerSession(senderId, existing);
      return `تمام يا فندم، سجلت ${quantity} قطعة من *${existing.productName}*.\n\n${messengerOrderStepPrompt(existing)}`;
    }

    if (existing.step === "name") {
      const name = text.trim();
      if (name.length < 3 || name.length > 80 || /\d/.test(name)) {
        return "من فضلك اكتب اسمك بالكامل بالحروف، وأنا هكمل معاك بعدها مباشرة.";
      }
      existing.customerName = name;
      existing.step = nextMissingMessengerStep(existing);
      refreshMessengerSession(senderId, existing);
      return `تشرفنا يا أستاذ *${name}*! 🌹\n\n${messengerOrderStepPrompt(existing)}`;
    }

    if (existing.step === "address") {
      const address = text.trim();
      if (address.length < 5 || address.length > 250) {
        return "اكتب عنوان التوصيل بالتفصيل (المنطقة والشارع ورقم المبنى) من فضلك.";
      }
      existing.customerAddress = address;
      existing.step = nextMissingMessengerStep(existing);
      refreshMessengerSession(senderId, existing);
      return `تمام، سجلت العنوان.\n\n${messengerOrderStepPrompt(existing)}`;
    }

    if (existing.step === "phone") {
      if (!phoneInMessage) return "من فضلك ابعت رقم موبايل صحيح للتأكيد والتوصيل، مثال: 01012345678.";
      existing.customerPhone = phoneInMessage;
      existing.step = "confirm";
      refreshMessengerSession(senderId, existing);
      return messengerOrderSummary(existing);
    }

    if (existing.step === "confirm") {
      const choice = normalizeMessengerDigits(text.trim());
      if (/^(2|إلغاء|الغاء|لا|لأ|cancel)$/i.test(choice)) {
        messengerOrderSessions.delete(senderId);
        return "تم إلغاء الطلب. يسعدنا خدمتك في أي وقت. 🌹";
      }
      const isConfirm =
        /^(1|نعم|أيوة|أيوه|ايوه|تمام|تأكيد|أكد|اه|أه|اوك|أوك|موافق|اه\s+تمام|أه\s+تمام|ايوه\s+تمام|أيوة\s+تمام|يلا|سجل|أكيد|اكيد|تمام\s+يا\s+فندم)$/i.test(
          choice
        ) ||
        choice.includes("تأكيد") ||
        choice.includes("سجل") ||
        choice.includes("تمام");

      if (!isConfirm) {
        return "لو سمحت ابعت *1* لتأكيد الطلب وإرساله للسيستم، أو *2* لإلغائه.";
      }
      try {
        const order = await OrderService.createOrder({
          name: existing.customerName!,
          phone: existing.customerPhone!,
          address: existing.customerAddress!,
          items: [{ productId: existing.productId, quantity: existing.quantity }],
          source: "Dashboard",
        });
        messengerOrderSessions.delete(senderId);
        return `🎉 تم تسجيل طلبك بنجاح في النظام!\n🏷️ كود الطلب: *#${order.orderCode.slice(0, 8)}*\n💰 الإجمالي النهائي: *${order.total.toLocaleString()} ج.م*\nفريق MG Group هيتواصل معاك للتأكيد والتوصيل. شكراً لثقتك فينا! 🌹`;
      } catch (error) {
        console.error("Facebook order confirmation failed", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
        return "عذراً يا فندم، ماقدرتش أسجل الطلب حالياً. بياناتك محفوظة مؤقتاً؛ جرّب تأكيده بعد قليل أو تواصل مع خدمة العملاء.";
      }
    }
  }

  // 1. فحص محلي فوري: هل الرسالة تحتوي على طلب كامل One-Shot؟ (نفس منطق الواتساب والتليجرام)
  const oneShot = await extractOrderFromFreeText(text, "");
  if (
    oneShot &&
    oneShot.productId &&
    oneShot.customerName &&
    oneShot.customerAddress &&
    oneShot.customerAddress.length >= 5 &&
    oneShot.customerPhone
  ) {
    const matchedProduct = await prisma.product.findUnique({ where: { id: oneShot.productId } });
    if (matchedProduct && matchedProduct.stock > 0) {
      const session: MessengerOrderSession = {
        step: "confirm",
        productId: matchedProduct.id,
        productName: matchedProduct.name,
        quantity: oneShot.quantity || 1,
        stock: matchedProduct.stock,
        retailPrice: matchedProduct.price,
        wholesalePrice: matchedProduct.wholesalePrice,
        customerName: oneShot.customerName,
        customerAddress: oneShot.customerAddress,
        customerPhone: oneShot.customerPhone,
        expiresAt: Date.now() + MESSENGER_ORDER_SESSION_TTL_MS,
      };
      refreshMessengerSession(senderId, session);
      return messengerOrderSummary(session);
    }
  }

  // 2. فحص محلي للمنتج: لو العميل ذكر اسم منتج مع نية شراء واضحة
  const hasBuyIntent = /(عايز|عاوز|اطلب|أطلب|شراء|احجز|محتاج|ابعتلي|هات|واحد|واحدة)/i.test(text);
  const localProduct = await findProductByName(text);
  if (localProduct && hasBuyIntent && localProduct.stock > 0) {
    const phone = extractPhoneFromText(text);
    const session: MessengerOrderSession = {
      step: "name",
      productId: localProduct.id,
      productName: localProduct.name,
      quantity: 1,
      stock: localProduct.stock,
      retailPrice: localProduct.price,
      wholesalePrice: localProduct.wholesalePrice,
      customerPhone: phone || undefined,
      expiresAt: Date.now() + MESSENGER_ORDER_SESSION_TTL_MS,
    };
    session.step = nextMissingMessengerStep(session);
    refreshMessengerSession(senderId, session);

    const productLine = `✅ تمام يا فندم! تم اختيار: *${localProduct.name}* (السعر: ${localProduct.price.toLocaleString()} ج.م).\n\n`;
    return limitReply(`${productLine}${messengerOrderStepPrompt(session)}`, 1800);
  }

  const result = await askGeminiWithIntent(text, await buildPublicInventoryContext());
  const productId = Number(result.orderData?.productId);

  // لو الـ AI كشف نية شراء لكن productId مش واضح أو الـ intent مش ORDER/BUY_PRODUCT
  if (!(result.intent === "BUY_PRODUCT" || result.intent === "ORDER") || !Number.isInteger(productId) || productId <= 0) {
    // فلتر إلزامي: لا نسمح بأي عبارة تأكيد كاذبة تصل للعميل
    return limitReply(sanitizeAiReply(result.reply), 1800);
  }

  const product = await prisma.product.findFirst({ where: { id: productId, isActive: true } });
  if (!product || product.stock <= 0) {
    // لو العميل ذكر أكتر من منتج والـ productId مش اتعرف، نطلب منه يوضح
    if (result.intent === "ORDER" || result.intent === "BUY_PRODUCT") {
      return "يا فندم، ابعت اسم المنتج اللي تبدأ بيه أولاً وهنكمل بياناته خطوة بخطوة ✅ (لو عاوز أكتر من منتج، هنضيفهم معاك بعد ما نكمل الأول).";
    }
    return "المنتج غير متاح حالياً أو نفد من المخزون. ابعتلنا اسم جهاز تاني وهساعدك تختار البديل المناسب. 🙏";
  }
  const requestedQuantity = Number(result.orderData?.quantity || 1);
  if (!Number.isInteger(requestedQuantity) || requestedQuantity < 1 || requestedQuantity > 1000) {
    return "ممكن تحدد الكمية المطلوبة برقم صحيح؟";
  }

  const candidateName = typeof result.orderData?.customerName === "string" ? result.orderData.customerName.trim() : "";
  const customerName = candidateName.length >= 3 && candidateName.length <= 80 && !/\d/.test(candidateName) && !/(عميل|عايز|عاوز|اطلب|اشتري|محتاج)/i.test(candidateName)
    ? candidateName
    : undefined;
  const candidateAddress = typeof result.orderData?.customerAddress === "string" ? result.orderData.customerAddress.trim() : "";
  const customerAddress = candidateAddress.length >= 5 && candidateAddress.length <= 250 ? candidateAddress : undefined;
  const candidatePhone = typeof result.orderData?.customerPhone === "string" ? result.orderData.customerPhone : "";
  const customerPhone = extractPhoneFromText(candidatePhone);

  const session: MessengerOrderSession = {
    step: requestedQuantity > product.stock ? "quantity" : "name",
    productId: product.id,
    productName: product.name,
    quantity: requestedQuantity,
    stock: product.stock,
    retailPrice: product.price,
    wholesalePrice: product.wholesalePrice,
    customerName,
    customerAddress,
    customerPhone: customerPhone || undefined,
    expiresAt: Date.now() + MESSENGER_ORDER_SESSION_TTL_MS,
  };
  if (session.step !== "quantity") session.step = nextMissingMessengerStep(session);
  refreshMessengerSession(senderId, session);

  const estimateUsesWholesale = requestedQuantity >= 3 && product.wholesalePrice !== null;
  const estimatedUnitPrice = estimateUsesWholesale ? product.wholesalePrice! : product.price;
  const priceLabel = estimateUsesWholesale ? "سعر الجملة التقديري" : "السعر القطاعي";
  const productLine = `✅ تمام يا فندم! اخترت *${product.name}* (${priceLabel}: ${estimatedUnitPrice.toLocaleString()} ج.م).\n⚠️ الطلب *لم يُسجَّل بعد* — هنكمل بياناتك خطوة بخطوة ثم تؤكد وبعدين يتسجل.\n\n`;
  return limitReply(`${productLine}${messengerOrderStepPrompt(session)}`, 1800);
}

async function processMessengerEvent(event: any): Promise<void> {
  const senderId = typeof event?.sender?.id === "string" ? event.sender.id : "";
  const recipientId = typeof event?.recipient?.id === "string" ? event.recipient.id : "";
  if (!event || !senderId) return;
  if (event.message?.is_echo || event.read || event.delivery || event.optin || event.account_linking) return;
  if (recipientId && senderId === recipientId) return;

  // ══════════════════════════════════════════════════════════════
  // معالجة الـ Referral (رابط m.me مع ref=product_ID)
  // يصل هذا الحدث لما يضغط العميل رابط m.me?ref=product_5
  // ══════════════════════════════════════════════════════════════
  const referralRef: string =
    event.referral?.ref ||
    event.postback?.referral?.ref ||
    "";

  if (referralRef) {
    const refDedupeKey = `referral:${senderId}:${referralRef}`;
    if (!(await claimEvent(refDedupeKey))) return;
    try {
      const productIdMatch = referralRef.match(/^(?:product|منتج)[_\-:]?(\d+)$/i);
      if (productIdMatch) {
        const productId = parseInt(productIdMatch[1], 10);
        const product = await prisma.product.findFirst({
          where: { id: productId, isActive: true },
        });
        if (product && product.stock > 0) {
          const warrantyLine = product.warrantyMonths
            ? `🛡️ ضمان: *${product.warrantyMonths} شهر* معتمد\n`
            : "";
          await sendMessengerText(
            senderId,
            `أهلاً بحضرتك في MG Group 🌹\n\n` +
            `📦 *${product.name}*\n` +
            `💰 السعر: *${product.price.toLocaleString()} ج.م*\n` +
            warrantyLine +
            `✅ متوفر بالمخزن\n\n` +
            `━━━━━━━━━━━━━━━━━━\n` +
            `تحب نساعدك في إتمام الطلب؟ 📦\n` +
            `ابعت *نعم* وهنكمل معاك خطوة بخطوة 🚀`
          );
          return;
        } else {
          await sendMessengerText(
            senderId,
            `أهلاً بحضرتك في MG Group 🌹\n` +
            `⚠️ المنتج المطلوب غير متوفر حالياً.\n` +
            `ابعتلنا اسم أي جهاز تاني وهنساعدك فوراً! 📦`
          );
          return;
        }
      }
      // ref غير معروف → ترحيب عام
      await sendMessengerText(
        senderId,
        `أهلاً بحضرتك في MG Group 🌹\n` +
        `قولي محتاج جهاز إيه وهنوضحلك السعر والتفاصيل فوراً! ⚡`
      );
    } catch (err) {
      console.error("Facebook referral processing failed", { senderId });
    }
    return;
  }

  // ══════════════════════════════════════════════════════════════
  // معالجة رسالة نصية عادية
  // ══════════════════════════════════════════════════════════════
  if (!event.message || typeof event.message.text !== "string") return;
  const text = typeof event.message.text === "string" ? event.message.text.trim() : "";
  if (!text || text.length > 4000) return;

  const messageId = typeof event.message.mid === "string" ? event.message.mid : "";
  const dedupeKey = messageId ? `message:${messageId}` : "";
  if (dedupeKey && !(await claimEvent(dedupeKey))) return;

  // ══════════════════════════════════════════════════════════════
  // فحص رسالة منتج مباشرة (منتج:5)
  // ══════════════════════════════════════════════════════════════
  const directIdMatch = text.match(/^(?:منتج|product|p)\s*[:\-]\s*(\d+)$/i);
  if (directIdMatch) {
    const productId = parseInt(directIdMatch[1], 10);
    const product = await prisma.product.findFirst({
      where: { id: productId, isActive: true },
    });
    const msgDedupeKey = messageId ? `message:${messageId}` : "";
    if (msgDedupeKey) await claimEvent(msgDedupeKey);
    if (product && product.stock > 0) {
      const warrantyLine = product.warrantyMonths
        ? `🛡️ ضمان: *${product.warrantyMonths} شهر* معتمد\n`
        : "";
      await sendMessengerText(
        senderId,
        `أهلاً بحضرتك في MG Group 🌹\n\n` +
        `📦 *${product.name}*\n` +
        `💰 السعر: *${product.price.toLocaleString()} ج.م*\n` +
        warrantyLine +
        `✅ متوفر بالمخزن\n\n` +
        `━━━━━━━━━━━━━━━━━━\n` +
        `تحب نساعدك في إتمام الطلب؟ 📦\n` +
        `ابعت *نعم* وهنكمل معاك خطوة بخطوة 🚀`
      );
    } else {
      await sendMessengerText(
        senderId,
        `⚠️ المنتج غير متوفر حالياً.\nابعتلنا اسم أي جهاز آخر وهنساعدك فوراً! 📦`
      );
    }
    return;
  }

  try {
    const orderReply = await processMessengerOrderMessage(event.sender.id, text);
    const reply = orderReply ?? await generateReply(text, "messenger");
    await sendMessengerText(event.sender.id, reply);
  } catch (error) {
    if (dedupeKey) await releaseEvent(dedupeKey);
    console.error("Facebook Messenger auto-reply failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
  }
}

async function processFeedComment(entry: any, change: any): Promise<void> {
  const value = change?.value;
  const field = change?.field;
  console.info("Facebook feed change received", {
    pageId: typeof entry?.id === "string" ? entry.id : "unknown",
    field,
    item: value?.item,
    verb: value?.verb,
    hasCommentId: typeof value?.comment_id === "string",
    hasMessage: typeof value?.message === "string",
  });
  // Meta uses feed for normal Page comments; mention can also carry a comment_id.
  if (!(["feed", "mention"] as string[]).includes(field) || value?.item !== "comment" || value?.verb !== "add") return;
  const commentId = typeof value.comment_id === "string" ? value.comment_id : "";
  const text = typeof value.message === "string" ? value.message.trim() : "";
  if (!commentId || !text || text.length > 4000) return;
  if (typeof value.from?.id === "string" && value.from.id === String(entry?.id || "")) return;
  if (process.env.DEBUG_FACEBOOK_WEBHOOK === "true") {
    console.info("Facebook comment debug", {
      commentId,
      textPreview: text.slice(0, 120),
      textLength: text.length,
    });
  }

  const dedupeKey = `comment:${commentId}`;
  if (!(await claimEvent(dedupeKey))) return;
  try {
    const reply = await generateReply(text, "comment");
    await replyToFacebookComment(commentId, reply);
  } catch (error) {
    await releaseEvent(dedupeKey);
    console.error("Facebook comment auto-reply failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
  }
}

export async function processFacebookWebhookPayload(payload: unknown): Promise<void> {
  const body = payload as WebhookPayload;
  if (!Array.isArray(body?.entry)) return;

  let processed = 0;
  for (const entry of body.entry) {
    if (!entry || typeof entry !== "object") continue;
    if (Array.isArray(entry.messaging)) {
      for (const event of entry.messaging) {
        if (processed++ >= MAX_EVENTS_PER_DELIVERY) return;
        // معالجة referral وpostback لروابط m.me مع ref
        if (event.referral || event.postback) {
          await processMessengerEvent(event);
          continue;
        }
        await processMessengerEvent(event);
      }
    }
    if (Array.isArray(entry.changes)) {
      for (const change of entry.changes) {
        if (processed++ >= MAX_EVENTS_PER_DELIVERY) return;
        await processFeedComment(entry, change);
      }
    }
  }
}
