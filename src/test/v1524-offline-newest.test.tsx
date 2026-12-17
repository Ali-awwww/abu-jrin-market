import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Home } from "@/routes/index";
import type { Offer } from "@/lib/market";

const fetchOffersMock = vi.hoisted(() => vi.fn());
const fetchShopsMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: null, loading: false, isAdmin: false }),
}));

vi.mock("@/components/market/useLocation", () => ({
  useBuyerLocation: () => ({
    pos: [36.0475, 37.4508] as [number, number],
    located: false,
    locating: false,
    locationError: null,
    requestLocation: vi.fn(),
  }),
}));

vi.mock("@/components/market/MapBox", () => ({
  MapBox: () => <div data-testid="map" />,
}));

vi.mock("@/components/market/SearchBar", () => ({
  SearchBar: () => <div data-testid="search" />,
}));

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
  localStorage.clear();
  fetchShopsMock.mockResolvedValue([]);
});

// عيب كونان 2026-12-17: «وصل حديثاً» كان مشروطاً بـ !offers.isError فيختفي
// دون اتصال رغم أن «الأرخص اليوم» يعرض من النسخة المحفوظة نفسها تحت شارة
// القِدَم. القسمان من مصدر واحد (shownOffers) فيجب أن يظهرا معاً أو يختفيا معاً.
describe("v1.5.24 — «وصل حديثاً» دون اتصال من النسخة المحفوظة", () => {
  it("fetch fails + full cache: both cheapest and newest show from cache under the stale badge", async () => {
    localStorage.setItem(
      "abu-jrin-cache-offers",
      JSON.stringify({ at: Date.now() - 3 * 60 * 60 * 1000, offers: [offer] }),
    );
    fetchOffersMock.mockRejectedValue(new Error("network down"));
    renderHome();
    // شارة القِدَم تظهر (النسخة المحفوظة لا تُعرض كأنها حديثة)
    await screen.findByText(/نسخة محفوظة — قد تكون قديمة/);
    expect(screen.getByText("💰 الأرخص اليوم")).toBeInTheDocument();
    const heading = screen.getByText("🆕 وصل حديثاً");
    const section = heading.closest("section");
    expect(section).not.toBeNull();
    expect(section!.textContent ?? "").toContain("بطاطا");
    // لا رسالة خطأ تحميل ما دامت النسخة المحفوظة معروضة
    expect(screen.queryByText("تعذّر تحميل المنتجات — تحقق من الاتصال وحاول مجدداً")).not.toBeInTheDocument();
  });

  it("fetch fails + no cache: newest stays hidden and the honest error shows", async () => {
    fetchOffersMock.mockRejectedValue(new Error("network down"));
    renderHome();
    await screen.findByText("تعذّر تحميل المنتجات — تحقق من الاتصال وحاول مجدداً");
    expect(screen.queryByText("🆕 وصل حديثاً")).not.toBeInTheDocument();
  });
});
