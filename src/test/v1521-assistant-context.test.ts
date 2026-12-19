import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Offer } from "@/lib/market";

// عيب كونان 2026-12-17: كل سؤال للمساعد كان يرسل السوق كله (مع هاتف
// كل دكان) إلى chat-assistant بلا فلترة ولا سقف. هذه الاختبارات تفحص
// ما يُرسل فعلاً في جسم invoke، لا البطاقات فقط.
const mockFetchOffersPage = vi.hoisted(() => vi.fn());
const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/market", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/market")>();
  return { ...actual, fetchOffersPage: mockFetchOffersPage };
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


// محاكاة صفحات الخادم: الأرخص أولاً، والصفحة تُقصّ عند limit من offset.
let dataset: Offer[] = [];
const setDataset = (rows: Offer[]) => {
  dataset = rows;
  mockFetchOffersPage.mockImplementation(
    async (filter: { limit: number; offset: number }) => {
      const page = [...dataset]
        .sort((a, b) => a.price_syp - b.price_syp)
        .slice(filter.offset, filter.offset + filter.limit);
      return { offers: page, rawCount: page.length };
    },
  );
};

const sentContext = () =>
  (mockInvoke.mock.calls.at(-1)?.[1]?.body as { context: string }).context;

beforeEach(() => {
  mockFetchOffersPage.mockReset();
  setDataset([]);
  mockInvoke.mockReset();
  mockInvoke.mockResolvedValue({ data: { reply: "تمام" }, error: null });
});

describe("v1.5.21 — assistant context is filtered, capped, phone-free", () => {
  it("a single-product question sends only matching offers, without any phone", async () => {
    // حتى لو رجع الجلب بعرض غير مطابق، لا يصل إلى النموذج.
    setDataset([
      offer(),
      offer({
        id: "p-2",
        name: "حذاء رياضي",
        category: "أحذية",
        shop: {
          ...offer().shop,
          id: "s-2",
          name: "دكان أبو سالم",
          owner_name: "أبو سالم",
          phone: "0944000002",
        },
      }),
    ]);
    const res = await askAssistant("فيه بطاطا؟", []);
    // الجلب صفحات بحجم السقف من الأرخص، لا السوق كله دفعة واحدة؛
    // والفلترة الكاملة قبل قصّ السياق (انظر v1522).
    expect(mockFetchOffersPage).toHaveBeenCalledTimes(1);
    const arg = mockFetchOffersPage.mock.calls[0]?.[0] as { limit?: number; offset?: number };
    expect(arg.limit).toBe(ASSISTANT_CONTEXT_LIMIT);
    expect(arg.offset).toBe(0);
    const context = sentContext();
    expect(context).toContain("بطاطا");
    expect(context).not.toContain("حذاء");
    expect(context).not.toContain("أبو سالم");
    expect(context).not.toContain("0944000001");
    expect(context).not.toContain("0944000002");
    expect(context).not.toContain("الهاتف");
    expect(res.offers.map((o) => o.name)).toEqual(["بطاطا"]);
  });

  it("context is capped even when many offers match", async () => {
    setDataset(
      Array.from({ length: 100 }, (_, i) =>
        offer({ id: `p-${i}`, name: `بطاطا صنف ${i}`, price_syp: 1000 + i }),
      ),
    );
    await askAssistant("بطاطا", []);
    const lines = sentContext().split("\n").filter((l) => l.includes("المنتج:"));
    expect(lines.length).toBeLessThanOrEqual(ASSISTANT_CONTEXT_LIMIT);
    expect(ASSISTANT_CONTEXT_LIMIT).toBeGreaterThan(0);
  });

  it("phone is included only when the question asks for it, and only for matched shops", async () => {
    setDataset([offer()]);
    await askAssistant("شو رقم هاتف دكان أبو أحمد؟", []);
    expect(sentContext()).toContain("0944000001");
  });

  it("a shop question sends only that shop's offers", async () => {
    setDataset([
      offer(),
      offer({
        id: "p-3",
        name: "سكر",
        shop: { ...offer().shop, id: "s-2", name: "دكان أبو سالم", owner_name: "أبو سالم" },
      }),
    ]);
    await askAssistant("شو عند دكان أبو أحمد", []);
    const context = sentContext();
    expect(context).toContain("بطاطا");
    expect(context).not.toContain("سكر");
    expect(context).not.toContain("أبو سالم");
  });

  it("no match is reported honestly, not as an empty database", async () => {
    setDataset([]);
    await askAssistant("فيه كيوي؟", []);
    const context = sentContext();
    expect(context).toContain("لا توجد عروض مطابقة");
    expect(context).not.toContain("قاعدة البيانات فارغة");
  });

  it("a general question still gets a capped market context", async () => {
    setDataset([offer()]);
    await askAssistant("شو أرخص شي بالسوق؟", []);
    const arg = mockFetchOffersPage.mock.calls[0]?.[0] as { limit?: number; offset?: number };
    expect(arg.limit).toBe(ASSISTANT_CONTEXT_LIMIT);
    expect(sentContext()).toContain("بطاطا");
  });

  it("a greeting alone shows no offer cards", async () => {
    setDataset([offer()]);
    const res = await askAssistant("مرحبا", []);
    expect(res.offers).toEqual([]);
    expect(sentContext()).not.toContain("0944000001");
  });
});
