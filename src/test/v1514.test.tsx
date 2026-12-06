import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  addCustomer,
  addInvoice,
  addPayment,
  customerOutstanding,
  customerOverdueBand,
  daysAgoLabel,
  daysOverdue,
  deleteCustomer,
  deleteInvoice,
  emptyDebtsDoc,
  exportDebtsJson,
  filterCustomers,
  invoiceRemaining,
  localDateString,
  overdueBand,
  overdueBandLabel,
  parseDebtsBackup,
  shopTotals,
  sortCustomers,
  toNewLira,
  validateDebtsDoc,
  type DebtCustomer,
  type DebtInvoice,
  type DebtsDoc,
} from "@/lib/debts";
import { loadDebts, persistDebts, saveDebts } from "@/lib/local";
import { debtReminderLink, formatSyp } from "@/lib/market";
import { CURRENT_VERSION } from "@/lib/updateCheck";
import { DebtsPage, exportDebtsBackup } from "@/routes/debts";

// ظهر 6 كانون الأول 2026 بالتوقيت المحلي للجهاز — «اليوم» الثابت لكل اختبارات التواريخ.
const NOW = new Date(2026, 11, 6, 12, 0, 0).getTime();
const TODAY = "2026-12-06";
const INVALID_BACKUP_MSG = "ملف النسخة الاحتياطية غير صالح — لم يتغير أي شيء";

const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const useAuthMock = vi.hoisted(() => vi.fn());
const shopRowMock = vi.hoisted(() => vi.fn());

vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
}));

vi.mock("@/lib/auth", () => ({
  useAuth: (...args: unknown[]) => useAuthMock(...args),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: (...args: unknown[]) => shopRowMock(...args) }) }),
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

// روابط TanStack Router تستبدل بوسم a عادي؛ الاختبار هنا عن الدفتر لا عن التوجيه.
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

const approvedShop = {
  id: "shop-1",
  owner_id: "u-1",
  name: "دكان أبو أحمد",
  owner_name: "أبو أحمد",
  phone: "0944000001",
  address: "الشارع الرئيسي",
  lat: null,
  lng: null,
  open_time: "08:00",
  close_time: "20:00",
  status: "approved" as const,
};

function renderDebtsPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <DebtsPage />
    </QueryClientProvider>,
  );
}

async function renderApproved() {
  useAuthMock.mockReturnValue({ user: { id: "u-1" }, loading: false, isAdmin: false });
  shopRowMock.mockResolvedValue({ data: { ...approvedShop } });
  const utils = renderDebtsPage();
  await screen.findByText(/دفتر الديون/);
  return utils;
}

function seedDoc(): { doc: DebtsDoc; customer: DebtCustomer; a: DebtInvoice; b: DebtInvoice; c: DebtInvoice } {
  let doc = emptyDebtsDoc();
  const added = addCustomer(doc, "أحمد", "0944000001", NOW);
  doc = added.doc;
  const customer = added.customer;
  let inv = addInvoice(doc, customer.id, 10000, "2026-11-01", {}, NOW);
  doc = inv.doc;
  const a = inv.invoice;
  inv = addInvoice(doc, customer.id, 5000, "2026-11-20", {}, NOW);
  doc = inv.doc;
  const b = inv.invoice;
  inv = addInvoice(doc, customer.id, 7000, "2026-12-01", {}, NOW);
  doc = inv.doc;
  const c = inv.invoice;
  return { doc, customer, a, b, c };
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  useAuthMock.mockReturnValue({ user: null, loading: false, isAdmin: false });
  shopRowMock.mockResolvedValue({ data: null });
});

describe("v1.5.14 — converter (old lira to new)", () => {
  it("converts the worked example: 1,850,000 old becomes 18,500 new", () => {
    expect(toNewLira(1850000)).toBe(18500);
  });

  it("converts exact multiples and rounds halves up", () => {
    expect(toNewLira(100)).toBe(1);
    expect(toNewLira(150)).toBe(2); // 1.5 rounds up
    expect(toNewLira(50)).toBe(1); // 0.5 rounds up
    expect(toNewLira(149)).toBe(1);
  });

  it("rejects zero, negative and non-numeric old amounts", () => {
    expect(() => toNewLira(0)).toThrow(RangeError);
    expect(() => toNewLira(-5)).toThrow(RangeError);
    expect(() => toNewLira(NaN)).toThrow(RangeError);
  });
});

