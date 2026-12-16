import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ProductPage } from "@/routes/product.$productId";

const fetchProductMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: null, loading: false, isAdmin: false }),
}));

vi.mock("@/components/market/useLocation", () => ({
  useBuyerLocation: () => ({
    pos: null,
    located: false,
    locating: false,
    locationError: null,
    requestLocation: vi.fn(),
  }),
}));

// التوجيه خارج الاختبار: معرّف منتج ثابت وروابط عادية.
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    createFileRoute: () => () => ({ useParams: () => ({ productId: "p-1" }) }),
    useNavigate: () => vi.fn(),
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
    fetchProduct: (...args: unknown[]) => fetchProductMock(...args),
  };
});

function renderProductPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ProductPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("product page load failure (Konan defect 2026-12-16)", () => {
  it("shows an honest load error with retry, not «المنتج غير موجود», when the fetch fails", async () => {
    fetchProductMock.mockRejectedValueOnce(new Error("network down"));
    renderProductPage();
    // رسالة خطأ صريحة لا تدّعي حذف المنتج ولا تلوم اتصال المستخدم وحده.
    await screen.findByText(/تعذّر تحميل المنتج/);
    expect(screen.queryByText("المنتج غير موجود")).not.toBeInTheDocument();
    // زر إعادة المحاولة يعيد الجلب فعلاً (q.refetch): الجلب الثاني ينجح
    // ويرجع null (غير موجود حقاً) فتظهر رسالة عدم الوجود عندها فقط.
    fetchProductMock.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByRole("button", { name: "حاول مجدداً" }));
    await screen.findByText("المنتج غير موجود");
    expect(fetchProductMock).toHaveBeenCalledTimes(2);
    expect(fetchProductMock).toHaveBeenCalledWith("p-1");
  });

  it("shows «المنتج غير موجود» without a retry button only when the product truly does not exist", async () => {
    fetchProductMock.mockResolvedValue(null);
    renderProductPage();
    await screen.findByText("المنتج غير موجود");
    expect(screen.queryByText(/تعذّر تحميل المنتج/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "حاول مجدداً" })).not.toBeInTheDocument();
  });
});
