// اختبارات v1.5.25 — الرقم السوري العاري (9 أرقام تبدأ بـ9) يُطبَّع إلى
// صيغة 963 قبل البريد والتخزين (عيب كونان 2026-12-17): كان 944123456
// يصنع بريداً اصطناعياً مختلفاً عن 0944123456 فلا يدخل صاحبه أو ينشئ
// حسابين لرقم واحد.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { intlPhone, legacyBarePhoneEmail, phoneToEmail, whatsappLink } from "@/lib/market";
import { validateCustomer } from "@/lib/debts";

const FORMS = ["944123456", "0944123456", "+963944123456", "963944123456"];

describe("v1.5.25 — bare Syrian mobile normalizes to one identity (Konan)", () => {
  it("all four forms produce the same intl form and synthetic email", () => {
    for (const f of FORMS) {
      expect(intlPhone(f)).toBe("963944123456");
      expect(phoneToEmail(f)).toBe("963944123456@bgthgxflcrikwbybvebz.supabase.co");
    }
  });

  it("bare form with spaces/dashes and 00963 form also match", () => {
    expect(phoneToEmail("944 123 456")).toBe(phoneToEmail("0944123456"));
    expect(phoneToEmail("00963944123456")).toBe(phoneToEmail("0944123456"));
    expect(phoneToEmail("+963 944 123 456")).toBe(phoneToEmail("0944123456"));
  });

  it("existing correct accounts keep exactly today's email (no breakage)", () => {
    // ما كان ينتجه الكود قبل الإصلاح لهاتين الصيغتين حرفياً:
    expect(phoneToEmail("0944123456")).toBe("963944123456@bgthgxflcrikwbybvebz.supabase.co");
    expect(phoneToEmail("+963944123456")).toBe("963944123456@bgthgxflcrikwbybvebz.supabase.co");
    expect(phoneToEmail("9630944123456")).toBe("963944123456@bgthgxflcrikwbybvebz.supabase.co");
  });

  it("non-bare / wrong-length / foreign numbers are unchanged", () => {
    expect(intlPhone("94412345")).toBe("94412345"); // 8 أرقام
    expect(intlPhone("9441234567")).toBe("9441234567"); // 10 أرقام تبدأ بـ9
    expect(intlPhone("214123456")).toBe("214123456"); // 9 أرقام لا تبدأ بـ9
    expect(intlPhone("+96170123456")).toBe("96170123456"); // غير سوري
    expect(intlPhone("0214123456")).toBe("963214123456"); // أرضي بصفر كما كان
  });

  it("signup metadata phone is the local 09 form for every input form", () => {
    for (const f of FORMS) {
      expect(intlPhone(f).replace(/^963/, "0")).toBe("0944123456");
    }
  });

  it("debts storage accepts the bare form and stores the intl form", () => {
    expect(validateCustomer("زبون", "944123456").phone).toBe("963944123456");
    expect(validateCustomer("زبون", "0944123456").phone).toBe("963944123456");
  });

  it("shop contact links work from a bare stored number", () => {
    expect(whatsappLink("944123456", "خبز", "ربطة")).toContain("https://wa.me/963944123456?");
  });

  it("legacy bare-account fallback email is derived for login retry only", () => {
    for (const f of FORMS) {
      expect(legacyBarePhoneEmail(f)).toBe("944123456@bgthgxflcrikwbybvebz.supabase.co");
    }
    // لا احتياطي لغير الجوال السوري العاري الصيغة:
    expect(legacyBarePhoneEmail("0214123456")).toBeNull();
    expect(legacyBarePhoneEmail("+96170123456")).toBeNull();
    expect(legacyBarePhoneEmail("94412345")).toBeNull();
  });

  it("version lock: package.json is 1.5.27 / versionCode 32", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf-8")) as {
      version: string;
      versionCode: number;
    };
    expect(pkg.version).toBe("1.5.27");
    expect(pkg.versionCode).toBe(32);
  });
});