describe("v1.5.14 — FIFO allocation (the §2.ج worked example)", () => {
  it("a 12,000 payment closes the first invoice and takes 2,000 from the second", () => {
    const { doc, a, b, c, customer } = seedDoc();
    const { doc: next, payment } = addPayment(doc, customer.id, 12000, TODAY, NOW);
    expect(payment.allocations).toEqual([
      { invoiceId: a.id, amount: 10000 },
      { invoiceId: b.id, amount: 2000 },
    ]);
    expect(payment.allocations.reduce((s, x) => s + x.amount, 0)).toBe(12000);
    expect(customerOutstanding(next, customer.id)).toBe(10000);
    expect(invoiceRemaining(next, a.id)).toBe(0);
    expect(invoiceRemaining(next, b.id)).toBe(3000);
    expect(invoiceRemaining(next, c.id)).toBe(7000);
  });

  it("a second 10,000 payment closes everything and the customer owes nothing", () => {
    const { doc, b, c, customer } = seedDoc();
    const first = addPayment(doc, customer.id, 12000, TODAY, NOW);
    const second = addPayment(first.doc, customer.id, 10000, TODAY, NOW);
    expect(second.payment.allocations).toEqual([
      { invoiceId: b.id, amount: 3000 },
      { invoiceId: c.id, amount: 7000 },
    ]);
    expect(customerOutstanding(second.doc, customer.id)).toBe(0);
  });

  it("an overpayment is rejected and the document does not change", () => {
    const { doc, customer } = seedDoc();
    const before = JSON.parse(JSON.stringify(doc)) as DebtsDoc;
    expect(() => addPayment(doc, customer.id, 22001, TODAY, NOW)).toThrow("المبلغ أكبر من المتبقي على الزبون");
    expect(doc).toEqual(before);
    expect(() => addPayment(doc, customer.id, 0, TODAY, NOW)).toThrow(RangeError);
    expect(() => addPayment(doc, customer.id, -100, TODAY, NOW)).toThrow(RangeError);
    expect(doc).toEqual(before);
  });

  it("a payment for an unknown customer is rejected", () => {
    const { doc } = seedDoc();
    expect(() => addPayment(doc, "no-such-customer", 1000, TODAY, NOW)).toThrow(RangeError);
  });
});

describe("v1.5.14 — totals", () => {
  it("a customer outstanding equals invoices minus payments and equals the sum of invoice remainders", () => {
    const { doc, a, b, c, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 12000, TODAY, NOW);
    const d = paid.doc;
    const bySums =
      d.invoices.filter((i) => i.customerId === customer.id).reduce((s, i) => s + i.amount, 0) -
      d.payments.filter((p) => p.customerId === customer.id).reduce((s, p) => s + p.amount, 0);
    const byRemainders = [a, b, c].reduce((s, i) => s + invoiceRemaining(d, i.id), 0);
    expect(customerOutstanding(d, customer.id)).toBe(bySums);
    expect(customerOutstanding(d, customer.id)).toBe(byRemainders);
    expect(customerOutstanding(d, customer.id)).toBe(10000);
  });

  it("shop totals sum every customer: total, debtor count, overdue-30+ count", () => {
    let doc = emptyDebtsDoc();
    const c1 = addCustomer(doc, "أحمد", "0944000001", NOW);
    doc = c1.doc;
    const c2 = addCustomer(doc, "محمد", "0955000002", NOW);
    doc = c2.doc;
    const c3 = addCustomer(doc, "سارة", "0966000003", NOW);
    doc = c3.doc;
    doc = addInvoice(doc, c1.customer.id, 10000, "2026-10-01", {}, NOW).doc; // 66 days -> 60+ band
    doc = addInvoice(doc, c2.customer.id, 5000, "2026-12-01", {}, NOW).doc; // 5 days -> current
    // c3 has no invoices at all.
    const t = shopTotals(doc, NOW);
    expect(t.totalOutstanding).toBe(15000);
    expect(t.debtorCount).toBe(2);
    expect(t.overdue30Count).toBe(1);
  });
});

