import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Offer } from "@/lib/market";

// عيب كونان 2026-12-17 (متابعة v1.5.21): سقف سياق المساعد (30) كان
// يُطبَّق في الجلب نفسه — بأطول كلمة فقط — قبل فلترة الدكان وكل
// كلمات المنتج واستبعاد المنتهية. فإذا سبق العرضَ المطلوب 31 عرضاً
// أرخص يطابق أطول كلمة ولا يطابق الباقي، خرج من الجلب أصلاً وكذب
// السياق «لا مطابقة» رغم وجود العرض.
// المحاكاة هنا تحاكي الخادم بأمانة: ترتيب الأرخص أولاً، قصّ عند
// السقف/الصفحة، والمنتهية تُستبعد بعد القصّ (كما في fetchOffers).
const server = vi.hoisted(() => ({ rows: [] as Offer[] }));
const mockInvoke = vi.hoisted(() => vi.fn());

const isExpired = (o: Offer) =>
  !!o.expiry_date && o.expiry_date < new Date().toISOString().slice(0, 10);
const byPrice = (a: Offer, b: Offer) =>
  a.price_syp - b.price_syp || String(a.id).localeCompare(String(b.id));

vi.mock("@/lib/market", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/market")>();
  return {
  ...actual,
  // العقد القديم (v1.5.21): بحث بأطول كلمة + سقف في الجلب.
  fetchOffers: async (filter: { q?: string; limit?: number }) => {
    let rows = [...server.rows].sort(byPrice);
    if (filter.q) {
      const q = filter.q.toLowerCase();
      rows = rows.filter((o) =>
        `${o.name} ${o.description ?? ""} ${o.shop.name}`.toLowerCase().includes(q),
      );
    }
    if (filter.limit) rows = rows.slice(0, filter.limit);
    return rows.filter((o) => !isExpired(o));
  },
  // عقد الصفحات: صفحة من الأرخص أولاً، وrawCount قبل استبعاد المنتهية.
  fetchOffersPage: async (filter: { limit: number; offset: number }) => {
    const page = [...server.rows]
      .sort(byPrice)
      .slice(filter.offset, filter.offset + filter.limit);
    return { offers: page.filter((o) => !isExpired(o)), rawCount: page.length };
  },
};
});
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: mockInvoke } },
}));

import { askAssistant, ASSISTANT_CONTEXT_LIMIT } from "@/lib/assistant";

const offer = (overrides: Partial<Offer> = {}): Offer =>
  ({
    id: "p-1",
    shop_id: "s-1",
    name: "بطاطا",
    category: "خضار",
    description: null,
    unit: "كغ",
    price_syp: 7000,
    price_usd: 0,
    stock: 5,
    photo_url: null,
    visible: true,
    shop: {
      id: "s-1",
      owner_id: null,
      name: "دكان أبو أحمد",
      owner_name: "أبو أحمد",
      phone: "0944000001",
      address: "الشارع الرئيسي",
      lat: null,
      lng: null,
      open_time: "08:00",
      close_time: "20:00",
      status: "approved",
    },
    ...overrides,
  }) as Offer;

const otherShop = (i: number) => ({
  ...offer().shop,
  id: `s-x${i}`,
  name: `دكان آخر ${i}`,
  owner_name: `صاحب آخر ${i}`,
  phone: "0944000099",
});

const sentContext = () =>
  (mockInvoke.mock.calls.at(-1)?.[1]?.body as { context: string }).context;

beforeEach(() => {
  server.rows = [];
  mockInvoke.mockReset();
  mockInvoke.mockResolvedValue({ data: { reply: "تمام" }, error: null });
});

describe("v1.5.22 — assistant cap applies after full filtering, not before", () => {
  it("31 cheaper offers at other shops do not hide the requested shop's offer", async () => {
    server.rows = [
      ...Array.from({ length: 31 }, (_, i) =>
        offer({ id: `p-cheap-${i}`, price_syp: 1000 + i, shop: otherShop(i) }),
      ),
      offer({ id: "p-target", price_syp: 9000 }),
    ];
    const res = await askAssistant("دكان أبو أحمد عندو بطاطا؟", []);
    const context = sentContext();
    expect(context).toContain("أبو أحمد");
    expect(context).not.toContain("لا توجد عروض مطابقة");
    expect(res.offers.map((o) => o.id)).toContain("p-target");
    const lines = context.split("\n").filter((l) => l.includes("المنتج:"));
    expect(lines.length).toBeLessThanOrEqual(ASSISTANT_CONTEXT_LIMIT);
  });

  it("31 cheaper offers matching only one product word do not hide the full match", async () => {
    server.rows = [
      ...Array.from({ length: 31 }, (_, i) =>
        offer({ id: `p-cheap-${i}`, name: "بطاطا", price_syp: 1000 + i }),
      ),
      offer({ id: "p-target", name: "بطاطا حمراء", price_syp: 9000 }),
    ];
    const res = await askAssistant("فيه بطاطا حمراء؟", []);
    expect(sentContext()).toContain("بطاطا حمراء");
    expect(sentContext()).not.toContain("لا توجد عروض مطابقة");
    expect(res.offers.map((o) => o.id)).toContain("p-target");
  });

  it("31 cheaper expired offers do not hide the valid offer", async () => {
    server.rows = [
      ...Array.from({ length: 31 }, (_, i) =>
        offer({ id: `p-exp-${i}`, price_syp: 1000 + i, expiry_date: "2020-01-01" }),
      ),
      offer({ id: "p-target", price_syp: 9000 }),
    ];
    const res = await askAssistant("فيه بطاطا؟", []);
    expect(sentContext()).toContain("بطاطا");
    expect(sentContext()).not.toContain("لا توجد عروض مطابقة");
    expect(res.offers.map((o) => o.id)).toContain("p-target");
  });

  it("a genuine no-match still says so honestly after scanning everything", async () => {
    server.rows = Array.from({ length: 40 }, (_, i) =>
      offer({ id: `p-${i}`, name: "سكر", price_syp: 1000 + i }),
    );
    await askAssistant("فيه كيوي؟", []);
    expect(sentContext()).toContain("لا توجد عروض مطابقة");
  });
});
