import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route } from "@/routes/map";

const fetchShopsMock = vi.hoisted(() => vi.fn());

// التوجيه خارج الاختبار: نأخذ مكوّن الصفحة من إعداد المسار مباشرة.
vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    createFileRoute: () => (config: unknown) => config,
  };
});

// الخريطة نفسها خارج الاختبار: علامة تثبت هل رُسمت أم لا.
vi.mock("@/components/market/MapBox", () => ({
  MapBox: () => <div data-testid="village-map" />,
}));

vi.mock("@/lib/market", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/market")>();
  return {
    ...actual,
    fetchShops: (...args: unknown[]) => fetchShopsMock(...args),
  };
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const MapPage = (Route as any).component as React.ComponentType;

function renderMapPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MapPage />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("map page load failure (Konan defect 2026-12-16)", () => {
  it("shows loading, then an honest error with retry — not an empty map — when fetchShops fails", async () => {
    fetchShopsMock.mockRejectedValueOnce(new Error("network down"));
    renderMapPage();
    // أثناء التحميل: رسالة تحميل، ولا خريطة فارغة تُعرض كحالة نهائية.
    expect(screen.getByText(/جارِ تحميل الدكاكين/)).toBeInTheDocument();
    expect(screen.queryByTestId("village-map")).not.toBeInTheDocument();
    // عند الفشل: رسالة خطأ صريحة وزر إعادة، ولا خريطة فارغة.
    await screen.findByText(/تعذّر تحميل الدكاكين/);
    expect(screen.queryByTestId("village-map")).not.toBeInTheDocument();
    // زر إعادة المحاولة يعيد الجلب فعلاً (refetch): الجلب الثاني ينجح
    // بدكان واحد فتظهر الخريطة والدكان.
    fetchShopsMock.mockResolvedValueOnce([
      {
        id: "s-1",
        name: "دكان الاختبار",
        address: "وسط القرية",
        is_demo: false,
        lat: 35.9,
        lng: 37.3,
        open_time: "08:00",
        close_time: "22:00",
      },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "حاول مجدداً" }));
    await screen.findByText(/دكان الاختبار/);
    expect(screen.getByTestId("village-map")).toBeInTheDocument();
    expect(screen.queryByText(/تعذّر تحميل الدكاكين/)).not.toBeInTheDocument();
    expect(fetchShopsMock).toHaveBeenCalledTimes(2);
  });
});
