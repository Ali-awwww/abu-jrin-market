import { beforeAll, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { formatUsd, hasUsdPrice, type Offer, type Product } from "@/lib/market";
import { CURRENT_VERSION } from "@/lib/updateCheck";
import { OfferCard } from "@/components/market/OfferCard";
import { Assistant } from "@/components/Assistant";
import { CancelBookingButton } from "@/components/market/CancelBookingButton";
import { MyShopProductCard } from "@/routes/my-shop";

// OfferCard يرسم روابط TanStack Router؛ نستبدل Link بوسم a عادي.
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Link: ({ to: _to, params: _params, search: _search, children, ...rest }: any) => (
      // eslint-disable-next-line jsx-a11y/anchor-has-content
      <a {...rest}>{children}</a>
    ),
  };
});

// بطاقات عروض المساعد تأتي من askAssistant — نستبدلها بعروض ثابتة.
const mockAskAssistant = vi.hoisted(() => vi.fn());
vi.mock("@/lib/assistant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/assistant")>();
  return { ...actual, askAssistant: mockAskAssistant };
});
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
    storage: { from: () => ({}) },
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }), getUser: async () => ({ data: { user: null } }) },
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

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

const offer = (overrides: Partial<Offer> = {}): Offer & { photoSrc?: string | null } => ({
  id: "p-1",
  shop_id: "s-1",
  name: "بطاطا",
  category: "خضار",
  description: null,
  unit: "كغ",
  price_syp: 100,
  price_usd: 0,
  stock: 5,
  photo_url: null,
  visible: true,
  photoSrc: null,
  shop: { ...shop },
  ...overrides,
});

const product = (overrides: Partial<Product> = {}): Product => ({
  id: "p-1",
  shop_id: "shop-1",
  name: "بطاطا",
  category: "خضار",
  unit: "كغ",
  price_syp: 7000,
  price_usd: 0,
  stock: 5,
  photo_url: null,
  visible: true,
  expiry_date: "2027-06-01",
  updated_at: new Date().toISOString(),
  ...overrides,
});

describe("v1.5.13 — hide sub-cent USD (183)", () => {
  it("formatUsd hides zero and anything under one cent, and keeps real cents", () => {
    expect(formatUsd(0)).toBe("");
    expect(formatUsd(0.009)).toBe("");
    expect(formatUsd(0.01)).toBe("$0.01");
    expect(formatUsd(0.5)).toBe("$0.50");
    expect(formatUsd(5)).toBe("$5.00");
    expect(formatUsd(NaN)).toBe("");
  });

  it("hasUsdPrice is false under one cent and true at one cent", () => {
    expect(hasUsdPrice(0)).toBe(false);
    expect(hasUsdPrice(0.009)).toBe(false);
    expect(hasUsdPrice(0.01)).toBe(true);
  });

  it("OfferCard with an empty USD field shows SYP only — no $0.00 and no dangling /", () => {
    const { container } = render(<OfferCard offer={offer({ price_usd: 0 })} distance={null} />);
    expect(screen.getByText(/ل\.س/)).toBeInTheDocument();
    expect(container.textContent).not.toContain("$");
    expect(container.textContent).toContain("/ كغ"); // v1.5.19: الوحدة مع الليرة دائماً
  });

  it("OfferCard with a real USD price shows it glued to the unit on one nowrap line", () => {
    render(<OfferCard offer={offer({ price_usd: 0.5 })} distance={null} />);
    const usd = screen.getByText(/\$0\.50/);
    expect(usd.closest("p")?.className).toContain("whitespace-nowrap");
    expect(usd.closest("p")?.textContent).toContain("/ كغ");
  });
});

describe("v1.5.13 — price blocks never wrap (181)", () => {
  it("the SYP price unit carries whitespace-nowrap", () => {
    render(<OfferCard offer={offer({ price_usd: 0.5 })} distance={null} />);
    const syp = screen.getByText(/ل\.س/);
    expect(syp.closest("span")?.className).toContain("whitespace-nowrap");
  });

  it("with an old price, each price is its own nowrap unit and the line may break only between them", () => {
    render(<OfferCard offer={offer({ price_usd: 0.5, old_price_syp: 9000, price_syp: 7000 })} distance={null} />);
    const units = screen.getAllByText(/ل\.س/);
    expect(units.length).toBe(2);
    for (const u of units) expect(u.closest("span")?.className).toContain("whitespace-nowrap");
    // السطر نفسه بلا nowrap: يلتف بين الوحدتين فقط، لا داخل أي سعر.
    expect(units[0]!.closest("p")?.className).not.toContain("whitespace-nowrap");
  });

  it("the full cash warning line is present with no truncation class", () => {
    render(<OfferCard offer={offer({})} distance={null} />);
    const warn = screen.getByText("ادفع نقداً عند الاستلام فقط — لا تحوّل أي مبلغ مقدماً لأي سبب");
    expect(warn).toBeInTheDocument();
    expect(warn.className).not.toMatch(/truncate|line-clamp/);
  });
});

