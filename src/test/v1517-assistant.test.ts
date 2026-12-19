import { describe, expect, it, vi } from "vitest";

// فشل جلب العروض لا يجعل المساعد يدّعي قاعدة فارغة (كونان 2026-12-16).
const mockFetchOffersPage = vi.hoisted(() => vi.fn());
const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/market", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/market")>();
  return { ...actual, fetchOffersPage: mockFetchOffersPage };
});
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: mockInvoke } },
}));

import { askAssistant } from "@/lib/assistant";

describe("v1.5.17 — assistant distinguishes fetch failure from empty database", () => {
  it("fetchOffersPage rejection returns an honest reply and never calls the AI with a false empty context", async () => {
    mockFetchOffersPage.mockRejectedValue(new Error("network down"));
    const res = await askAssistant("فيه بطاطا؟", []);
    expect(res.offers).toEqual([]);
    expect(res.reply).toContain("تعذّر جلب منتجات السوق");
    expect(res.reply).not.toContain("فارغة");
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it("genuinely empty offers still reach the assistant as empty", async () => {
    mockFetchOffersPage.mockResolvedValue({ offers: [], rawCount: 0 });
    mockInvoke.mockResolvedValue({ data: { reply: "لا منتجات حالياً" }, error: null });
    // منذ v1.5.21 الجلب مرشّح بالسؤال: «قاعدة فارغة» تُقال فقط حين
    // يكون السؤال عاماً عن السوق ويرجع فارغاً؛ سؤال منتج محدد بلا
    // مطابقة سياقه «لا عروض مطابقة» (مغطى في v1521).
    const res = await askAssistant("شو عندكم بالسوق؟", []);
    expect(res.reply).toBe("لا منتجات حالياً");
    const body = mockInvoke.mock.calls.at(-1)?.[1]?.body as { context: string };
    expect(body.context).toContain("فارغة");
  });
});
