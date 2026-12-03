import { beforeEach, describe, expect, it, vi } from "vitest";
import { renewProductForOwner, toggleProductAvailability, toggleProductVisibility, validateProductDraft } from "@/routes/my-shop";
import type { Product } from "@/lib/market";

const setVisibleMock = vi.hoisted(() => vi.fn());
const setAvailableMock = vi.hoisted(() => vi.fn());
const renewMock = vi.hoisted(() => vi.fn());
const canRenewMock = vi.hoisted(() => vi.fn());
const markRenewedMock = vi.hoisted(() => vi.fn());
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
  return {
    ...actual,
    setProductVisible: (...args: unknown[]) => setVisibleMock(...args),
    setProductAvailable: (...args: unknown[]) => setAvailableMock(...args),
    renewProduct: (...args: unknown[]) => renewMock(...args),
    canRenewProduct: (...args: unknown[]) => canRenewMock(...args),
    markProductRenewed: (...args: unknown[]) => markRenewedMock(...args),
  };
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

const draft = (over: Partial<{ price_syp: string; price_usd: string; stock: string; expiry_date: string }> = {}) => ({
  price_syp: "7000",
  price_usd: "0.5",
  stock: "5",
  expiry_date: "",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  setVisibleMock.mockResolvedValue({ ok: true });
  setAvailableMock.mockResolvedValue({ ok: true });
  renewMock.mockResolvedValue({ ok: true });
  canRenewMock.mockReturnValue(true);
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

describe("toggle product availability (79)", () => {
  it("an available product is flagged out of stock, with a success toast and refresh", async () => {
    const onDone = vi.fn();
    await toggleProductAvailability({ ...product, is_available: true }, onDone);
    expect(setAvailableMock).toHaveBeenCalledWith({ ...product, is_available: true }, false);
    expect(toastSuccess).toHaveBeenCalledWith("صار المنتج نافداً — لن يظهر كمتاح للمشترين");
    expect(toastError).not.toHaveBeenCalled();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("a flagged-out product returns to available", async () => {
    const onDone = vi.fn();
    await toggleProductAvailability({ ...product, is_available: false }, onDone);
    expect(setAvailableMock).toHaveBeenCalledWith({ ...product, is_available: false }, true);
    expect(toastSuccess).toHaveBeenCalledWith("عاد المنتج متوفراً للمشترين");
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("a product from before the migration (no flag) is flagged out of stock on first tap", async () => {
    const onDone = vi.fn();
    await toggleProductAvailability(product, onDone);
    expect(setAvailableMock).toHaveBeenCalledWith(product, false);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("a failed toggle shows an Arabic error and does not refresh", async () => {
    setAvailableMock.mockResolvedValue({ ok: false, error: "row-level security" });
    const onDone = vi.fn();
    await toggleProductAvailability({ ...product, is_available: true }, onDone);
    expect(setAvailableMock).toHaveBeenCalledWith({ ...product, is_available: true }, false);
    expect(toastError).toHaveBeenCalledWith("تعذّر تغيير توفر المنتج");
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });
});

describe("renew product (once a day)", () => {
  it("a renew inside the daily limit is blocked before any server call", async () => {
    canRenewMock.mockReturnValue(false);
    const onDone = vi.fn();
    await renewProductForOwner(product, onDone);
    expect(renewMock).not.toHaveBeenCalled();
    expect(markRenewedMock).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("جدّدت هذا المنتج اليوم — يمكنك تجديده مجدداً غداً");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("a successful renew records the day, toasts success and refreshes", async () => {
    const onDone = vi.fn();
    await renewProductForOwner(product, onDone);
    expect(renewMock).toHaveBeenCalledWith(product);
    expect(markRenewedMock).toHaveBeenCalledWith(product.id);
    expect(toastSuccess).toHaveBeenCalledWith("تم تجديد المنتج — ظهر في أعلى «وصل حديثاً»");
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("a failed renew shows an Arabic error and does not record the day", async () => {
    renewMock.mockResolvedValue({ ok: false, error: "offline" });
    const onDone = vi.fn();
    await renewProductForOwner(product, onDone);
    expect(markRenewedMock).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("تعذّر تجديد المنتج");
    expect(onDone).not.toHaveBeenCalled();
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

  it("blocks a past or malformed expiry date, accepts a future one", () => {
    expect(validateProductDraft(draft({ expiry_date: "2020-01-01" }))).toBe(
      "أدخل تاريخ انتهاء صحيحاً (YYYY-MM-DD) وليس في الماضي",
    );
    expect(validateProductDraft(draft({ expiry_date: "10-12-2026" }))).toBe(
      "أدخل تاريخ انتهاء صحيحاً (YYYY-MM-DD) وليس في الماضي",
    );
    expect(validateProductDraft(draft({ expiry_date: "2999-01-01" }))).toBeNull();
  });

  it("D4: rejects impossible calendar dates (30 February never exists)", () => {
    // Date.parse يدوّر «2027-02-30» إلى 2 مارس فيُقبل خطأً — التحقق الصارم يرفضه.
    expect(validateProductDraft(draft({ expiry_date: "2027-02-30" }))).toBe(
      "أدخل تاريخ انتهاء صحيحاً (YYYY-MM-DD) وليس في الماضي",
    );
    expect(validateProductDraft(draft({ expiry_date: "2026-02-30" }))).toBe(
      "أدخل تاريخ انتهاء صحيحاً (YYYY-MM-DD) وليس في الماضي",
    );
    expect(validateProductDraft(draft({ expiry_date: "2027-04-31" }))).toBe(
      "أدخل تاريخ انتهاء صحيحاً (YYYY-MM-DD) وليس في الماضي",
    );
    expect(validateProductDraft(draft({ expiry_date: "2028-02-29" }))).toBeNull(); // كبيسة حقيقية.
  });
});
