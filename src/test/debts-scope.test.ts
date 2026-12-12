import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

import { addCustomer, emptyDebtsDoc } from "@/lib/debts";
import {
  clearDebts,
  clearLegacyDebtsOnLogout,
  debtsStorageKey,
  loadDebts,
  persistDebts,
  saveDebts,
} from "@/lib/local";

const A = { userId: "user-a", shopId: "shop-1" };
const B = { userId: "user-b", shopId: "shop-2" };

function docWith(name: string) {
  return addCustomer(emptyDebtsDoc(), name, "963955000001").doc;
}

describe("debt ledger scoping per user/shop", () => {
  beforeEach(() => localStorage.clear());

  it("keys are bound to user and shop", () => {
    expect(debtsStorageKey(A)).toBe("debts:user-a:shop-1");
    expect(debtsStorageKey()).toBe("debts");
  });

  it("another account on the same device cannot see the first ledger", () => {
    saveDebts(docWith("زبون أ"), A);
    expect(loadDebts(A).customers).toHaveLength(1);
    expect(loadDebts(B).customers).toHaveLength(0);
    expect(localStorage.getItem("abu-jrin-debts")).toBeNull();
  });

  it("same user, different shop is a different ledger", () => {
    saveDebts(docWith("زبون"), A);
    expect(loadDebts({ userId: "user-a", shopId: "shop-9" }).customers).toHaveLength(0);
  });

  it("legacy unscoped ledger migrates once to the first scoped owner and is removed", () => {
    saveDebts(docWith("قديم"));
    expect(localStorage.getItem("abu-jrin-debts")).not.toBeNull();
    expect(loadDebts(A).customers).toHaveLength(1);
    expect(localStorage.getItem("abu-jrin-debts")).toBeNull();
    // A later account does not inherit it.
    expect(loadDebts(B).customers).toHaveLength(0);
    expect(loadDebts(A).customers).toHaveLength(1);
  });

  it("persist and clear act on the scoped key only", () => {
    persistDebts(docWith("أ"), A);
    persistDebts(docWith("ب"), B);
    clearDebts(A);
    expect(loadDebts(A).customers).toHaveLength(0);
    expect(loadDebts(B).customers).toHaveLength(1);
  });

  it("logout removes only the legacy key, scoped ledgers stay isolated", () => {
    saveDebts(docWith("مربوط"), A);
    saveDebts(docWith("قديم"));
    clearLegacyDebtsOnLogout();
    expect(localStorage.getItem("abu-jrin-debts")).toBeNull();
    expect(loadDebts(B).customers).toHaveLength(0);
    expect(loadDebts(A).customers).toHaveLength(1);
  });
});
