import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { deleteProduct, renewProduct, setProductVisible, type Product } from "@/lib/market";
import { DeleteProductButton } from "@/routes/my-shop";

const deleteEq2 = vi.hoisted(() => vi.fn());
const deleteEq1 = vi.hoisted(() => vi.fn());
const deleteFn = vi.hoisted(() => vi.fn());
const fromFn = vi.hoisted(() => vi.fn());
const removeFn = vi.hoisted(() => vi.fn());
const storageFromFn = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const updateEq2 = vi.hoisted(() => vi.fn());
const updateEq1 = vi.hoisted(() => vi.fn());
const updateFn = vi.hoisted(() => vi.fn());

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (...args: unknown[]) => fromFn(...args),
    storage: { from: (...args: unknown[]) => storageFromFn(...args) },
  } as unknown as SupabaseClient,
}));

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
}));

const product: Product = {
  id: "p-1",
  shop_id: "shop-1",
  name: "بطاطا",
  category: "خضار",
  unit: "كغ",
  price_syp: 7000,
  price_usd: 0,
  stock: 5,
  photo_url: "user-1/123-batata.jpg",
  visible: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  deleteEq2.mockResolvedValue({ error: null });
  deleteEq1.mockReturnValue({ eq: deleteEq2 });
  deleteFn.mockReturnValue({ eq: deleteEq1 });
  // renewProduct يقرأ الصف الراجع (.select().maybeSingle()) للتحقق من
  // الرفع الفعلي، بينما setProductVisible ينتظر السلسلة مباشرة — فالمحاكاة
  // قابلة للانتظار وتحمل select معاً، والقيمة نفسها للمسارين.
  const updateResult = { data: { updated_at: new Date().toISOString() }, error: null };
  updateEq2.mockImplementation(() => ({
    then: (resolve: (v: typeof updateResult) => void) => resolve(updateResult),
    select: () => ({ maybeSingle: () => Promise.resolve(updateResult) }),
  }));
  updateEq1.mockReturnValue({ eq: updateEq2 });
  updateFn.mockReturnValue({ eq: updateEq1 });
  fromFn.mockReturnValue({ delete: deleteFn, update: updateFn });
  removeFn.mockResolvedValue({ data: [], error: null });
  storageFromFn.mockReturnValue({ remove: removeFn });
});

describe("delete product", () => {
  it("delete is scoped to the owner's shop and removes the photo after the row is gone", async () => {
    const res = await deleteProduct(product);
    expect(res.ok).toBe(true);
    expect(fromFn).toHaveBeenCalledWith("products");
    expect(deleteFn).toHaveBeenCalled();
    expect(deleteEq1).toHaveBeenCalledWith("id", "p-1");
    expect(deleteEq2).toHaveBeenCalledWith("shop_id", "shop-1");
    expect(storageFromFn).toHaveBeenCalledWith("product-photos");
    expect(removeFn).toHaveBeenCalledWith(["user-1/123-batata.jpg"]);
  });

  it("a failed delete leaves the row and the photo untouched", async () => {
    deleteEq2.mockResolvedValue({ error: { message: "row-level security" } });
    const res = await deleteProduct(product);
    expect(res.ok).toBe(false);
    expect(removeFn).not.toHaveBeenCalled();
  });

  it("a product without a photo deletes the row only", async () => {
    const res = await deleteProduct({ ...product, photo_url: null });
    expect(res.ok).toBe(true);
    expect(removeFn).not.toHaveBeenCalled();
  });

  it("the confirm dialog gates the delete: no call before confirming, no call on cancel", async () => {
    const onDeleted = vi.fn();
    render(<DeleteProductButton product={product} shopId="shop-1" onDeleted={onDeleted} />);
    fireEvent.click(screen.getByLabelText("حذف"));
    expect(screen.getByText("هل أنت متأكد من حذف هذا المنتج؟")).toBeInTheDocument();
    expect(deleteFn).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "إلغاء" }));
    expect(deleteFn).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
    // مهلة أطول من الافتراضي (5ث): فتح/إغلاق حوار Radix يأخذ ~2ث حتى دون حمل،
    // ويتجاوز 5ث عند تشغيل الملفات بالتوازي على جهاز مثقل — الفشل كان مهلة فقط لا تأكيداً.
  }, 15000);

  it("confirming deletes, toasts success and refreshes the list", async () => {
    const onDeleted = vi.fn();
    render(<DeleteProductButton product={product} shopId="shop-1" onDeleted={onDeleted} />);
    fireEvent.click(screen.getByLabelText("حذف"));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "حذف" }));
    await waitFor(() => expect(deleteEq2).toHaveBeenCalledWith("shop_id", "shop-1"));
    expect(toastSuccess).toHaveBeenCalledWith("تم حذف المنتج");
    expect(onDeleted).toHaveBeenCalled();
  });

  it("a failed delete toasts an Arabic error and does not refresh", async () => {
    deleteEq2.mockResolvedValue({ error: { message: "offline" } });
    const onDeleted = vi.fn();
    render(<DeleteProductButton product={product} shopId="shop-1" onDeleted={onDeleted} />);
    fireEvent.click(screen.getByLabelText("حذف"));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "حذف" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("تعذّر حذف المنتج"));
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("a failed photo removal still deletes the product but logs a warning with id and path", async () => {
    removeFn.mockResolvedValue({ data: null, error: { message: "storage down" } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const res = await deleteProduct(product);
      expect(res.ok).toBe(true);
      expect(removeFn).toHaveBeenCalledWith(["user-1/123-batata.jpg"]);
      expect(warn).toHaveBeenCalled();
      const message = warn.mock.calls.map((c) => c.join(" ")).join(" ");
      expect(message).toContain("p-1");
      expect(message).toContain("user-1/123-batata.jpg");
    } finally {
      warn.mockRestore();
    }
  });

  it("toggle visibility is scoped to the product inside its own shop", async () => {
    const res = await setProductVisible(product, false);
    expect(res.ok).toBe(true);
    expect(fromFn).toHaveBeenCalledWith("products");
    expect(updateFn).toHaveBeenCalledWith({ visible: false });
    expect(updateEq1).toHaveBeenCalledWith("id", "p-1");
    expect(updateEq2).toHaveBeenCalledWith("shop_id", "shop-1");
  });

  it("a failed visibility update reports not-ok", async () => {
    updateEq2.mockResolvedValue({ error: { message: "row-level security" } });
    const res = await setProductVisible(product, true);
    expect(res.ok).toBe(false);
    expect(res.error).toBe("row-level security");
  });

  it("renew touches only updated_at and is scoped to the product inside its own shop", async () => {
    const res = await renewProduct(product);
    expect(res.ok).toBe(true);
    expect(fromFn).toHaveBeenCalledWith("products");
    expect(updateFn).toHaveBeenCalledWith({ updated_at: expect.any(String) });
    expect(updateEq1).toHaveBeenCalledWith("id", "p-1");
    expect(updateEq2).toHaveBeenCalledWith("shop_id", "shop-1");
  });

  it("a failed renew reports not-ok", async () => {
    const fail = { data: null, error: { message: "row-level security" } };
    updateEq2.mockImplementation(() => ({
      then: (resolve: (v: typeof fail) => void) => resolve(fail),
      select: () => ({ maybeSingle: () => Promise.resolve(fail) }),
    }));
    const res = await renewProduct(product);
    expect(res.ok).toBe(false);
    expect(res.error).toBe("row-level security");
  });
});