describe("v1.5.14 — overdue bands", () => {
  it("counts whole days from the invoice date to the local today", () => {
    expect(daysOverdue("2026-12-06", NOW)).toBe(0);
    expect(daysOverdue("2026-11-07", NOW)).toBe(29);
    expect(daysOverdue("2026-11-06", NOW)).toBe(30);
    expect(daysOverdue("2026-10-08", NOW)).toBe(59);
    expect(daysOverdue("2026-10-07", NOW)).toBe(60);
    expect(daysOverdue("2026-09-08", NOW)).toBe(89);
    expect(daysOverdue("2026-09-07", NOW)).toBe(90);
  });

  it("maps days to bands 0 / 30 / 60 / 90 with the right labels", () => {
    expect(overdueBand(0)).toBe(0);
    expect(overdueBand(29)).toBe(0);
    expect(overdueBand(30)).toBe(30);
    expect(overdueBand(59)).toBe(30);
    expect(overdueBand(60)).toBe(60);
    expect(overdueBand(89)).toBe(60);
    expect(overdueBand(90)).toBe(90);
    expect(overdueBand(200)).toBe(90);
    expect(overdueBandLabel(0)).toBeNull();
    expect(overdueBandLabel(30)).toBe("متأخر 30+ يوماً");
    expect(overdueBandLabel(60)).toBe("متأخر 60+ يوماً");
    expect(overdueBandLabel(90)).toBe("متأخر 90+ يوماً");
  });

  it("a customer band comes from the oldest unpaid invoice, never a paid one", () => {
    let doc = emptyDebtsDoc();
    const added = addCustomer(doc, "أحمد", "0944000001", NOW);
    doc = added.doc;
    const cid = added.customer.id;
    doc = addInvoice(doc, cid, 10000, "2026-09-01", {}, NOW).doc; // 96 days
    doc = addInvoice(doc, cid, 5000, "2026-12-01", {}, NOW).doc; // 5 days
    expect(customerOverdueBand(doc, cid, NOW)).toBe(90);
    // Pay the old invoice in full: the band falls back to the recent one.
    doc = addPayment(doc, cid, 10000, TODAY, NOW).doc;
    expect(customerOverdueBand(doc, cid, NOW)).toBe(0);
  });

  it("sorts customers: worst band first, then oldest debt, then name", () => {
    let doc = emptyDebtsDoc();
    const mk = (name: string, phone: string) => {
      const r = addCustomer(doc, name, phone, NOW);
      doc = r.doc;
      return r.customer.id;
    };
    const late = mk("زياد", "0944000001");
    const recent = mk("أحمد", "0955000002");
    const clean = mk("محمد", "0966000003");
    const late2 = mk("باسل", "0977000004");
    doc = addInvoice(doc, late, 1000, "2026-09-01", {}, NOW).doc; // 90+
    doc = addInvoice(doc, recent, 1000, "2026-12-05", {}, NOW).doc; // current
    doc = addInvoice(doc, late2, 1000, "2026-10-01", {}, NOW).doc; // 60+
    const names = sortCustomers(doc, NOW).map((c) => c.name);
    expect(names).toEqual(["زياد", "باسل", "أحمد", "محمد"]);
  });

  it("days-ago labels read naturally in Arabic", () => {
    expect(daysAgoLabel(0)).toBe("اليوم");
    expect(daysAgoLabel(1)).toBe("منذ يوم");
    expect(daysAgoLabel(2)).toBe("منذ يومين");
    expect(daysAgoLabel(5)).toBe("منذ 5 أيام");
    expect(daysAgoLabel(15)).toBe("منذ 15 يوماً");
  });
});

describe("v1.5.14 — dates", () => {
  it("rejects a future invoice date, an impossible date, and accepts today", () => {
    const { doc, customer } = seedDoc();
    expect(() => addInvoice(doc, customer.id, 1000, "2026-12-07", {}, NOW)).toThrow(RangeError);
    expect(() => addInvoice(doc, customer.id, 1000, "2026-02-30", {}, NOW)).toThrow(RangeError);
    expect(() => addInvoice(doc, customer.id, 1000, "2027-04-31", {}, NOW)).toThrow(RangeError);
    expect(addInvoice(doc, customer.id, 1000, TODAY, {}, NOW).invoice.date).toBe(TODAY);
  });

  it("rejects a future payment date", () => {
    const { doc, customer } = seedDoc();
    expect(() => addPayment(doc, customer.id, 1000, "2026-12-07", NOW)).toThrow(RangeError);
  });
});

describe("v1.5.14 — customers and phones", () => {
  it("stores a local mobile in international form 963…", () => {
    const { customer } = addCustomer(emptyDebtsDoc(), "أحمد", "0944000001", NOW);
    expect(customer.phone).toBe("963944000001");
  });

  it("accepts an already-international number as-is", () => {
    const { customer } = addCustomer(emptyDebtsDoc(), "أحمد", "+963944000001", NOW);
    expect(customer.phone).toBe("963944000001");
  });

  it("rejects letters, an empty phone, a too-short phone and a bad name", () => {
    expect(() => addCustomer(emptyDebtsDoc(), "أحمد", "abc", NOW)).toThrow(RangeError);
    expect(() => addCustomer(emptyDebtsDoc(), "أحمد", "", NOW)).toThrow(RangeError);
    expect(() => addCustomer(emptyDebtsDoc(), "أحمد", "0944", NOW)).toThrow(RangeError);
    expect(() => addCustomer(emptyDebtsDoc(), "", "0944000001", NOW)).toThrow(RangeError);
    expect(() => addCustomer(emptyDebtsDoc(), "   ", "0944000001", NOW)).toThrow(RangeError);
    expect(() => addCustomer(emptyDebtsDoc(), "أ".repeat(61), "0944000001", NOW)).toThrow(RangeError);
    expect(addCustomer(emptyDebtsDoc(), "أ".repeat(60), "0944000001", NOW).customer.name.length).toBe(60);
  });

  it("trims the name before storing", () => {
    const { customer } = addCustomer(emptyDebtsDoc(), "  أحمد  ", "0944000001", NOW);
    expect(customer.name).toBe("أحمد");
  });
});

