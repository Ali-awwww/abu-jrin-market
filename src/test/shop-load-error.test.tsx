import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DebtsPage } from "@/routes/debts";
import { Route as MyShopRoute } from "@/routes/my-shop";

const useAuthMock = vi.hoisted(() => vi.fn());
const shopRowMock = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

vi.mock("@/lib/auth", () => ({
  useAuth: (...args: unknown[]) => useAuthMock(...args),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      // useMyShop يجلب قائمة ويختار حتمياً (v1.5.27): المحاكاة تحوّل
      // صف الاختبار الواحد إلى قائمة من صف واحد.
      select: () => ({
        eq: () => ({
          maybeSingle: (...args: unknown[]) => shopRowMock(...args),
          then: (resolve: (v: unknown) => void) =>
            shopRowMock().then((r: { data: unknown; error?: unknown }) =>
              resolve({ data: r.data ? [r.data] : r.error ? null : [], error: r.error ?? null }),
            ),
        }),
      }),
      delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
    }),
    storage: { from: () => ({}) },
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      getUser: async () => ({ data: { user: null } }),
    },
  },
}));

vi.mock("@/components/market/MapBox", () => ({
  MapBox: () => <div data-testid="map" />,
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const MyShop = (MyShopRoute as any).options.component as React.ComponentType;

function renderPage(Page: React.ComponentType) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Page />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthMock.mockReturnValue({ user: { id: "u-1" }, loading: false, isAdmin: false });
  shopRowMock.mockResolvedValue({ data: null, error: { message: "network down" } });
});

describe("my-shop query failure (Konan dev5 defect 1)", () => {
  it.each([
    ["my-shop", MyShop],
    ["debts", DebtsPage],
  ])("%s shows a load error with retry instead of the register-shop form", async (_name, Page) => {
    renderPage(Page);
    expect(await screen.findByText(/تعذّر تحميل بيانات دكانك/)).toBeTruthy();
    expect(screen.queryByText("تسجيل دكان جديد")).toBeNull();
    // Retry refetches: a now-successful empty result shows the register form.
    shopRowMock.mockResolvedValue({ data: null, error: null });
    fireEvent.click(screen.getByRole("button", { name: /إعادة المحاولة/ }));
    expect(await screen.findByText("تسجيل دكان جديد")).toBeTruthy();
  });
});
