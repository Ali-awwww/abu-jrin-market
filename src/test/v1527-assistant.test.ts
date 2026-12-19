import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Offer } from "@/lib/market";

// سياق المساعد لا يعرف التوفر/الإغلاق المؤقت (كونان 2026-12-18):
// غير المتوفر والمغلق مؤقتاً خارج المطابقة والسياق والهاتف كلياً.
const server = vi.hoisted(() => ({ rows: [] as Offer[] }));
const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/market", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/market")>();
  return {
    ...actual,
    fetchOffersPage: async (filter: { limit: number; offset: number }) => {
      const page = [...server.rows]
        .sort((a, b) => a.price_syp - b.price_syp)
        .slice(filter.offset, filter.offset + filter.limit);
      return { offers: page, rawCount: page.length };
    },
  };
});
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: mockInvoke } },
}));

import { askAssistant } from "@/lib/assistant";

const offer = (id: string, over: Partial<Offer> = {}): Offer =>
  ({
    id, shop_id: "s-1", name: "إسمنت", category: "أدوات بناء", description: null,
    unit: "كيس", price_syp: 50000, price_usd: 0, stock: 5, is_available: true,
    photo_url: null, visible: true, expiry_date: null,
    shop: {
      id: "s-1", owner_id: null, name: "دكان البناء", owner_name: "أبو أحمد",
      phone: "0944000001", address: "الشارع الرئيسي", lat: null, lng: null,
      open_time: "08:00", close_time: "20:00", status: "approved",
      temp_closed: false, closed_until: null,
    },
    ...over,
  }) as Offer;

beforeEach(() => {
  mockInvoke.mockReset();
  mockInvoke.mockResolvedValue({ data: { reply: "رد المساعد" }, error: null });
});

describe("v1.5.27 — assistant availability/temp-closed + hamza", () => {
  it("«اسمنت» يطابق «إسمنت» المتوفر", async () => {
    server.rows = [offer("a")];
    const res = await askAssistant("فيه اسمنت؟", []);
    expect(res.offers.map((o) => o.id)).toEqual(["a"]);
    const body = mockInvoke.mock.calls.at(-1)?.[1]?.body as { context: string };
    expect(body.context).toContain("إسمنت");
  });

  it("غير المتوفر (مبدّل مغلق مع مخزون) لا يدخل السياق ولا الهاتف", async () => {
    server.rows = [offer("a", { is_available: false })];
    const res = await askAssistant("رقم هاتف دكان الإسمنت", []);
    expect(res.offers).toEqual([]);
    const body = mockInvoke.mock.calls.at(-1)?.[1]?.body as { context: string };
    expect(body.context).toContain("غير متوفر");
    expect(body.context).not.toContain("0944000001");
  });

  it("المغلق مؤقتاً لا يدخل السياق ولا الهاتف", async () => {
    const closed = offer("a");
    closed.shop = {
      ...closed.shop, temp_closed: true,
      closed_until: new Date(Date.now() + 24 * 3600_000).toISOString(),
    };
    server.rows = [closed];
    const res = await askAssistant("فيه اسمنت؟", []);
    expect(res.offers).toEqual([]);
    const body = mockInvoke.mock.calls.at(-1)?.[1]?.body as { context: string };
    expect(body.context).toContain("مغلق مؤقتاً");
    expect(body.context).not.toContain("0944000001");
  });

  it("تاريخ طويل يُقصّ قبل الإرسال فلا يرفضه سقف 64KB", async () => {
    server.rows = [offer("a")];
    const history = Array.from({ length: 60 }, (_, i) => ({
      role: (i % 2 ? "assistant" : "user") as "user" | "assistant",
      content: "س".repeat(4000),
    }));
    await askAssistant("فيه اسمنت؟", history);
    const body = mockInvoke.mock.calls.at(-1)?.[1]?.body as { history: unknown[] };
    expect(body.history.length).toBeLessThanOrEqual(10);
    expect(JSON.stringify(body).length).toBeLessThan(64_000);
  });
});
