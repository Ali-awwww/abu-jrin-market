import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { intlPhone, legacyBarePhoneEmail, phoneToEmail } from "@/lib/market";
import { clearLegacyDebtsOnLogout, clearNotifications, isComfortableView, isDataSaver, loadNotifications, markAllNotificationsRead, setComfortableView, setDataSaver, unreadNotificationCount } from "@/lib/local";
import { fieldCls } from "@/lib/ui";
import UpdateSection from "@/components/UpdateSection";

export const Route = createFileRoute("/account")({
  head: () => ({
    meta: [
      { title: "حسابي — سوق قرية أبو جرين" },
      { name: "description", content: "سجّل أو ادخل برقم هاتفك في سوق قرية أبو جرين." },
      { property: "og:title", content: "حسابي في سوق أبو جرين" },
      { property: "og:description", content: "التسجيل برقم الهاتف." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Account,
});


function Account() {
  const { user, loading, isAdmin, rolesError, retryRoles } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  if (loading) return <p className="p-6 text-center text-xl">جارِ التحميل...</p>;

  if (user) {
    const meta = user.user_metadata as { full_name?: string; phone?: string };
    return (
      <main className="space-y-4 px-4 pt-6">
        <h1 className="text-2xl font-extrabold">حسابي</h1>
        <div className="rounded-2xl border border-border bg-card p-4 text-lg shadow-soft">
          <p>👤 {meta.full_name || "مستخدم"}</p>
          <p dir="ltr" className="text-right">📞 {meta.phone}</p>
        </div>
        <Button asChild size="xl" variant="secondary" className="w-full"><Link to="/my-shop">🏪 دكاني</Link></Button>
        <Button asChild size="xl" variant="secondary" className="w-full"><Link to="/favorites">❤️ مفضلتي</Link></Button>
        <Button asChild size="xl" variant="secondary" className="w-full"><Link to="/bookings">📋 حجوزاتي</Link></Button>
        <NotificationsSection />
        <SettingsSection />
        {isAdmin && (
          <Button asChild size="xl" variant="accent" className="w-full"><Link to="/admin">✅ الموافقة على الدكاكين</Link></Button>
        )}
        {rolesError && (
          <div className="space-y-2 rounded-2xl border border-border bg-card p-4 text-center text-lg shadow-soft">
            <p>تعذّر التحقق من صلاحيات حسابك الآن.</p>
            <Button size="xl" variant="secondary" className="w-full" onClick={() => void retryRoles()}>إعادة المحاولة</Button>
          </div>
        )}
        <UpdateSection />
        <Button size="xl" variant="outline" className="w-full" onClick={() => { clearLegacyDebtsOnLogout(); void supabase.auth.signOut(); }}>تسجيل الخروج</Button>
      </main>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 9) return void toast.error("أدخل رقم هاتف صحيح");
    if (password.length < 6) return void toast.error("كلمة السر 6 أحرف على الأقل");
    setBusy(true);
    const email = phoneToEmail(phone);
    let res =
      mode === "signup"
        ? await supabase.auth.signUp({ email, password, options: { data: { phone: intlPhone(phone).replace(/^963/, "0"), full_name: name } } })
        : await supabase.auth.signInWithPassword({ email, password });
    // حساب قديم سُجّل بالصيغة العارية (944123456) قبل تطبيع v1.5.25:
    // محاولة دخول واحدة ببريده القديم ونفس كلمة السر — لا إنشاء حساب،
    // وإن فشلت تبقى رسالة الخطأ العامة نفسها فلا يُكشف وجود الحساب.
    if (mode === "login" && res.error) {
      const legacy = legacyBarePhoneEmail(phone);
      if (legacy && legacy !== email) {
        const retry = await supabase.auth.signInWithPassword({ email: legacy, password });
        if (!retry.error) res = retry;
      }
    }
    setBusy(false);
    if (res.error) {
      toast.error(mode === "signup" ? (/already registered/i.test(res.error.message || "") ? "هذا الرقم مسجل مسبقاً، جرّب تسجيل الدخول" : "تعذّر إنشاء الحساب: " + (res.error.message || "")) : (/email not confirmed/i.test(res.error.message || "") ? "الحساب غير مؤكّد بعد" : "الرقم أو كلمة السر غير صحيحة"));
      return;
    }
    toast.success(mode === "signup" ? "تم التسجيل بنجاح" : "أهلاً بك");
  }

  return (
    <main className="space-y-4 px-4 pt-6">
      <h1 className="text-2xl font-extrabold">{mode === "login" ? "الدخول برقم الهاتف" : "تسجيل جديد"}</h1>
      <p className="text-lg text-muted-foreground">البحث عن المنتجات لا يحتاج تسجيل. التسجيل لأصحاب الدكاكين ولحفظ حسابك.</p>
      <form onSubmit={submit} className="space-y-3">
        {mode === "signup" && (
          <input className={fieldCls} placeholder="الاسم" value={name} onChange={(e) => setName(e.target.value)} required />
        )}
        <input className={fieldCls} placeholder="رقم الهاتف مثل 0944123456" inputMode="tel" dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} required />
        <input className={fieldCls} placeholder="كلمة السر" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <Button size="xl" className="w-full" disabled={busy}>{mode === "login" ? "دخول" : "تسجيل"}</Button>
      </form>
      <button className="w-full py-3 text-lg font-bold text-primary" onClick={() => setMode(mode === "login" ? "signup" : "login")}>
        {mode === "login" ? "ليس لديك حساب؟ سجّل الآن" : "لديك حساب؟ ادخل"}
      </button>
      <SettingsSection />
      <UpdateSection />
    </main>
  );
}

/** صندوق التنبيهات الهادئة داخل التطبيق (99/100/114): يظهر عند فتح التطبيق، بلا إشعارات دفع. */
export function NotificationsSection() {
  const [notes, setNotes] = useState(() => loadNotifications());
  // ما بعد العاشر كان لا يُرى أبداً ويُعلَّم مقروءاً دون رؤية (كونان):
  // «عرض المزيد» يكشف الباقي قبل أي تعليم.
  const [visibleCount, setVisibleCount] = useState(10);
  const unread = unreadNotificationCount();
  if (!notes.length) return null;
  return (
    <section className="space-y-2 rounded-2xl border border-border bg-card p-4 shadow-soft">
      <div className="flex items-center justify-between">
        <h2 className="text-xl font-bold">🔔 تنبيهاتي {unread > 0 ? `(${unread} جديدة)` : ""}</h2>
        <button
          type="button"
          className="text-base font-bold text-primary"
          onClick={() => {
            markAllNotificationsRead();
            setNotes(loadNotifications());
          }}
        >
          تعليم الكل كمقروء
        </button>
      </div>
      <ul className="space-y-2">
        {notes.slice(0, visibleCount).map((n) => (
          <li key={n.id} className={`rounded-xl border border-border p-3 ${n.read ? "opacity-60" : ""}`}>
            <p className="text-lg font-bold">{n.title}</p>
            <p className="text-base text-muted-foreground">{n.body}</p>
          </li>
        ))}
      </ul>
      {notes.length > visibleCount && (
        <button
          type="button"
          className="w-full py-2 text-center text-base font-bold text-primary"
          onClick={() => setVisibleCount((c) => c + 10)}
        >
          عرض المزيد ({notes.length - visibleCount} متبقٍّ)
        </button>
      )}
      <button
        type="button"
        className="w-full py-2 text-center text-base text-muted-foreground"
        onClick={() => {
          clearNotifications();
          setNotes([]);
        }}
      >
        مسح كل التنبيهات
      </button>
    </section>
  );
}

/**
 * الإعدادات (105 توفير البيانات + 107 العرض المريح): مفتاحان محفوظان
 * محلياً على هذا الجهاز. الإعدادات للجميع — تظهر حتى دون تسجيل.
 */
export function SettingsSection() {
  const [dataSaver, setDataSaverState] = useState(() => isDataSaver());
  const [comfortable, setComfortableState] = useState(() => isComfortableView());
  return (
    <section className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-soft">
      <h2 className="text-xl font-bold">⚙️ الإعدادات</h2>
      <label className="flex items-start gap-3 text-lg font-bold">
        <input
          type="checkbox"
          className="mt-1 size-6 shrink-0"
          checked={dataSaver}
          onChange={(e) => {
            setDataSaver(e.target.checked);
            setDataSaverState(e.target.checked);
          }}
        />
        <span>
          📶 وضع توفير البيانات
          <span className="block text-base font-normal text-muted-foreground">يوقف تحميل صور المنتجات تلقائياً ويعرض نصاً وأسعاراً فقط — اضغط أي صورة لتحميلها. مفيد على اتصال 2G ضعيف.</span>
        </span>
      </label>
      <label className="flex items-start gap-3 text-lg font-bold">
        <input
          type="checkbox"
          className="mt-1 size-6 shrink-0"
          checked={comfortable}
          onChange={(e) => {
            setComfortableView(e.target.checked);
            setComfortableState(e.target.checked);
          }}
        />
        <span>
          🔎 عرض مريح
          <span className="block text-base font-normal text-muted-foreground">خط أكبر وأزرار أكبر، والرئيسية مختصرة إلى بحث ودكاكين ومفضلة — وكل شيء آخر يبقى قابلاً للوصول بنقرة.</span>
        </span>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <Button asChild size="xl" variant="secondary"><Link to="/favorites">❤️ مفضلتي</Link></Button>
        <Button asChild size="xl" variant="secondary"><Link to="/bookings">📋 حجوزاتي</Link></Button>
      </div>
    </section>
  );
}
