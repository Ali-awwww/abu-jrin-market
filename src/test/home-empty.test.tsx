import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Home } from "@/routes/index";
import type { Offer } from "@/lib/market";

const fetchOffersMock = vi.hoisted(() => vi.fn());
const fetchShopsMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: null, loading: false, isAdmin: false }),
}));

vi.mock("@/components/market/useLocation", () => ({
  useBuyerLocation: () => [36.0475, 37.4508] as [number, number],
}));

vi.mock("@/components/market/MapBox", () => ({
  MapBox: () => <div data-testid="map" />,
}));

vi.mock("@/components/market/SearchBar", () => ({
  SearchBar: () => <div data-testid="search" />,
}));

// روابط TanStack Router تستبدل بوسم a عادي؛ الاختبار هنا عن النصوص الفارغة لا عن التوجيه.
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
    fetchShops: (...args: unknown[]) => fetchShopsMock(...args),
  };
});

const shop = {
  id: "s-1",
  owner_id: null,
  name: "دكان أبو أحمد",
  owner_name: "أبو أحمد",
  phone: "0944000001",
  address: "الشارع الرئيسي",
  lat: 36.0475,
  lng: 37.4508,
  open_time: "08:00",
  close_time: "20:00",
  status: "approved" as const,
};

const offer: Offer = {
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
  shop,
};

function renderHome() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Home />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchOffersMock.mockResolvedValue([]);
  fetchShopsMock.mockResolvedValue([]);
});

describe("home empty states", () => {
  it("shows an Arabic empty message instead of blank sections when there are no shops or products", async () => {
    renderHome();
    await screen.findByText("لا توجد منتجات بعد");
    expect(screen.getByText("لا توجد دكاكين بعد")).toBeInTheDocument();
    expect(screen.getByText("💰 الأرخص اليوم")).toBeInTheDocument();
    expect(screen.getByText("🏪 الدكاكين القريبة منك")).toBeInTheDocument();
  });

  it("shows no empty message once products and shops exist", async () => {
    fetchOffersMock.mockResolvedValue([offer]);
    fetchShopsMock.mockResolvedValue([shop]);
    renderHome();
    await waitFor(() => expect(screen.queryByText("جارِ التحميل...")).not.toBeInTheDocument());
    expect(screen.queryByText("لا توجد منتجات بعد")).not.toBeInTheDocument();
    expect(screen.queryByText("لا توجد دكاكين بعد")).not.toBeInTheDocument();
    expect(screen.getByText("بطاطا")).toBeInTheDocument();
  });
});
