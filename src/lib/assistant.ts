import { supabase } from "@/integrations/supabase/client";
import { fetchOffersPage, type Offer } from "./market";

export function parseAssistantQuery(text: string): { product?: string | undefined; shop?: string | undefined } {
  if (!text) return {};
  let clean = text.trim();
  const fillers = [
    "لو سمحت", "من فضلك", "شوفلي", "شوف لي", "هل", "بدي", "اريد", "أريد",
    "فيه", "في", "تفضل", "ممكن"
  ];
  for (const f of fillers) {
    // Whole words only (Konan defect 2026-12-14): the bare replace
    // cut «في» out of «فيتامين» leaving «تامين». Arabic letters are
    // not \w, so the boundary is "not a letter/digit" on both sides.
    clean = clean
      .replace(new RegExp(`(?<![\\p{L}\\p{N}])${f}(?![\\p{L}\\p{N}])`, "gu"), " ")
      .trim();
  }
  clean = clean.replace(/\s+/g, " ");

  const sepRegex = /\s+(عندو|عندها|عندك|عند)\s+/;
  if (sepRegex.test(clean)) {
    const parts = clean.split(sepRegex);
    const before = parts[0]?.trim() || "";
    const after = parts.slice(2).join(" ").trim();

    const questionWords = ["شو", "ما", "وين", "هل", "فيه", "في"];
    if (!before || questionWords.includes(before)) {
      const cleanShop = after.replace(/^(دكان|محل|سوبرماركت|بقالية)(?=\s|$)\s*/, "").trim();
      return { shop: cleanShop || undefined };
    }

    const cleanShop = before.replace(/^(دكان|محل|سوبرماركت|بقالية)(?=\s|$)\s*/, "").trim();
    const cleanProduct = after.replace(/^(عندو|عندها|عندك|عند|فيه|في|بدي|اريد|أريد)(?=\s|$)\s*/, "").trim();
    return {
      shop: cleanShop || undefined,
      product: cleanProduct || undefined,
    };
  }

  const productRaw = clean.replace(/^(عن|في|عند|بدي|اريد|أريد)(?=\s|$)\s*/, "").trim();
  return {
    product: productRaw || undefined,
  };
}

/**
 * سقف عروض سياق المساعد (عيب كونان 2026-12-17): كان كل سؤال يرسل
 * السوق كله بلا سقف — مع هاتف كل دكان — إلى chat-assistant، فكلما
 * كبر السوق طال الرد وغلت كلفته وقد يُقتطع السياق بصمت عند حد
 * الخادم. الآن: يُحلَّل السؤال أولاً، ويُبنى السياق من العروض
 * المطابقة وحدها وبسقف واضح (الأرخص أولاً).
 * السقف للسياق لا للجلب (متابعة العيب نفسه): تطبيقه في الجلب قبل
 * فلترة الدكان وكل كلمات المنتج واستبعاد المنتهية كان يُخرج العرض
 * المطلوب إن سبقه 31 أرخص لا يطابقون الباقي، فيكذب «لا مطابقة».
 * لذلك تُتصفح العروض صفحاتٍ من الأرخص، تُفلتر كل صفحة فلترة
 * كاملة، ولا يتوقف التصفح إلا عند اكتمال السقف بالمطابقة أو
 * نفاد السوق — فلا «لا مطابقة» إلا بعد فحص كل شيء.
 */
export const ASSISTANT_CONTEXT_LIMIT = 30;

// كلمات سؤال عام لا تسمّي منتجاً ولا دكاناً: وجودها وحدها يعني
// سؤالاً عاماً عن السوق («شو أرخص شي؟») لا بحثاً عن منتج بهذا الاسم.
const GENERAL_WORDS = new Set([
  "شو", "ما", "كم", "وين", "أين", "سعر", "أسعار", "أرخص", "الأرخص",
  "أغلى", "الأغلى", "شي", "شيء", "بالسوق", "السوق", "عندكم", "عندك",
  "منتجات", "المنتجات", "عروض", "العروض", "كل", "مرحبا", "السلام",
  "عليكم", "أهلا", "اهلا", "صباح", "مساء", "الخير", "شكرا", "شكراً",
  "دكان", "محل", "سوبرماركت", "بقالية",
]);
// كلمات طلب الهاتف: تُحذف من كلمات البحث حين يبقى غيرها (السؤال
// عن رقم دكان مسمّى)، ولا تُحذف إن كانت هي المنتج المطلوب نفسه.
const PHONE_WORDS = new Set(["هاتف", "رقم", "اتصل", "اتصال", "واتساب", "تواصل"]);
const PHONE_INTENT = /هاتف|رقم|اتصل|اتصال|واتساب|تواصل/;

function meaningfulTokens(phrase: string | undefined, phoneWanted: boolean): string[] {
  if (!phrase) return [];
  const tokens = phrase
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length >= 2 && !GENERAL_WORDS.has(t));
  if (phoneWanted && tokens.some((t) => !PHONE_WORDS.has(t))) {
    return tokens.filter((t) => !PHONE_WORDS.has(t));
  }
  return tokens;
}

