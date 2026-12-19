import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Mic, Search } from "lucide-react";

// البحث الصوتي بالعربية (106): التعرّف الصوتي سحابي ويحتاج اتصالاً،
// فعلى 2G قد يتأخر — النتيجة نص في شريط البحث يراجعه المستخدم ثم
// يضغط «بحث»، ولا تُنفَّذ مباشرة. اللهجة الشامية (ar-SY) أولاً لأن
// أهل القرية يتكلمون الشامية؛ ar-SA بديل إن رفضتها الخدمة.
// الصوت يُرسل إلى خدمة التعرّف الصوتي (Google/Apple) ولا يُسجَّل
// ولا يُحفظ في التطبيق.
const VOICE_LOCALE = "ar-SY";
const VOICE_FALLBACK_LOCALE = "ar-SA";

export function SearchBar({ initial = "" }: { initial?: string }) {
  const [q, setQ] = useState(initial);
  const [listening, setListening] = useState(false);
  // حارس بدء متزامن (كونان): listening لا تصبح true إلا بعد انتظار
  // الاستيراد/الفحص/الإذن، فنقرتان سريعتان كانتا تبدآن جلستين
  // والثانية تكتب فوق دالة إيقاف الأولى فتصبح غير قابلة للإيقاف.
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);
  const [voiceMsg, setVoiceMsg] = useState("");
  const navigate = useNavigate();
  // جلسة الاستماع الجارية (ويب أو Capacitor) ودالة إيقافها: مغادرة
  // الشاشة توقف الميكروفون فوراً بدل أن يستمر بعدها (عيب كونان
  // 2026-12-17). وحارس التركيب يمنع ما لا يمنعه الإيقاف وحده: بدء
  // Capacitor بعد المغادرة أثناء فحص الإذن، ونتيجة/خطأ متأخرين
  // يصلان بعد الإيقاف فيكتبان حالة على مكوّن غادر.
  const voiceStopRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      voiceStopRef.current?.();
      voiceStopRef.current = null;
    };
  }, []);

  async function startVoice() {
    if (startingRef.current || listening || voiceStopRef.current) return;
    startingRef.current = true;
    try {
      await startVoiceInner();
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  }

  async function startVoiceInner() {
    setVoiceMsg("");
    // 1) Web Speech API في المتصفح.
    const Ctor =
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
        .SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
    if (typeof Ctor === "function") {
      try {
        const rec = new (Ctor as new () => {
          lang: string;
          interimResults: boolean;
          maxAlternatives: number;
          onresult: ((e: { results: { transcript: string }[][] }) => void) | null;
          onerror: ((e: { error: string }) => void) | null;
          onend: (() => void) | null;
          start: () => void;
          stop: () => void;
        })();
        rec.lang = VOICE_LOCALE;
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        // حارس محاولة واحدة للبديل: يُضبط قبل إعادة البدء بـ ar-SA،
        // فإذا رُفضت هي أيضاً لا يدخل فرع البديل ثانية بلا سقف.
        let triedFallback = false;
        // حدث onend الخاص بالجلسة الأولى يصل بعد onerror؛ إن بدأ
        // البديل قبله فهو حدث قديم لا يجوز أن يُطفئ حالة الاستماع.
        let awaitingStaleEnd = false;
        // إيقاف هذه الجلسة بعينها؛ مسح الـ ref مشروط بالهوية حتى لا
        // يمسح حدث متأخر جلسة أحدث بدأها المستخدم بعد خطأ.
        const stopThis = () => {
          try {
            rec.stop();
          } catch {
            // جلسة منتهية أصلاً: لا شيء يُوقف.
          }
        };
        const clearStop = () => {
          if (voiceStopRef.current === stopThis) voiceStopRef.current = null;
        };
        rec.onresult = (e) => {
          if (!mountedRef.current) return;
          awaitingStaleEnd = false;
          const text = e.results?.[0]?.[0]?.transcript?.trim();
          if (text) {
            setQ(text);
            setVoiceMsg("راجع النص ثم اضغط «بحث»");
          } else {
            setVoiceMsg("لم أسمع شيئاً واضحاً — حاول مجدداً أو اكتب البحث");
          }
        };
        rec.onerror = (e) => {
          // خطأ بعد المغادرة (ومنها رفض اللغة) لا يعيد البدء بالبديل.
          if (!mountedRef.current) return;
          awaitingStaleEnd = false;
          setListening(false);
          if (e.error === "not-allowed") setVoiceMsg("لم تسمح بالميكروفون — فعّل الإذن من إعدادات المتصفح");
          else if (e.error === "network") setVoiceMsg("تعذّر الاتصال بخدمة التعرّف الصوتي — تحقق من الاتصال وحاول مجدداً");
          else if (e.error === "language-not-supported" && !triedFallback) {
            // بديل واحد فقط: جرّب ar-SA إن رفضت الخدمة ar-SY.
            triedFallback = true;
            rec.lang = VOICE_FALLBACK_LOCALE;
            try {
              rec.start();
              awaitingStaleEnd = true;
              setListening(true);
              setVoiceMsg("جارٍ الاستماع… تحدث الآن");
              return;
            } catch {
              clearStop();
              setVoiceMsg("البحث الصوتي غير مدعوم بهذه اللغة في هذا المتصفح — اكتب البحث");
            }
          } else if (e.error === "language-not-supported") {
            // رُفض البديل أيضاً: رسالة واحدة، ولا إعادة بدء ثالثة.
            setVoiceMsg("البحث الصوتي غير مدعوم بهذه اللغة في هذا المتصفح — اكتب البحث");
          } else setVoiceMsg("تعذّر البحث الصوتي — حاول مجدداً أو اكتب البحث");
        };
        rec.onend = () => {
          if (!mountedRef.current) return;
          if (awaitingStaleEnd) {
            awaitingStaleEnd = false;
            return;
          }
          clearStop();
          setListening(false);
        };
        voiceStopRef.current = stopThis;
        setListening(true);
        setVoiceMsg("جارٍ الاستماع… تحدث الآن");
        rec.start();
        return;
      } catch {
        voiceStopRef.current = null;
        setListening(false);
        // نسقط إلى مسار Capacitor أدناه.
      }
    }
    // 2) إضافة Capacitor الأصلية (في تطبيق أندرويد).
    // الزر يُعطَّل طوال انتظار الاستيراد/الفحص/الإذن هنا فقط؛ مسار
    // الويب متزامن ويعطّله listening نفسه.
    setStarting(true);
    let stopThis: (() => void) | null = null;
    try {
      const mod = await import("@capacitor-community/speech-recognition");
      // غادر المستخدم أثناء الاستيراد/فحص التوفر/الإذن: لا يبدأ
      // الاستماع أصلاً، فلا جلسة يوقفها التنظيف الذي مرّ قبلها.
      if (!mountedRef.current) return;
      const { available } = await mod.SpeechRecognition.available();
      if (!mountedRef.current) return;
      if (!available) throw new Error("unavailable");
      let perm = await mod.SpeechRecognition.checkPermissions();
      if (!mountedRef.current) return;
      if (perm.speechRecognition !== "granted") perm = await mod.SpeechRecognition.requestPermissions();
      if (!mountedRef.current) return;
      if (perm.speechRecognition !== "granted") {
        setVoiceMsg("لم تسمح بالميكروفون — فعّله من إعدادات التطبيق");
        return;
      }
      // تُسجَّل دالة الإيقاف قبل start المعلّق بلا انتظار بينهما،
      // فمغادرة الشاشة أثناء الاستماع توقفه. stop قد يرفض على
      // أندرويد إن رمى الإيقاف — خطؤه يُبتلع، لا رسالة لمغادر.
      stopThis = () => {
        void mod.SpeechRecognition.stop().catch(() => {});
      };
      voiceStopRef.current = stopThis;
      setListening(true);
      setVoiceMsg("جارٍ الاستماع… تحدث الآن");
      const { matches } = await mod.SpeechRecognition.start({
        language: VOICE_LOCALE,
        maxResults: 1,
        prompt: "تحدث الآن",
        partialResults: false,
        popup: true,
      });
      if (voiceStopRef.current === stopThis) voiceStopRef.current = null;
      // نتيجة وصلت بعد المغادرة/الإيقاف: تُتجاهل بصمت.
      if (!mountedRef.current) return;
      setListening(false);
      const text = matches?.[0]?.trim();
      if (text) {
        setQ(text);
        setVoiceMsg("راجع النص ثم اضغط «بحث»");
      } else {
        setVoiceMsg("لم أسمع شيئاً واضحاً — حاول مجدداً أو اكتب البحث");
      }
    } catch {
      if (stopThis && voiceStopRef.current === stopThis) voiceStopRef.current = null;
      // الإيقاف عند المغادرة قد يجعل start المعلّق يرفض: صمت،
      // لا رسالة خطأ ولا حالة على مكوّن غادر.
      if (!mountedRef.current) return;
      setListening(false);
      setVoiceMsg("البحث الصوتي غير مدعوم في هذا المتصفح — اكتب البحث");
    }
  }

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          navigate({ to: "/search", search: { q: q.trim() || undefined, cat: undefined } });
        }}
        className="flex items-center gap-2 rounded-2xl border-2 border-primary bg-card p-2 shadow-soft"
      >
        <Search className="ms-2 size-7 shrink-0 text-primary" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="ابحث عن منتج، مثل بطاطا..."
          className="h-12 min-w-0 flex-1 bg-transparent text-xl outline-none placeholder:text-muted-foreground"
          aria-label="ابحث عن منتج"
        />
        <button
          type="button"
          onClick={startVoice}
          disabled={listening || starting}
          aria-label="بحث صوتي"
          title="بحث صوتي بالعربية — يحتاج اتصالاً، والصوت لا يُحفظ"
          className={`flex h-12 shrink-0 items-center justify-center rounded-xl px-3 text-lg font-bold ${listening ? "bg-accent text-accent-foreground" : "border border-border bg-card"}`}
        >
          <Mic className="size-6" />
        </button>
        <button type="submit" className="h-12 rounded-xl bg-primary px-5 text-lg font-bold text-primary-foreground">
          ابحث
        </button>
      </form>
      {voiceMsg && (
        <p className="mt-1 text-center text-base text-muted-foreground" role="status">
          {voiceMsg}
        </p>
      )}
    </div>
  );
}
