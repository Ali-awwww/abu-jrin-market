import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Offer } from "@/lib/market";

// عيب كونان 2026-12-17: سؤال عام يجيب من أرخص 30 دون تنبيه أنه جزء.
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

const offer = (i: number): Offer =>
  ({
    id: `p-${i}`,
    name: `منتج ${i}`,
    category: "عام",
    description: null,
    unit: "قطعة",
    price_syp: 1000 + i,
    price_usd: 0,
    stock: 5,
    shop: {
      id: "s-1", name: "دكان أبو أحمد", owner_name: "أبو أحمد",
      phone: "0944000001", address: "الشارع الرئيسي",
    },
  }) as Offer;

beforeEach(() => {
  server.rows = [];
  mockInvoke.mockReset();
  mockInvoke.mockResolvedValue({ data: { reply: "أرخص شي عندنا كذا" }, error: null });
});

describe("v1.5.23 — general question discloses the cheapest-30 slice (Konan)", () => {
  it("35 offers + general question: reply and context say it is a partial slice", async () => {
    server.rows = Array.from({ length: 35 }, (_, i) => offer(i));
    const res = await askAssistant("شو أرخص شي بالسوق؟", []);
    expect(res.reply).toContain("أرخص 30");
    const context = (mockInvoke.mock.calls.at(-1)?.[1]?.body as { context: string }).context;
    expect(context).toContain("أرخص 30");
  });

  it("few offers + general question: no partial-slice note", async () => {
    server.rows = Array.from({ length: 5 }, (_, i) => offer(i));
    const res = await askAssistant("شو أرخص شي بالسوق؟", []);
    expect(res.reply).not.toContain("أرخص 30");
  });
});