export async function askAssistant(
  message: string,
  history: { role: "user" | "assistant"; content: string }[]
): Promise<{ reply: string; offers: Offer[] }> {
  // الفلترة قبل بناء السياق لا بعده: parseAssistantQuery كان موجوداً
  // ولا يُستخدم إلا لفلترة البطاقات بعد الرد.
  const parsed = parseAssistantQuery(message);
  const phoneWanted = PHONE_INTENT.test(message);
  const productTokens = meaningfulTokens(parsed.product, phoneWanted);
  const shopTokens = meaningfulTokens(parsed.shop, phoneWanted);
  const tokens = productTokens.length ? productTokens : shopTokens;
  const specific = tokens.length > 0;

  // الفلترة الكاملة قبل السقف: كل كلمات المنتج يجب أن تظهر في
  // العرض، وكلمات الدكان في اسم الدكان أو صاحبه، والمنتهية
  // مستبعدة أصلاً في fetchOffersPage. لا تضييق بحثي على الخادم
  // بكلمة واحدة: بحث الخادم لا يغطي الفئة ولا اسم صاحب الدكان،
  // فأي تضييق به قد يُخرج مطابقة حقيقية قبل أن تُفحص.
  const matches = (o: Offer): boolean => {
    if (!specific) return true;
    const haystack =
      `${o.name} ${o.description ?? ""} ${o.category} ${o.shop.name} ${o.shop.owner_name}`.toLowerCase();
    const shopText = `${o.shop.name} ${o.shop.owner_name}`.toLowerCase();
    if (shopTokens.length && !shopTokens.every((t) => shopText.includes(t))) return false;
    return tokens.every((t) => haystack.includes(t));
  };

  const matched: Offer[] = [];
  try {
    // صفحات من الأرخص أولاً بحجم السقف نفسه: الحالة المعتادة صفحة
    // واحدة، ولا تُجلب التالية إلا إن لم يكتمل السقف بالمطابقة
    // وبقي في السوق ما لم يُفحص (rawCount قبل استبعاد المنتهية).
    for (let offset = 0; matched.length < ASSISTANT_CONTEXT_LIMIT; offset += ASSISTANT_CONTEXT_LIMIT) {
      const page = await fetchOffersPage({ limit: ASSISTANT_CONTEXT_LIMIT, offset });
      matched.push(...page.offers.filter(matches));
      if (page.rawCount < ASSISTANT_CONTEXT_LIMIT) break;
    }
  } catch (err) {
    // فشل الجلب ليس قاعدة فارغة (كونان 2026-12-16): لا نرسل للمساعد
    // سياقاً كاذباً «لا منتجات» بل نرد بصدق أن الجلب تعذّر الآن.
    console.error("Assistant fetch offers error:", err);
    return {
      reply: "تعذّر جلب منتجات السوق الآن — تحقق من اتصالك وحاول مجدداً بعد قليل.",
      offers: [],
    };
  }
  matched.sort((a, b) => a.price_syp - b.price_syp);
  matched.splice(ASSISTANT_CONTEXT_LIMIT);
  // سؤال عام امتلأ سياقه بالسقف: الجواب من أرخص 30 فقط وليس كل
  // السوق (كونان 2026-12-17) — يُنبَّه بصدق في السياق وفي الرد
  // نفسه حتمياً، لا يُترك لاجتهاد النموذج.
  const partialGeneral = !specific && matched.length >= ASSISTANT_CONTEXT_LIMIT;

  let context: string;
  if (matched.length > 0) {
    context = (partialGeneral
      ? `تنبيه: القائمة التالية أرخص ${ASSISTANT_CONTEXT_LIMIT} عرضاً فقط وليست كل منتجات السوق؛ نبّه المستخدم أن الجواب من هذا الجزء.\n`
      : "") + matched
      .map(
        (o) =>
          `المنتج: ${o.name} | الفئة: ${o.category} | السعر: ${o.price_syp} ل.س (${o.price_usd} $) | المخزون: ${o.stock} ${o.unit} | الدكان: ${o.shop.name} (صاحب الدكان: ${o.shop.owner_name}) | العنوان: ${o.shop.address}` +
          // الهاتف لا يصل إلى مزوّد النموذج إلا إذا سأل عنه المستخدم
          // صراحة، وحينها لهذه العروض المطابقة فقط.
          (phoneWanted ? ` | الهاتف: ${o.shop.phone}` : "")
      )
      .join("\n");
  } else if (specific) {
    // لا مطابقة لطلب محدد ليست «قاعدة فارغة»: السوق قد يكون مليئاً
    // بغير ما سُئل عنه، والمساعد يجب أن يقول ذلك بصدق.
    context = "لا توجد عروض مطابقة لطلب المستخدم في السوق حالياً.";
  } else {
    context = "قاعدة البيانات فارغة ولا توجد منتجات مسجلة حالياً.";
  }

  try {
    const { data, error } = await supabase.functions.invoke("chat-assistant", {
      body: { message, history, context },
    });

    if (error || !data || !data.reply) {
      throw error || new Error("Invalid response from assistant function");
    }

    return {
      reply: partialGeneral
        ? `${data.reply}\n\nملاحظة: هذا الجواب من أرخص ${ASSISTANT_CONTEXT_LIMIT} عرضاً في السوق، وقد توجد عروض أخرى لم تظهر هنا.`
        : data.reply,
      // البطاقات لطلب محدد، أو لسؤال عام يطلب عروضاً فعلاً («أرخص»/
      // «عروض») — تحية وحدها لا تعرض بطاقات بلا سبب.
      offers:
        specific || /أرخص|الأرخص|عروض|منتجات|عندكم/.test(message)
          ? matched.slice(0, 5)
          : [],
    };
  } catch (err) {
    console.error("askAssistant error:", err);
    return {
      reply: "تعذّر الوصول إلى المساعد الآن، حاول لاحقاً",
      offers: [],
    };
  }
}