describe("v1.5.14 — invoice and payment rules", () => {
  it("rejects a non-positive or fractional invoice amount", () => {
    const { doc, customer } = seedDoc();
    expect(() => addInvoice(doc, customer.id, 0, TODAY, {}, NOW)).toThrow(RangeError);
    expect(() => addInvoice(doc, customer.id, -5, TODAY, {}, NOW)).toThrow(RangeError);
    expect(() => addInvoice(doc, customer.id, 10.5, TODAY, {}, NOW)).toThrow(RangeError);
  });

  it("stores the old-lira amount for display and keeps the new amount as the value", () => {
    const { doc, customer } = seedDoc();
    const r = addInvoice(doc, customer.id, 18500, TODAY, { enteredOld: 1850000 }, NOW);
    expect(r.invoice.amount).toBe(18500);
    expect(r.invoice.enteredOld).toBe(1850000);
  });

  it("rejects a note longer than 140 characters", () => {
    const { doc, customer } = seedDoc();
    expect(() => addInvoice(doc, customer.id, 1000, TODAY, { note: "x".repeat(141) }, NOW)).toThrow(RangeError);
    expect(addInvoice(doc, customer.id, 1000, TODAY, { note: "x".repeat(140) }, NOW).invoice.note?.length).toBe(140);
  });

  it("deletes a customer only when they have no invoices at all", () => {
    const { doc, customer } = seedDoc();
    expect(() => deleteCustomer(doc, customer.id)).toThrow(RangeError);
    let clean = emptyDebtsDoc();
    clean = addCustomer(clean, "سارة", "0966000003", NOW).doc;
    const cid = clean.customers[0]!.id;
    expect(deleteCustomer(clean, cid).customers).toEqual([]);
  });

  it("deletes an invoice only when nothing was allocated on it", () => {
    const { doc, a, b, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 12000, TODAY, NOW).doc;
    expect(() => deleteInvoice(paid, a.id)).toThrow(RangeError); // fully allocated
    expect(() => deleteInvoice(paid, b.id)).toThrow(RangeError); // partly allocated
    const next = deleteInvoice(paid, paid.invoices.find((i) => i.id !== a.id && i.id !== b.id)!.id);
    expect(next.invoices.length).toBe(2);
  });
});

describe("v1.5.14 — WhatsApp reminder link", () => {
  it("builds a wa.me link with the customer name, the formatted amount and the shop name", () => {
    const link = debtReminderLink("0944000001", "أحمد", 18500, "دكان أبو أحمد");
    expect(link.startsWith("https://wa.me/963944000001?text=")).toBe(true);
    const text = decodeURIComponent(link.split("text=")[1]!);
    expect(text).toContain("أحمد");
    expect(text).toContain(formatSyp(18500));
    expect(text).toContain("دكان أبو أحمد");
  });
});

