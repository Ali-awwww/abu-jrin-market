import { beforeEach, describe, expect, it, vi } from "vitest";
import { toggleProductVisibility, validateProductDraft } from "@/routes/my-shop";
import type { Product } from "@/lib/market";

const setVisibleMock = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }),
    storage: { from: () => ({}) },
    auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }), getUser: async () => ({ data: { user: null } }) },
  },
}));

vi.mock("@/lib/market", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/market")>();
  return { ...actual, setProductVisible: (...args: unknown[]) => setVisibleMock(...args) };
});

const product: Product = {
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
};

const draft = (over: Partial<{ price_syp: string; price_usd: string; stock: string }> = {}) => ({
  price_syp: "7000",
  price_usd: "0.5",
  stock: "5",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  setVisibleMock.mockResolvedValue({ ok: true });
});

describe("toggle product visibility", () => {
  it("a failed toggle shows an Arabic error and does not refresh", async () => {
    setVisibleMock.mockResolvedValue({ ok: false, error: "row-level security" });
    const onDone = vi.fn();
    await toggleProductVisibility(product, onDone);
    expect(setVisibleMock).toHaveBeenCalledWith(product, false);
    expect(toastError).toHaveBeenCalledWith("تعذّر تغيير ظهور المنتج");
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("a successful toggle refreshes and shows no error", async () => {
    const onDone = vi.fn();
    await toggleProductVisibility(product, onDone);
    expect(setVisibleMock).toHaveBeenCalledWith(product, false);
    expect(toastError).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("toggling a hidden product asks to show it", async () => {
    await toggleProductVisibility({ ...product, visible: false }, vi.fn());
    expect(setVisibleMock).toHaveBeenCalledWith({ ...product, visible: false }, true);
  });
});

describe("validateProductDraft", () => {
  it("accepts valid prices and stock, including a free product and empty USD", () => {
    expect(validateProductDraft(draft())).toBeNull();
    expect(validateProductDraft(draft({ price_syp: "0" }))).toBeNull();
    expect(validateProductDraft(draft({ price_usd: "" }))).toBeNull();
    expect(validateProductDraft(draft({ stock: "0" }))).toBeNull();
  });

  it("blocks negative prices and stock with a visible error", () => {
    expect(validateProductDraft(draft({ price_syp: "-5" }))).toBe("السعر بالليرة لا يمكن أن يكون سالباً");
    expect(validateProductDraft(draft({ price_usd: "-1" }))).toBe("السعر بالدولار لا يمكن أن يكون سالباً");
    expect(validateProductDraft(draft({ stock: "-2" }))).toBe("الكمية لا يمكن أن تكون سالبة");
  });

  it("blocks non-numeric and empty SYP price and stock", () => {
    expect(validateProductDraft(draft({ price_syp: "abc" }))).toBe("أدخل السعر بالليرة رقماً صحيحاً");
    expect(validateProductDraft(draft({ price_syp: "" }))).toBe("أدخل السعر بالليرة رقماً صحيحاً");
    expect(validateProductDraft(draft({ price_usd: "abc" }))).toBe("أدخل السعر بالدولار رقماً صحيحاً");
    expect(validateProductDraft(draft({ stock: "كثير" }))).toBe("أدخل الكمية المتوفرة رقماً صحيحاً");
    expect(validateProductDraft(draft({ stock: "" }))).toBe("أدخل الكمية المتوفرة رقماً صحيحاً");
  });
});
