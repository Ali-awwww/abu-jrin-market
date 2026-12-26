import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { Offer } from "@/lib/market";

// Konan defects after v1.5.27 (2026-12-20/21), market round 1.5.28.
const mockFetchPage = vi.hoisted(() => vi.fn());
const mockInvoke = vi.hoisted(() => vi.fn());
vi.mock("@/lib/market", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/market")>();
  return { ...actual, fetchOffersPage: mockFetchPage };
});
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { functions: { invoke: mockInvoke } },
}));

import { askAssistant } from "@/lib/assistant";
import { consumeLastCapturedError } from "@/lib/error-capture";
import { PagePending } from "@/components/market/PagePending";
import { CancelBookingButton } from "@/components/market/CancelBookingButton";

const shop = {
  id: "s-1", owner_id: null, name: "دكان أبو أحمد", owner_name: "أبو أحمد",
  phone: "0944000001", address: "الشارع الرئيسي", lat: null, lng: null,
  open_time: "08:00", close_time: "20:00", status: "approved" as const,
};
const offer = (id: string, name: string, price: number): Offer => ({
  id, shop_id: "s-1", name, category: "خضار", description: null, unit: "كغ",
  price_syp: price, price_usd: 0, stock: 5, photo_url: null, visible: true,
  shop: { ...shop },
});

beforeEach(() => {
  mockFetchPage.mockReset();
  mockInvoke.mockReset();
  mockInvoke.mockResolvedValue({ data: { reply: "الجواب" }, error: null });
});

describe("assistant partial specific question (Konan 2026-12-20)", () => {
  it("31 potato offers: reply and context carry the partial notice", async () => {
    const all = Array.from({ length: 31 }, (_, i) => offer(`p-${i}`, "بطاطا", 1000 + i));
    mockFetchPage.mockImplementation(async ({ limit, offset }: { limit: number; offset: number }) => ({
      offers: all.slice(offset, offset + limit),
      rawCount: all.slice(offset, offset + limit).length,
    }));
    const res = await askAssistant("شو أغلى بطاطا؟", []);
    expect(res.reply).toContain("ملاحظة");
    const ctx = mockInvoke.mock.calls[0]![1].body.context as string;
    expect(ctx).toContain("تنبيه");
  });

  it("30 potato offers: no partial notice", async () => {
    const all = Array.from({ length: 30 }, (_, i) => offer(`p-${i}`, "بطاطا", 1000 + i));
    mockFetchPage.mockImplementation(async ({ limit, offset }: { limit: number; offset: number }) => ({
      offers: all.slice(offset, offset + limit),
      rawCount: all.slice(offset, offset + limit).length,
    }));
    const res = await askAssistant("شو أغلى بطاطا؟", []);
    expect(res.reply).not.toContain("ملاحظة");
  });
});

describe("assistant single-letter distinguishing token (Konan 2026-12-21)", () => {
  it("فيتامين د does not match فيتامين سي", async () => {
    const all = [offer("p-c", "فيتامين سي", 100), offer("p-d", "فيتامين د", 200)];
    mockFetchPage.mockResolvedValue({ offers: all, rawCount: all.length });
    const res = await askAssistant("بدي فيتامين د", []);
    const ctx = mockInvoke.mock.calls[0]![1].body.context as string;
    expect(ctx).toContain("فيتامين د");
    expect(ctx).not.toContain("فيتامين سي");
    expect(res.offers.map((o) => o.id)).toEqual(["p-d"]);
  });
});

describe("SSR error capture queue (Konan 2026-12-20)", () => {
  it("two overlapping errors are consumed oldest first, neither overwritten", () => {
    const a = new Error("first-request");
    const b = new Error("second-request");
    console.error(a);
    console.error(b);
    expect(consumeLastCapturedError()).toBe(a);
    expect(consumeLastCapturedError()).toBe(b);
    expect(consumeLastCapturedError()).toBeUndefined();
  });
});

describe("PagePending accessibility (Konan 2026-12-21)", () => {
  it("announces loading to screen readers and respects reduced motion", () => {
    const { container } = render(<PagePending />);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText(/جارٍ التحميل/)).toBeInTheDocument();
    expect(container.querySelector(".animate-pulse")?.className).toContain("motion-reduce:animate-none");
  });
});

describe("CancelBookingButton audience text (Konan 2026-12-21)", () => {
  it("owner sees that the buyer will see the cancellation", async () => {
    render(
      <CancelBookingButton
        onConfirm={() => {}}
        productName="بطاطا" qty={2} unit="كغ" pickupTime="غداً صباحاً"
        audience="owner"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "إلغاء الحجز" }));
    expect(await screen.findByText(/سيرى المشتري/)).toBeInTheDocument();
    expect(screen.queryByText(/يمكنك إعادة الحجز/)).toBeNull();
  });

  it("buyer keeps the rebook text", async () => {
    render(
      <CancelBookingButton
        onConfirm={() => {}}
        productName="بطاطا" qty={2} unit="كغ" pickupTime="غداً صباحاً"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "إلغاء الحجز" }));
    expect(await screen.findByText(/يمكنك إعادة الحجز/)).toBeInTheDocument();
  });
});