describe("v1.5.14 — backup export and restore", () => {
  it("exports a doc and restores it byte-for-byte logically, with a dated filename", () => {
    const { doc } = seedDoc();
    const { filename, json } = exportDebtsJson(doc, new Date(2026, 11, 6, 12, 0, 0));
    expect(filename).toBe("abu-jrin-debts-2026-12-06.json");
    expect(parseDebtsBackup(json)).toEqual(doc);
  });

  it("rejects a broken JSON backup", () => {
    expect(() => parseDebtsBackup("{not json")).toThrow(INVALID_BACKUP_MSG);
  });

  it("rejects a wrong format or a newer version", () => {
    const { doc } = seedDoc();
    expect(() => parseDebtsBackup(JSON.stringify({ ...doc, format: "other" }))).toThrow(INVALID_BACKUP_MSG);
    expect(() => parseDebtsBackup(JSON.stringify({ ...doc, version: 2 }))).toThrow(INVALID_BACKUP_MSG);
  });

  it("rejects a non-array customers/invoices/payments list", () => {
    const { doc } = seedDoc();
    expect(() => parseDebtsBackup(JSON.stringify({ ...doc, customers: {} }))).toThrow(INVALID_BACKUP_MSG);
    expect(() => parseDebtsBackup(JSON.stringify({ ...doc, payments: "none" }))).toThrow(INVALID_BACKUP_MSG);
  });

  it("rejects an invoice pointing at an unknown customer", () => {
    const { doc } = seedDoc();
    const bad = { ...doc, invoices: [...doc.invoices, { id: "x-1", customerId: "ghost", amount: 100, date: TODAY, createdAt: NOW }] };
    expect(() => parseDebtsBackup(JSON.stringify(bad))).toThrow(INVALID_BACKUP_MSG);
  });

  it("rejects an allocation to an unknown invoice or to another customer's invoice", () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 12000, TODAY, NOW).doc;
    const ghost = JSON.parse(JSON.stringify(paid)) as DebtsDoc;
    ghost.payments[0]!.allocations[0]!.invoiceId = "ghost-invoice";
    expect(() => validateDebtsDoc(ghost)).toThrow(INVALID_BACKUP_MSG);
    let two = emptyDebtsDoc();
    const r1 = addCustomer(two, "أحمد", "0944000001", NOW);
    two = r1.doc;
    const r2 = addCustomer(two, "محمد", "0955000002", NOW);
    two = r2.doc;
    two = addInvoice(two, r1.customer.id, 5000, TODAY, {}, NOW).doc;
    two = addInvoice(two, r2.customer.id, 5000, TODAY, {}, NOW).doc;
    two = addPayment(two, r1.customer.id, 1000, TODAY, NOW).doc;
    const cross = JSON.parse(JSON.stringify(two)) as DebtsDoc;
    const otherInvoice = two.invoices.find((i) => i.customerId === r2.customer.id)!;
    cross.payments[0]!.allocations[0]!.invoiceId = otherInvoice.id;
    expect(() => validateDebtsDoc(cross)).toThrow(INVALID_BACKUP_MSG);
  });

  it("rejects a payment whose allocations do not sum to its amount", () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 12000, TODAY, NOW).doc;
    const bad = JSON.parse(JSON.stringify(paid)) as DebtsDoc;
    bad.payments[0]!.allocations[0]!.amount = 9999;
    expect(() => validateDebtsDoc(bad)).toThrow(INVALID_BACKUP_MSG);
  });

  it("rejects duplicate ids inside any list", () => {
    const { doc } = seedDoc();
    const dupCustomer = JSON.parse(JSON.stringify(doc)) as DebtsDoc;
    dupCustomer.customers.push({ ...dupCustomer.customers[0]! });
    expect(() => validateDebtsDoc(dupCustomer)).toThrow(INVALID_BACKUP_MSG);
    const dupInvoice = JSON.parse(JSON.stringify(doc)) as DebtsDoc;
    dupInvoice.invoices.push({ ...dupInvoice.invoices[0]! });
    expect(() => validateDebtsDoc(dupInvoice)).toThrow(INVALID_BACKUP_MSG);
  });

  it("rejects an invoice with a bad amount, a bad date or a bad phone in the doc", () => {
    const { doc } = seedDoc();
    const badAmount = JSON.parse(JSON.stringify(doc)) as DebtsDoc;
    badAmount.invoices[0]!.amount = 0;
    expect(() => validateDebtsDoc(badAmount)).toThrow(INVALID_BACKUP_MSG);
    const badDate = JSON.parse(JSON.stringify(doc)) as DebtsDoc;
    badDate.invoices[0]!.date = "2026-02-30";
    expect(() => validateDebtsDoc(badDate)).toThrow(INVALID_BACKUP_MSG);
    const badPhone = JSON.parse(JSON.stringify(doc)) as DebtsDoc;
    badPhone.customers[0]!.phone = "123";
    expect(() => validateDebtsDoc(badPhone)).toThrow(INVALID_BACKUP_MSG);
  });

  it("exports through the download fallback in this environment and names the file", async () => {
    const { doc } = seedDoc();
    const createObjectURL = vi.fn(() => "blob:mock");
    const revokeObjectURL = vi.fn();
    const click = vi.fn();
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const origClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = createObjectURL as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeObjectURL as typeof URL.revokeObjectURL;
    HTMLAnchorElement.prototype.click = click;
    try {
      const result = await exportDebtsBackup(doc);
      expect(result).toBe("downloaded");
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(click).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      HTMLAnchorElement.prototype.click = origClick;
    }
  });
});

