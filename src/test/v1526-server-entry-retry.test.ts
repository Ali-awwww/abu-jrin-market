import { describe, expect, it } from "vitest";
import { getServerEntry } from "@/server";

// عيب كونان 2026-12-18 03:10Z: getServerEntry في src/server.ts يخزّن
// serverEntryPromise ولا يصفّره عند الرفض، ففشل عابر واحد في الاستيراد
// الديناميكي لمدخل الخادم يُخزَّن طوال عمر الـisolate وكل طلب لاحق يعيد
// رمي الرفض نفسه (500) دون أي إعادة محاولة. المطلوب: تصفير الوعد عند
// الرفض حتى يعيد الطلب التالي الاستيراد، مع اختبار فشل أول ثم نجاح.
describe("getServerEntry retry after transient import failure", () => {
  it("clears the cached promise on rejection so the next call re-imports, then caches success", async () => {
    const entry = { fetch: async () => new Response("ok") };
    let calls = 0;
    const importer = async () => {
      calls += 1;
      if (calls === 1) throw new Error("transient import failure");
      return { default: entry };
    };

    await expect(getServerEntry(importer)).rejects.toThrow("transient import failure");
    await expect(getServerEntry(importer)).resolves.toBe(entry);
    // النجاح يُخزَّن: لا استيراد ثالث.
    await expect(getServerEntry(importer)).resolves.toBe(entry);
    expect(calls).toBe(2);
  });
});