describe("v1.5.13 — my-shop product card on narrow widths (182)", () => {
  function renderCard(p: Product) {
    return render(
      <MyShopProductCard
        product={p}
        shopId="shop-1"
        onRenew={vi.fn()}
        onEdit={vi.fn()}
        onToggleAvailability={vi.fn()}
        onToggleVisibility={vi.fn()}
        onDeleted={vi.fn()}
      />,
    );
  }

  it("the five action buttons sit in their own row below the text, not inside it", () => {
    renderCard(product());
    const li = screen.getByText("بطاطا").closest("li");
    expect(li).not.toBeNull();
    const rows = Array.from(li!.children);
    // الصف الأول: النص (الاسم + السعر + التاريخ)؛ الصف الثاني: الأزرار الخمسة.
    expect(rows.length).toBe(2);
    expect(rows[0]!.querySelector("button")).toBeNull();
    expect(rows[1]!.querySelectorAll("button").length).toBe(5);
    expect(rows[1]!.className).toContain("flex-wrap");
  });

  it("price and expiry date never wrap: their spans carry whitespace-nowrap", () => {
    const { container } = renderCard(product({ price_usd: 0.5 }));
    const date = screen.getByText("2027-06-01");
    expect(date.closest("span")?.className).toContain("whitespace-nowrap");
    expect(date.getAttribute("dir")).toBe("ltr");
    const price = screen.getByText(/ل\.س/);
    expect(price.closest("span")?.className).toContain("whitespace-nowrap");
    expect(container.textContent).toContain("$0.50");
  });

  it("with an old price, each price is its own nowrap unit", () => {
    renderCard(product({ price_usd: 0.5, old_price_syp: 9000, price_syp: 7000 }));
    const units = screen.getAllByText(/ل\.س/);
    expect(units.length).toBe(2);
    for (const u of units) expect(u.closest("span")?.className).toContain("whitespace-nowrap");
  });

  it("an empty USD field hides the dollar with no dangling separator", () => {
    const { container } = renderCard(product({ price_usd: 0 }));
    expect(container.textContent).not.toContain("$");
    expect(container.textContent).not.toContain("· $");
    expect(screen.getByText(/ل\.س/)).toBeInTheDocument();
  });
});

describe("v1.5.13 — single source of version (132)", () => {
  it("CURRENT_VERSION equals the version in package.json", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf-8")) as {
      version: string;
    };
    expect(CURRENT_VERSION).toBe(pkg.version);
    // (v1.5.14): القفل الحرفي للإصدار الحالي يعيش في ملف اختبار أحدث
    // دورة (v1514.test.tsx) — هذا الملف يثبت الآلية فقط، فلا يفشل
    // عند رفع الإصدار في دورة لاحقة.
  });

  it("updateCheck.ts derives the version from the build define, not a hand-typed string", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/updateCheck.ts"), "utf-8");
    expect(src).toContain("__APP_VERSION__");
    expect(src).not.toMatch(/CURRENT_VERSION\s*=\s*"1\.5\.\d+"/);
  });
});

describe("v1.5.13 — floating assistant button out of the content's way (184/185)", () => {
  it("the assistant button sits above the bottom padding band (bottom-24), not bottom-20", () => {
    render(<Assistant />);
    const btn = screen.getByRole("button", { name: "المساعد الصوتي والنصي" });
    const fixed = btn.closest("div.fixed");
    expect(fixed).not.toBeNull();
    expect(fixed!.className).toContain("bottom-24");
    expect(fixed!.className).not.toContain("bottom-20");
  });
});

describe("v1.5.13 — cancel booking asks first (F4)", () => {
  const props = {
    productName: "بطاطا",
    qty: 2,
    unit: "كغ",
    pickupTime: "غداً 10:00",
  };

  it("nothing happens until the dialog is confirmed; the dismiss button reads «تراجع» not «إلغاء»", () => {
    const onConfirm = vi.fn();
    render(<CancelBookingButton onConfirm={onConfirm} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "إلغاء الحجز" }));
    expect(screen.getByText("هل أنت متأكد من إلغاء هذا الحجز؟")).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog");
    // لا زر رفض مسمّى «إلغاء» إطلاقاً — الكلمة نفسها هي الفعل.
    expect(within(dialog).queryByRole("button", { name: "إلغاء" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "تراجع" }));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("confirming calls onConfirm exactly once, even on a double click", () => {
    const onConfirm = vi.fn();
    render(<CancelBookingButton onConfirm={onConfirm} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "إلغاء الحجز" }));
    const dialog = screen.getByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "إلغاء الحجز" });
    // نقرة تأكيد ثم نقرة ثانية على الزر نفسه (بعد أن أُغلق الحوار):
    // الثانية بلا أثر — الإلغاء UPDATE idempotent أصلاً.
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("the dialog names the product, qty and pickup time", () => {
    render(<CancelBookingButton onConfirm={vi.fn()} {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "إلغاء الحجز" }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/بطاطا/)).toBeInTheDocument();
    expect(within(dialog).getByText(/2 كغ/)).toBeInTheDocument();
    expect(within(dialog).getByText(/غداً 10:00/)).toBeInTheDocument();
  });
});