describe("v1.5.14 — local storage (local.ts)", () => {
  it("a clean localStorage loads an empty ledger with no seeded data", () => {
    expect(loadDebts()).toEqual(emptyDebtsDoc());
    expect(localStorage.getItem("abu-jrin-debts")).toBeNull();
  });

  it("saveDebts then loadDebts round-trips the whole document", () => {
    const { doc } = seedDoc();
    saveDebts(doc);
    expect(loadDebts()).toEqual(doc);
  });

  it("persistDebts replaces the whole document at once", () => {
    const { doc } = seedDoc();
    saveDebts(doc);
    persistDebts(emptyDebtsDoc());
    expect(loadDebts()).toEqual(emptyDebtsDoc());
  });

  it("corrupt or wrong-format stored data loads as an empty ledger, never crashes", () => {
    localStorage.setItem("abu-jrin-debts", "{broken");
    expect(loadDebts()).toEqual(emptyDebtsDoc());
    localStorage.setItem("abu-jrin-debts", JSON.stringify({ format: "other", version: 1, customers: [], invoices: [], payments: [] }));
    expect(loadDebts()).toEqual(emptyDebtsDoc());
  });

  it("saveDebts refuses an invalid document before writing anything", () => {
    const { doc } = seedDoc();
    const bad = { ...doc, version: 2 } as unknown as DebtsDoc;
    expect(() => saveDebts(bad)).toThrow(INVALID_BACKUP_MSG);
    expect(localStorage.getItem("abu-jrin-debts")).toBeNull();
  });
});

describe("v1.5.14 — route guard: only an approved shop owner sees the ledger", () => {
  it("a visitor with no account sees the «هل عندك دكان» page and no debt data", async () => {
    renderDebtsPage();
    await screen.findByText("هل عندك دكان في القرية؟");
    expect(screen.queryByText(/دفتر الديون/)).toBeNull();
    expect(screen.queryByText(/لا يوجد زبائن بعد/)).toBeNull();
  });

  it("a signed-in user with no shop sees the shop registration form", async () => {
    useAuthMock.mockReturnValue({ user: { id: "u-1" }, loading: false, isAdmin: false });
    shopRowMock.mockResolvedValue({ data: null });
    renderDebtsPage();
    await screen.findByText("تسجيل دكان جديد");
    expect(screen.queryByText(/دفتر الديون/)).toBeNull();
  });

  it("a pending shop sees the waiting page", async () => {
    useAuthMock.mockReturnValue({ user: { id: "u-1" }, loading: false, isAdmin: false });
    shopRowMock.mockResolvedValue({ data: { ...approvedShop, status: "pending" } });
    renderDebtsPage();
    await screen.findByText(/دكانك بانتظار موافقة المشرف/);
    expect(screen.queryByText(/دفتر الديون/)).toBeNull();
  });

  it("a rejected shop sees the rejection page", async () => {
    useAuthMock.mockReturnValue({ user: { id: "u-1" }, loading: false, isAdmin: false });
    shopRowMock.mockResolvedValue({ data: { ...approvedShop, status: "rejected" } });
    renderDebtsPage();
    await screen.findByText(/تم رفض طلب تسجيل دكانك/);
    expect(screen.queryByText(/دفتر الديون/)).toBeNull();
  });

  it("an approved shop sees the ledger with its empty states", async () => {
    await renderApproved();
    expect(screen.getByText("لا يوجد زبائن بعد — أضف أول زبون بالاسم ورقم الهاتف.")).toBeInTheDocument();
    expect(screen.getByText("لا مبالغ مستحقة — دفترك صافٍ.")).toBeInTheDocument();
  });
});

