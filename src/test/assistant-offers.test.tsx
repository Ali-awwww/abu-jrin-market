import { describe, expect, it, vi, beforeAll } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Assistant } from "@/components/Assistant";
import type { Offer } from "@/lib/market";

// بطاقات عروض المساعد تأتي من askAssistant (fetchOffers) — نستبدلها
// بعروض ثابتة حتى يكون الاختبار عن عرض البطاقة لا عن الشبكة/Gemini.
const mockAskAssistant = vi.hoisted(() => vi.fn());
vi.mock("@/lib/assistant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/assistant")>();
  return { ...actual, askAssistant: mockAskAssistant };
});
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));

beforeAll(() => {
  // jsdom بلا scrollIntoView؛ المساعد يستدعيها عند كل رسالة جديدة.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Element.prototype as any).scrollIntoView = vi.fn();
});

const shop = {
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
  status: "approved" as const,
};

const offer = (overrides: Partial<Offer> = {}): Offer => ({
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
  shop: { ...shop },
  ...overrides,
});

/** افتح المساعد واسأله سؤالاً، فيرد بعروض ثابتة. */
async function askWithOffers(offers: Offer[]) {
  mockAskAssistant.mockResolvedValue({ reply: "إليك العروض:", offers });
  render(<Assistant />);
  fireEvent.click(screen.getByRole("button", { name: "المساعد الصوتي والنصي" }));
  fireEvent.change(screen.getByPlaceholderText(/اسأل المساعد/), {
    target: { value: "بطاطا" },
  });
  fireEvent.click(screen.getByTitle("إرسال"));
  await screen.findByText("بطاطا");
}

describe("Assistant offer cards availability (N2 — v1.5.12)", () => {
  it("a product switched off (is_available false) with stock hides the call/WhatsApp buttons and the stale stock line", async () => {
    await askWithOffers([offer({ stock: 5, is_available: false })]);
    expect(screen.queryByRole("link", { name: /اتصل بالدكان/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /احجز عبر واتساب/ })).toBeNull();
    // لا «المخزون: 5» قديم لمنتج نافد — شارة «نافد» وملاحظة «نفدت الكمية» بدلاً منه.
    expect(screen.queryByText(/المخزون:/)).toBeNull();
    expect(screen.getByText("نافد — لا حجز حالياً")).toBeInTheDocument();
    expect(screen.getByText(/نفدت الكمية/)).toBeInTheDocument();
  }, 15000);

  it("an available offer still shows both buttons and its stock line", async () => {
    await askWithOffers([offer({ stock: 5, is_available: true })]);
    expect(screen.getByRole("link", { name: /اتصل بالدكان/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /احجز عبر واتساب/ })).toBeInTheDocument();
    expect(screen.getByText(/المخزون: 5/)).toBeInTheDocument();
    expect(screen.queryByText(/نافد/)).toBeNull();
  });

  it("a zero-stock offer hides the buttons like before", async () => {
    await askWithOffers([offer({ stock: 0, is_available: true })]);
    expect(screen.queryByRole("link", { name: /اتصل بالدكان/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /احجز عبر واتساب/ })).toBeNull();
    expect(screen.queryByText(/المخزون:/)).toBeNull();
    expect(screen.getByText("نافد — لا حجز حالياً")).toBeInTheDocument();
  });

  it("an offer without is_available (before the v1.5.11 migration) with stock stays available", async () => {
    // المصنع لا يضع is_available أصلاً — يحاكي صفاً قديماً قبل التهجير.
    await askWithOffers([offer({ stock: 5 })]);
    expect(screen.getByRole("link", { name: /اتصل بالدكان/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /احجز عبر واتساب/ })).toBeInTheDocument();
    expect(screen.getByText(/المخزون: 5/)).toBeInTheDocument();
  });
});
