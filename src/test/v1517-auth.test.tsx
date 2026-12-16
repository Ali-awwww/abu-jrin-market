import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

// فتح دون اتصال لا يُظهر صاحب الدكان مسجّلاً خروجه (كونان 2026-12-16).
type AuthCallback = (event: string, session: { user: { id: string } } | null) => void;
const auth = vi.hoisted(() => ({
  callback: null as AuthCallback | null,
  getUser: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (cb: AuthCallback) => {
        auth.callback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
      getUser: auth.getUser,
    },
    from: () => ({ select: () => ({ eq: async () => ({ data: [] }) }) }),
  },
}));

import { useAuth } from "@/lib/auth";

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe("v1.5.17 — offline open keeps the stored session", () => {
  it("stored session + getUser network error stays signed in", async () => {
    auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { name: "AuthRetryableFetchError", message: "fetch failed" },
    });
    const { result } = renderHook(() => useAuth(), { wrapper });
    act(() => auth.callback?.("INITIAL_SESSION", { user: { id: "owner-1" } }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.user?.id).toBe("owner-1");
  });

  it("sign-out during the getUser request is not resurrected by its late result", async () => {
    let resolveGetUser: (v: unknown) => void = () => {};
    auth.getUser.mockReturnValue(new Promise((r) => (resolveGetUser = r)));
    const { result } = renderHook(() => useAuth(), { wrapper });
    act(() => auth.callback?.("INITIAL_SESSION", { user: { id: "owner-1" } }));
    expect(result.current.user?.id).toBe("owner-1");
    act(() => auth.callback?.("SIGNED_OUT", null));
    expect(result.current.user).toBeNull();
    await act(async () => {
      resolveGetUser({ data: { user: { id: "owner-1" } }, error: null });
    });
    expect(result.current.user).toBeNull();
  });

  it("definitive server rejection (401) does clear the session", async () => {
    auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { name: "AuthApiError", status: 401, message: "invalid JWT" },
    });
    const { result } = renderHook(() => useAuth(), { wrapper });
    act(() => auth.callback?.("INITIAL_SESSION", { user: { id: "owner-1" } }));
    await waitFor(() => expect(result.current.user).toBeNull());
    expect(result.current.loading).toBe(false);
  });
});