describe("v1.5.14 — ledger UI", () => {
  it("lists customers with the outstanding amount as one nowrap unit", async () => {
    const { doc } = seedDoc();
    saveDebts(doc);
    await renderApproved();
    expect(screen.getByText("أحمد")).toBeInTheDocument();
    // المبلغ يظهر مرتين (ملخص الدفتر + صف الزبون) — وكلاهما وحدة nowrap واحدة.
    const amounts = screen.getAllByText(formatSyp(22000));
    expect(amounts.length).toBe(2);
    for (const a of amounts) expect(a.closest("span")?.className).toContain("whitespace-nowrap");
  });

  it("shows the 90+ overdue badge for the oldest unpaid invoice", async () => {
    let doc = emptyDebtsDoc();
    const added = addCustomer(doc, "أحمد", "0944000001", NOW);
    doc = added.doc;
    const d90 = new Date();
    d90.setDate(d90.getDate() - 90);
    doc = addInvoice(doc, added.customer.id, 5000, localDateString(d90), {}, Date.now()).doc;
    saveDebts(doc);
    await renderApproved();
    expect(screen.getByText("متأخر 90+ يوماً")).toBeInTheDocument();
  });

  it("shows the WhatsApp reminder link only while the customer owes money", async () => {
    const { doc, customer } = seedDoc();
    saveDebts(doc);
    const first = await renderApproved();
    const link = screen.getByRole("link", { name: "تذكير واتساب" });
    expect(link).toHaveAttribute("href", expect.stringContaining("https://wa.me/963944000001"));
    // Pay everything: the reminder disappears.
    const paid = addPayment(doc, customer.id, 22000, TODAY, NOW).doc;
    saveDebts(paid);
    first.unmount();
    renderDebtsPage();
    await screen.findByText(/دفتر الديون/);
    expect(screen.queryByRole("link", { name: "تذكير واتساب" })).toBeNull();
    expect(screen.getByText("لا مبالغ مستحقة — دفترك صافٍ.")).toBeInTheDocument();
  });

  it("search filters the customer list by name or phone", async () => {
    let doc = emptyDebtsDoc();
    doc = addCustomer(doc, "أحمد", "0944000001", NOW).doc;
    doc = addCustomer(doc, "محمد", "0955000002", NOW).doc;
    saveDebts(doc);
    await renderApproved();
    expect(screen.getByText("أحمد")).toBeInTheDocument();
    expect(screen.getByText("محمد")).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("ابحث بالاسم أو رقم الهاتف"), { target: { value: "محمد" } });
    expect(screen.queryByText("أحمد")).toBeNull();
    expect(screen.getByText("محمد")).toBeInTheDocument();
  });

  it("adds a customer from the form and stores the phone in international form", async () => {
    await renderApproved();
    fireEvent.change(screen.getByPlaceholderText("اسم الزبون"), { target: { value: "سارة" } });
    fireEvent.change(screen.getByPlaceholderText("رقم الهاتف / واتساب"), { target: { value: "0955000002" } });
    fireEvent.click(screen.getByRole("button", { name: "إضافة زبون" }));
    await screen.findByText("سارة");
    expect(loadDebts().customers).toHaveLength(1);
    expect(loadDebts().customers[0]!.phone).toBe("963955000002");
    expect(toastSuccess).toHaveBeenCalledWith("تمت إضافة الزبون");
  });

  it("rejects a bad phone in the form with an Arabic error and adds nothing", async () => {
    await renderApproved();
    fireEvent.change(screen.getByPlaceholderText("اسم الزبون"), { target: { value: "سارة" } });
    fireEvent.change(screen.getByPlaceholderText("رقم الهاتف / واتساب"), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "إضافة زبون" }));
    expect(toastError).toHaveBeenCalled();
    expect(loadDebts().customers).toHaveLength(0);
  });

  it("adds an old-lira debt with a live conversion preview before saving", async () => {
    let doc = emptyDebtsDoc();
    doc = addCustomer(doc, "أحمد", "0944000001", NOW).doc;
    saveDebts(doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: "عرض التفاصيل" }));
    fireEvent.change(screen.getByPlaceholderText("المبلغ بالليرة"), { target: { value: "1850000" } });
    fireEvent.click(screen.getByRole("button", { name: "قديمة" }));
    expect(screen.getByText(new RegExp(`= ${formatSyp(18500).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} جديدة`))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "إضافة دين" }));
    await waitFor(() => expect(loadDebts().invoices).toHaveLength(1));
    expect(loadDebts().invoices[0]!.amount).toBe(18500);
    expect(loadDebts().invoices[0]!.enteredOld).toBe(1850000);
    expect(screen.getByText(new RegExp(`\\(${(1850000).toLocaleString("ar-SY")} قديمة\\)`))).toBeInTheDocument();
  });

  it("records a payment and the outstanding amount drops", async () => {
    const { doc } = seedDoc();
    saveDebts(doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: "عرض التفاصيل" }));
    fireEvent.change(screen.getByPlaceholderText("مبلغ الدفعة"), { target: { value: "12000" } });
    fireEvent.click(screen.getByRole("button", { name: "تسجيل دفعة" }));
    await waitFor(() => expect(loadDebts().payments).toHaveLength(1));
    // المتبقي 10,000 يظهر في الملخص وفي صف الزبون وفي نموذج الدفعة وفي مبلغ الفاتورة الأولى.
    expect(screen.getAllByText(formatSyp(10000))).toHaveLength(4);
    const summary = screen.getByText("ملخص الدفتر").closest("section")!;
    expect(within(summary).getByText(formatSyp(10000))).toBeInTheDocument();
  });

  it("an overpayment in the form is refused with an Arabic error and nothing is recorded", async () => {
    const { doc } = seedDoc();
    saveDebts(doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: "عرض التفاصيل" }));
    fireEvent.change(screen.getByPlaceholderText("مبلغ الدفعة"), { target: { value: "99999" } });
    fireEvent.click(screen.getByRole("button", { name: "تسجيل دفعة" }));
    expect(toastError).toHaveBeenCalledWith("المبلغ أكبر من المتبقي على الزبون");
    expect(loadDebts().payments).toHaveLength(0);
  });

  it("deletes a customer with no invoices only after confirming the dialog", async () => {
    let doc = emptyDebtsDoc();
    doc = addCustomer(doc, "سارة", "0966000003", NOW).doc;
    saveDebts(doc);
    await renderApproved();
    expect(screen.queryByRole("button", { name: "حذف الزبون" })).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "حذف الزبون" }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/سارة/)).toBeInTheDocument();
    expect(loadDebts().customers).toHaveLength(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "حذف" }));
    await waitFor(() => expect(loadDebts().customers).toHaveLength(0));
    expect(screen.queryByText("سارة")).toBeNull();
  });

  it("a customer with invoices has no delete button", async () => {
    const { doc } = seedDoc();
    saveDebts(doc);
    await renderApproved();
    expect(screen.queryByRole("button", { name: "حذف الزبون" })).toBeNull();
  });

  it("deletes an invoice with no allocations only after confirming", async () => {
    const { doc } = seedDoc();
    saveDebts(doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: "عرض التفاصيل" }));
    fireEvent.click(screen.getAllByRole("button", { name: "حذف الدين" })[0]!);
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(/هل أنت متأكد من حذف هذا الدين؟/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "حذف" }));
    await waitFor(() => expect(loadDebts().invoices).toHaveLength(2));
  });

  it("an invoice with allocations has no delete button", async () => {
    const { doc, customer } = seedDoc();
    saveDebts(addPayment(doc, customer.id, 12000, TODAY, NOW).doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: "عرض التفاصيل" }));
    expect(screen.queryAllByRole("button", { name: "حذف الدين" })).toHaveLength(1); // only the untouched third invoice
  });

  it("restoring a valid backup replaces the whole ledger after confirming", async () => {
    let doc = emptyDebtsDoc();
    doc = addCustomer(doc, "أحمد", "0944000001", NOW).doc;
    saveDebts(doc);
    const { doc: other } = seedDoc();
    const backup = new File([JSON.stringify({ ...other, customers: [{ ...other.customers[0]!, name: "محمد" }] })], "backup.json", { type: "application/json" });
    const { container } = await renderApproved();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [backup] } });
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("ستستبدل الاستعادة كل بيانات الدفتر الحالية")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "استعادة" }));
    await waitFor(() => expect(loadDebts().customers[0]!.name).toBe("محمد"));
    expect(screen.getByText("محمد")).toBeInTheDocument();
    expect(screen.queryByText("أحمد")).toBeNull();
    expect(toastSuccess).toHaveBeenCalledWith("تمت استعادة النسخة الاحتياطية");
  });

  it("a bad backup file is rejected with an Arabic error and the ledger does not change", async () => {
    const { doc } = seedDoc();
    saveDebts(doc);
    const bad = new File(["{broken"], "bad.json", { type: "application/json" });
    const { container } = await renderApproved();
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [bad] } });
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(INVALID_BACKUP_MSG));
    expect(loadDebts()).toEqual(doc);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("the backup section warns that the data lives on this device only", async () => {
    await renderApproved();
    expect(screen.getByText(/البيانات على جهازك فقط/)).toBeInTheDocument();
  });
});

