import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route as SearchRoute } from "@/routes/search";

const fetchOffersMock = vi.hoisted(() => vi.fn());

vi.mock("@/components/market/SearchBar", () => ({
  SearchBar: () => <div data-testid="search" />,
}));

vi.mock("@/components/market/OfferCard", () => ({
  OfferCard: () => <div data-testid="offer" />,
}));

vi.mock("@/components/market/NearestButton", () => ({
  NearestButton: () => null,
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

vi.mock("@tanstack/react-router", () => ({
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createFileRoute: () => (options: any) => ({
    options,
    useSearch: () => ({ q: "بطاطا", cat: undefined }),
  }),
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  Link: ({ to: _to, params: _params, search: _search, children, ...rest }: any) => (
    // eslint-disable-next-line jsx-a11y/anchor-has-content
    <a {...rest}>{children}</a>
  ),
}));

vi.mock("@/lib/market", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/market")>();
  return {
    ...actual,
    fetchOffers: (...args: unknown[]) => fetchOffersMock(...args),
  };
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const SearchPage = (SearchRoute as any).options.component as React.ComponentType;

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <SearchPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("search query failure (Konan defect: error shown as not-found)", () => {
  it("fetchOffers failure shows an explicit search error with retry, never «لا يوجد» or «0 نتيجة»", async () => {
    fetchOffersMock.mockRejectedValue(new Error("network down"));
    renderPage();

    expect(await screen.findByText(/تعذّر البحث — تحقق من الاتصال/)).toBeTruthy();
    expect(screen.queryByText(/لا يوجد هذا المنتج/)).toBeNull();
    expect(screen.queryByText(/0 نتيجة/)).toBeNull();

    // Retry succeeds with a genuinely empty result: only now may «لا يوجد» appear.
    fetchOffersMock.mockResolvedValue([]);
    fireEvent.click(screen.getByRole("button", { name: /إعادة المحاولة/ }));
    expect(await screen.findByText(/لا يوجد هذا المنتج في دكاكين القرية حالياً/)).toBeTruthy();
    expect(screen.getByText(/0 نتيجة/)).toBeTruthy();
  });

  it("successful empty search still shows «لا يوجد»", async () => {
    fetchOffersMock.mockResolvedValue([]);
    renderPage();

    expect(await screen.findByText(/لا يوجد هذا المنتج في دكاكين القرية حالياً/)).toBeTruthy();
    expect(screen.queryByText(/تعذّر البحث/)).toBeNull();
  });
});
