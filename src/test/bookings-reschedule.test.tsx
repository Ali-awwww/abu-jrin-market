import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route as BookingsRoute } from "@/routes/bookings";
import { persistBookings, type LocalBooking } from "@/lib/local";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: null, loading: false, isAdmin: false }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      insert: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
      update: () => ({ eq: async () => ({ error: null }) }),
    }),
    storage: { from: () => ({}) },
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      getUser: async () => ({ data: { user: null } }),
    },
  },
}));

vi.mock("@/lib/market", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/market")>();
  return { ...actual, fetchOffers: async () => [], fetchShops: async () => [] };
});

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
const BookingsPage = (BookingsRoute as any).options.component as React.ComponentType;

function booking(id: string, productName: string, pickupTime: string): LocalBooking {
  return {
    id,
    clientKey: id,
    serverSynced: true,
    productId: `p-${id}`,
    productName,
    shopId: "shop-1",
    shopName: "دكان",
    qty: 1,
    unit: "كغ",
    pickupTime,
    pickupAt: null,
    status: "pending",
    createdAt: 1,
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

describe("reschedule time per booking (Konan dev5 defect 2)", () => {
  it("opening each booking initializes from its own time; a choice does not leak to the next", () => {
    persistBookings([
      booking("a", "بطاطا", "غداً صباحاً"),
      booking("b", "بندورة", "غداً ظهراً"),
      booking("c", "خيار", "وقت قديم غير متاح"),
    ]);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={qc}>
        <BookingsPage />
      </QueryClientProvider>,
    );
    const openButtons = () => screen.getAllByRole("button", { name: "إعادة جدولة" });
    const select = () => container.querySelector("select") as HTMLSelectElement;

    // Booking A opens on its own current time, not the shared default.
    fireEvent.click(openButtons()[0]!);
    expect(select().value).toBe("غداً صباحاً");

    // Change A's choice, close it, then open B: B shows its own time.
    fireEvent.change(select(), { target: { value: "اليوم بعد ساعة" } });
    expect(select().value).toBe("اليوم بعد ساعة");
    fireEvent.click(openButtons()[0]!);
    fireEvent.click(openButtons()[1]!);
    expect(select().value).toBe("غداً ظهراً");

    // A booking whose current time is not among the options gets the default.
    fireEvent.click(openButtons()[1]!);
    fireEvent.click(openButtons()[2]!);
    expect(select().value).toBe("اليوم بعد ساعتين");
  });
});
