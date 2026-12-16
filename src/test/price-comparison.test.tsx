import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PriceComparison } from "@/routes/product.$productId";
import type { Offer } from "@/lib/market";

const fetchOffersMock = vi.hoisted(() => vi.fn());

// روابط TanStack Router تستبدل بوسم a عادي؛ الاختبار هنا عن جدول المقارنة لا عن التوجيه.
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

vi.mock("@/lib/market", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/market")>();
  return {
    ...actual,
    fetchOffers: (...args: unknown[]) => fetchOffersMock(...args),
  };
});

const shopA = {
  id: "s-a",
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

const shopB = { ...shopA, id: "s-b", name: "دكان أم خالد" };

const offer = (id: string, shop: typeof shopA, name: string, price: number): Offer => ({
  id,
  shop_id: shop.id,
  name,
  category: "خضار",
  description: null,
  unit: "كغ",
  price_syp: price,
  price_usd: 0,
  stock: 5,
  photo_url: null,
  visible: true,
  shop,
});

function renderComparison(name: string, currentId: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PriceComparison name={name} unit="كغ" currentId={currentId} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("price comparison inside the product page", () => {
  it("lists other shops selling the exact same product, cheapest first", async () => {
    const current = offer("p-cur", shopA, "بطاطا", 7500);
    const otherCheap = offer("p-cheap", shopB, "بطاطا", 7000);
    const otherDear = offer("p-dear", { ...shopA, id: "s-c", name: "دكان أبو سليم" }, "بطاطا", 9000);
    const similarName = offer("p-sim", shopB, "بطاطا حلوة", 5000);
    fetchOffersMock.mockResolvedValue([current, otherDear, otherCheap, similarName]);
    renderComparison("بطاطا", "p-cur");
    const heading = await screen.findByText("💰 قارن سعر بطاطا في كل الدكاكين");
    const section = heading.closest("section");
    expect(section).not.toBeNull();
    const text = section!.textContent ?? "";
    // الاسم المشابه («بطاطا حلوة») ليس المنتج نفسه فلا يظهر.
    expect(text).not.toContain("بطاطا حلوة");
    // المنتج الحالي نفسه مستثنًى؛ يبقى دكانان آخران، الأرخص أولاً.
    expect(text.indexOf("دكان أم خالد")).toBeLessThan(text.indexOf("دكان أبو سليم"));
    expect(text).toContain("٧٬٠٠٠");
    expect(text).toContain("٩٬٠٠٠");
  });

  it("shows nothing when no other shop sells the same product", async () => {
    fetchOffersMock.mockResolvedValue([offer("p-cur", shopA, "بطاطا", 7500)]);
    renderComparison("بطاطا", "p-cur");
    await waitFor(() => expect(fetchOffersMock).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("جارِ تحميل المقارنة...")).not.toBeInTheDocument());
    expect(screen.queryByText(/قارن سعر/)).not.toBeInTheDocument();
  });

  it("shows nothing when the comparison query fails", async () => {
    fetchOffersMock.mockRejectedValue(new Error("network down"));
    renderComparison("بطاطا", "p-cur");
    await waitFor(() => expect(fetchOffersMock).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText("جارِ تحميل المقارنة...")).not.toBeInTheDocument());
    expect(screen.queryByText(/قارن سعر/)).not.toBeInTheDocument();
  });

  it("filters out-of-stock offers (v1.5.8 follow-up 1): an out-of-stock cheapest never appears", async () => {
    const current = offer("p-cur", shopA, "بطاطا", 7500);
    const outOfStockCheapest = { ...offer("p-oos", shopB, "بطاطا", 1000), stock: 0 };
    const inStock = offer("p-ok", { ...shopA, id: "s-c", name: "دكان أبو سليم" }, "بطاطا", 9000);
    fetchOffersMock.mockResolvedValue([current, outOfStockCheapest, inStock]);
    renderComparison("بطاطا", "p-cur");
    const heading = await screen.findByText("💰 قارن سعر بطاطا في كل الدكاكين");
    const section = heading.closest("section");
    expect(section).not.toBeNull();
    const text = section!.textContent ?? "";
    expect(text).not.toContain("دكان أم خالد");
    expect(text).not.toContain("١٬٠٠٠");
    expect(text).toContain("دكان أبو سليم");
  });
});