describe("v1.5.14 — version lock", () => {
  it("CURRENT_VERSION equals the version in package.json", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf-8")) as {
      version: string;
    };
    expect(CURRENT_VERSION).toBe(pkg.version);
    expect(CURRENT_VERSION).toBe("1.5.14");
  });

  it("updateCheck.ts derives the version from the build define, not a hand-typed string", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/updateCheck.ts"), "utf-8");
    expect(src).toContain("__APP_VERSION__");
    expect(src).not.toMatch(/CURRENT_VERSION\s*=\s*"1\.5\.\d+"/);
  });
});

describe("v1.5.14 — search filter (pure)", () => {
  it("matches by name or by phone digits, in either form", () => {
    const customers: DebtCustomer[] = [
      { id: "1", name: "أحمد", phone: "963944000001", createdAt: NOW },
      { id: "2", name: "محمد", phone: "963955000002", createdAt: NOW },
    ];
    expect(filterCustomers(customers, "")).toHaveLength(2);
    expect(filterCustomers(customers, "محمد").map((c) => c.id)).toEqual(["2"]);
    expect(filterCustomers(customers, "0944").map((c) => c.id)).toEqual(["1"]);
    expect(filterCustomers(customers, "963955").map((c) => c.id)).toEqual(["2"]);
    expect(filterCustomers(customers, "زيد")).toHaveLength(0);
  });
});
