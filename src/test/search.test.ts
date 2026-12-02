import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchOffers } from "@/lib/market";

// سلسلة استعلام Supabase قابلة للانتظار (thenable) تسجّل كل مرشّح يُستدعى عليها.
const chain = vi.hoisted(() => {
  const c: Record<string, unknown> = {};
  c["select"] = vi.fn(() => c);
  c["eq"] = vi.fn(() => c);
  c["or"] = vi.fn(() => c);
  c["ilike"] = vi.fn(() => c);
  c["then"] = (resolve: (v: unknown) => void, reject: (e: unknown) => void) =>
    Promise.resolve({ data: [], error: null }).then(resolve, reject);
  return c as {
    select: ReturnType<typeof vi.fn>;
    eq: ReturnType<typeof vi.fn>;
    or: ReturnType<typeof vi.fn>;
    ilike: ReturnType<typeof vi.fn>;
  };
});
const fromFn = vi.hoisted(() => vi.fn());

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (...args: unknown[]) => fromFn(...args),
    storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) },
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  fromFn.mockReturnValue(chain);
});

describe("fetchOffers search", () => {
  it("searches name, description and shop name in one OR filter", async () => {
    const res = await fetchOffers({ q: "بطاطا" });
    expect(res).toEqual([]);
    expect(fromFn).toHaveBeenCalledWith("products");
    expect(chain.eq).toHaveBeenCalledWith("visible", true);
    expect(chain.or).toHaveBeenCalledTimes(1);
    expect(chain.or).toHaveBeenCalledWith(
      "name.ilike.%بطاطا%,description.ilike.%بطاطا%,shop.name.ilike.%بطاطا%",
    );
    expect(chain.ilike).not.toHaveBeenCalled();
  });

  it("escapes LIKE wildcards in the query so % and _ match literally", async () => {
    await fetchOffers({ q: "100%_خصم" });
    expect(chain.or).toHaveBeenCalledWith(
      "name.ilike.%100\\%\\_خصم%,description.ilike.%100\\%\\_خصم%,shop.name.ilike.%100\\%\\_خصم%",
    );
  });

  it("no search filter without a query, and whitespace-only counts as no query", async () => {
    await fetchOffers({});
    expect(chain.or).not.toHaveBeenCalled();
    expect(chain.ilike).not.toHaveBeenCalled();
    await fetchOffers({ q: "   " });
    expect(chain.or).not.toHaveBeenCalled();
  });

  it("category filter still applies alongside the search", async () => {
    await fetchOffers({ q: "بطاطا", category: "خضار" });
    expect(chain.eq).toHaveBeenCalledWith("category", "خضار");
    expect(chain.or).toHaveBeenCalledTimes(1);
  });
});
