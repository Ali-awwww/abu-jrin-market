import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchOffers, fetchOffersPage } from "@/lib/market";

// سلسلة استعلام Supabase قابلة للانتظار (thenable) تسجّل كل مرشّح يُستدعى عليها.
const chain = vi.hoisted(() => {
  const c: Record<string, unknown> = {};
  c["select"] = vi.fn(() => c);
  c["eq"] = vi.fn(() => c);
  c["or"] = vi.fn(() => c);
  c["ilike"] = vi.fn(() => c);
  c["order"] = vi.fn(() => c);
  c["range"] = vi.fn(() => c);
  c["then"] = (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
    Promise.resolve({ data: chainData.rows, error: null }).then(resolve, reject);
  return c as {
    select: ReturnType<typeof vi.fn>;
    eq: ReturnType<typeof vi.fn>;
    or: ReturnType<typeof vi.fn>;
    ilike: ReturnType<typeof vi.fn>;
    order: ReturnType<typeof vi.fn>;
    range: ReturnType<typeof vi.fn>;
  };
});
const fromFn = vi.hoisted(() => vi.fn());
const chainData = vi.hoisted(() => ({ rows: [] as unknown[] }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (...args: unknown[]) => fromFn(...args),
    storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) },
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  chainData.rows = [];
  fromFn.mockReturnValue(chain);
});

describe("fetchOffers search", () => {
  it("searches name, description and shop name in one OR filter", async () => {
    const res = await fetchOffers({ q: "بطاطا" });
    expect(res).toEqual([]);
    expect(fromFn).toHaveBeenCalledWith("products");
    expect(chain.eq).toHaveBeenCalledWith("visible", true);
    expect(chain.or).toHaveBeenCalledTimes(1);
    expect(chain.or).toHaveBeenCalledWith(
      "name.ilike.%بطاطا%,description.ilike.%بطاطا%,shop.name.ilike.%بطاطا%",
    );
    expect(chain.ilike).not.toHaveBeenCalled();
  });

  it("escapes LIKE wildcards in the query so % and _ match literally", async () => {
    await fetchOffers({ q: "100%_خصم" });
    expect(chain.or).toHaveBeenCalledWith(
      "name.ilike.%100\\%\\_خصم%,description.ilike.%100\\%\\_خصم%,shop.name.ilike.%100\\%\\_خصم%",
    );
  });

  it("replaces ASCII comma in the query with a space so the OR filter does not misparse", async () => {
    await fetchOffers({ q: "بطاطا, بصل" });
    const calls = (chain.or as unknown as { mock: { calls: unknown[][] } }).mock.calls;
    expect(calls).toHaveLength(1);
    const filter = calls[0]?.[0] as string;
    // الفاصلة فاصل بين مرشّحات or في PostgREST؛ لا يجوز أن تبقى فاصلة ASCII حرفية داخل قيمة مرشّح.
    const terms = filter.split(",");
    expect(terms).toHaveLength(3);
    for (const term of terms) {
      const value = term.split(".ilike.")[1];
      expect(value).not.toContain(",");
    }
    expect(filter).toContain("بطاطا بصل");
  });

  it("replaces open and close parens in the query with a space", async () => {
    await fetchOffers({ q: "بطاطا (طازجة)" });
    // القوسان يصيران مسافة، وتُضاف صيغة التاء المربوطة/الهاء (v1.5.27).
    expect(chain.or).toHaveBeenCalledWith(
      "name.ilike.%بطاطا طازجة%,description.ilike.%بطاطا طازجة%,shop.name.ilike.%بطاطا طازجة%,name.ilike.%بطاطا طازجه%,description.ilike.%بطاطا طازجه%,shop.name.ilike.%بطاطا طازجه%",
    );
  });

  it("leaves the Arabic comma ، untouched — it is not a PostgREST separator", async () => {
    await fetchOffers({ q: "بطاطا، بصل" });
    expect(chain.or).toHaveBeenCalledWith(
      "name.ilike.%بطاطا، بصل%,description.ilike.%بطاطا، بصل%,shop.name.ilike.%بطاطا، بصل%",
    );
  });

  it("still escapes % and _ when the query also contains a comma", async () => {
    await fetchOffers({ q: "100%, خصم_خاص" });
    expect(chain.or).toHaveBeenCalledWith(
      "name.ilike.%100\\% خصم\\_خاص%,description.ilike.%100\\% خصم\\_خاص%,shop.name.ilike.%100\\% خصم\\_خاص%",
    );
  });

  it("no search filter without a query, and whitespace-only counts as no query", async () => {
    await fetchOffers({});
    expect(chain.or).not.toHaveBeenCalled();
    expect(chain.ilike).not.toHaveBeenCalled();
    await fetchOffers({ q: "   " });
    expect(chain.or).not.toHaveBeenCalled();
    // بحث يفرغ بعد التنظيف (فاصلة ASCII وحدها) لا يستدعي .or() أصلاً
    // (عيب كونان 2026-12-17 23:21Z).
    await fetchOffers({ q: "," });
    expect(chain.or).not.toHaveBeenCalled();
  });

  it("a page is cheapest-first with a stable id tiebreak and an inclusive range", async () => {
    // صفحة المساعد (v1.5.22): ترتيب ثابت عبر الصفحات حتى لا يتكرر
    // عرض ولا يضيع عند تساوي الأسعار، وrawCount قبل استبعاد المنتهية
    // حتى لا تُقرأ صفحة كلها منتهية كنهاية للسوق.
    chainData.rows = [
      { id: "p-exp", name: "بطاطا", photo_url: null, expiry_date: "2020-01-01" },
      { id: "p-ok", name: "بطاطا", photo_url: null, expiry_date: null },
    ];
    const page = await fetchOffersPage({ limit: 30, offset: 30 });
    expect(chain.order).toHaveBeenCalledWith("price_syp", { ascending: true });
    expect(chain.order).toHaveBeenCalledWith("id", { ascending: true });
    expect(chain.range).toHaveBeenCalledWith(30, 59);
    expect(page.rawCount).toBe(2);
    expect(page.offers.map((o) => o.id)).toEqual(["p-ok"]);
  });

  it("category filter still applies alongside the search", async () => {
    await fetchOffers({ q: "بطاطا", category: "خضار" });
    expect(chain.eq).toHaveBeenCalledWith("category", "خضار");
    expect(chain.or).toHaveBeenCalledTimes(1);
  });
});
