import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ShopPage } from "@/routes/shop.$shopId";

const fetchShopMock = vi.hoisted(() => vi.fn());
const fetchShopProductsMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: null, loading: false, isAdmin: false }),
}));

// الخريطة نفسها خارج الاختبار.
vi.mock("@/components/market/MapBox", () => ({
  MapBox: () => <div data-testid="shop-map" />,
}));

// التوجيه خارج الاختبار: معرّف دكان ثابت وروابط عادية.
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    createFileRoute: () => () => ({ useParams: () => ({ shopId: "s-1" }) }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Link: ({ to: _to, params: _params, search: _search, children, ...rest }: any) => (
      <a {...rest}>{children}</a>
    ),
  };
});

vi.mock("@/lib/market", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/market")>();
  return {
    ...actual,
    fetchShop: (...args: unknown[]) => fetchShopMock(...args),
    fetchShopProducts: (...args: unknown[]) => fetchShopProductsMock(...args),
  };
});

const shop = {
  id: "s-1",
  owner_id: null,
  name: "دكان الاختبار",
  owner_name: "صاحب الدكان",
  phone: "0944000001",
  address: "وسط القرية",
  lat: 36.0475,
  lng: 37.4508,
  open_time: "08:00",
  close_time: "20:00",
  status: "approved" as const,
  is_demo: false,
  announcement: null,
  temp_closed: false,
  closed_until: null,
};

function renderShopPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ShopPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchShopMock.mockResolvedValue(shop);
  fetchShopProductsMock.mockResolvedValue([]);
});

describe("shop page load failure (Konan defect 2026-12-16)", () => {
  it("shows an honest load error with retry, not «الدكان غير موجود», when the shop fetch fails", async () => {
    fetchShopMock.mockReset();
    fetchShopMock.mockRejectedValueOnce(new Error("network down"));
    renderShopPage();
    await screen.findByText(/تعذّر تحميل الدكان/);
    expect(screen.queryByText("الدكان غير موجود")).not.toBeInTheDocument();
    // زر إعادة المحاولة يعيد الجلب فعلاً: الجلب الثاني ينجح ويرجع null
    // (غير موجود حقاً) فتظهر رسالة عدم الوجود عندها فقط.
    fetchShopMock.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole("button", { name: "حاول مجدداً" }));
    await screen.findByText("الدكان غير موجود");
    expect(fetchShopMock).toHaveBeenCalledTimes(2);
    expect(fetchShopMock).toHaveBeenCalledWith("s-1");
  });

  it("shows «الدكان غير موجود» without a retry button only when the shop truly does not exist", async () => {
    fetchShopMock.mockReset();
    fetchShopMock.mockResolvedValue(null);
    renderShopPage();
    await screen.findByText("الدكان غير موجود");
    expect(screen.queryByText(/تعذّر تحميل الدكان/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "حاول مجدداً" })).not.toBeInTheDocument();
  });

  it("shows a products load error with retry, not an empty list, when only the products fetch fails", async () => {
    fetchShopProductsMock.mockReset();
    fetchShopProductsMock.mockRejectedValueOnce(new Error("network down"));
    renderShopPage();
    // الدكان نفسه يظهر، وفشل منتجاته رسالة صريحة لا قائمة فارغة صامتة.
    await screen.findByText(/دكان الاختبار/);
    await screen.findByText(/تعذّر تحميل منتجات الدكان/);
    expect(screen.queryByText("لا توجد منتجات بعد")).not.toBeInTheDocument();
    // إعادة المحاولة تعيد جلب المنتجات: نجاح بقائمة فارغة فعلاً عندها
    // فقط تظهر «لا توجد منتجات بعد».
    fetchShopProductsMock.mockResolvedValueOnce([]);
    fireEvent.click(screen.getByRole("button", { name: "حاول مجدداً" }));
    await screen.findByText("لا توجد منتجات بعد");
    expect(screen.queryByText(/تعذّر تحميل منتجات الدكان/)).not.toBeInTheDocument();
    expect(fetchShopProductsMock).toHaveBeenCalledTimes(2);
    expect(fetchShopProductsMock).toHaveBeenCalledWith("s-1");
  });
});
