// اختبارات v1.5.15 — إعادة تصميم دفتر الديون + حذف الدفعات + أرشفة المسدَّدين
// (إصلاحا م1 وم3 ضمن إعادة بناء النماذج).
// ملاحظة: اختبارات الواجهة في v1514.test.tsx التي كانت تؤكد بنية الواجهة
// القديمة المستبدَلة (قسم «ledger UI») نُقلت إلى هنا محدَّثةً إلى الواجهة
// الجديدة — لم يُحذف أي سلوك، بل أُعيد تأكيده على الشاشتين الجديدتين.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// مهلة أطول للملف كله: استعلامات الدور (getByRole) والتصيير في jsdom
// بطيئة على هذه الآلة (قيس ~10ث لاختبار واحد) — بطء بيئة اختبار لا بطء منتج.
vi.setConfig({ testTimeout: 30000 });
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  addCustomer,
  addInvoice,
  addPayment,
  addPaymentToGroup,
  archiveCustomer,
  buildStatement,
  buildTimeline,
  convertOldAmount,
  customerLastActivity,
  customerOutstanding,
  customerPaidTotal,
  customerStatus,
  deletePayment,
  emptyDebtsDoc,
  exportDebtsJson,
  filterCustomers,
  formatOldPrimary,
  groupCustomersByPhone,
  groupOverdueBand,
  localDateString,
  normalizeDigits,
  overdueBandLabel,
  parseAmountInput,
  parseDebtsBackup,
  partitionCustomers,
  sortGroups,
  unarchiveCustomer,
  validateDebtsDoc,
  weekPaymentsTotal,
  type DebtCustomer,
  type DebtInvoice,
  type DebtsDoc,
  type PhoneGroup,
} from "@/lib/debts";
import { loadDebts, persistDebts, saveDebts } from "@/lib/local";
import { debtReminderLink, formatSyp } from "@/lib/market";
import { DebtsPage, exportDebtsBackup } from "@/routes/debts";

// ظهر 6 كانون الأول 2026 بالتوقيت المحلي للجهاز — «اليوم» الثابت لكل اختبارات التواريخ.
const NOW = new Date(2026, 11, 6, 12, 0, 0).getTime();
const TODAY = "2026-12-06";
const INVALID_BACKUP_MSG = "ملف النسخة الاحتياطية غير صالح — لم يتغير أي شيء";
const OLD_LT_50_MSG = "المبلغ القديم أقل من 50 ليرة — لا يساوي ليرة جديدة واحدة";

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

describe("v1.5.15 — حذف دفعة (منطق نقي)", () => {
  it("حذف دفعة يستعيد التخصيصات والمتبقي والمستحق", () => {
    const { doc, a, b, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 12000, TODAY, NOW).doc;
    expect(customerOutstanding(paid, customer.id)).toBe(10000);
    const paymentId = paid.payments[0]!.id;
    const next = deletePayment(paid, paymentId);
    expect(next.payments).toHaveLength(0);
    expect(customerOutstanding(next, customer.id)).toBe(22000);
    expect(next.invoices.find((i) => i.id === a.id)).toBeDefined();
    // التخصيصات زالت: الفاتورة الأولى عادت كاملة.
    expect(next.payments.flatMap((p) => p.allocations)).toHaveLength(0);
    expect(validateDebtsDoc(next)).toEqual(next);
  });

  it("حذف دفعة جزئية ثم كاملة يعيد المستحق خطوة خطوة", () => {
    const { doc, customer } = seedDoc();
    const first = addPayment(doc, customer.id, 12000, TODAY, NOW);
    const second = addPayment(first.doc, customer.id, 10000, TODAY, NOW);
    expect(customerOutstanding(second.doc, customer.id)).toBe(0);
    const afterOne = deletePayment(second.doc, second.payment.id);
    expect(customerOutstanding(afterOne, customer.id)).toBe(10000);
    const afterBoth = deletePayment(afterOne, first.payment.id);
    expect(customerOutstanding(afterBoth, customer.id)).toBe(22000);
    expect(validateDebtsDoc(afterBoth)).toEqual(afterBoth);
  });

  it("معرّف دفعة غير موجود يرفض ولا يغيّر الوثيقة", () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 12000, TODAY, NOW).doc;
    const before = JSON.parse(JSON.stringify(paid)) as DebtsDoc;
    expect(() => deletePayment(paid, "no-such-payment")).toThrow(RangeError);
    expect(paid).toEqual(before);
  });
});

describe("v1.5.15 — أرشفة المسدَّدين (منطق نقي)", () => {
  it("يؤرشف زبوناً مسدَّداً بالكامل فقط، ويضع archivedAt", () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 22000, TODAY, NOW).doc;
    const next = archiveCustomer(paid, customer.id, NOW);
    expect(next.customers[0]!.archivedAt).toBe(NOW);
    expect(validateDebtsDoc(next)).toEqual(next);
  });

  it("يرفض أرشفة مدين، ويرفض أرشفة زبون بلا فواتير", () => {
    const { doc, customer } = seedDoc();
    expect(() => archiveCustomer(doc, customer.id, NOW)).toThrow(RangeError);
    let clean = emptyDebtsDoc();
    clean = addCustomer(clean, "سارة", "0966000003", NOW).doc;
    const cid = clean.customers[0]!.id;
    expect(() => archiveCustomer(clean, cid, NOW)).toThrow(RangeError);
  });

  it("الاستعادة تزيل archivedAt ومسموحة دائماً", () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 22000, TODAY, NOW).doc;
    const archived = archiveCustomer(paid, customer.id, NOW);
    const restored = unarchiveCustomer(archived, customer.id);
    expect(restored.customers[0]!.archivedAt).toBeUndefined();
    expect(validateDebtsDoc(restored)).toEqual(restored);
  });

  it("قاعدة العرض: النشط مستحق > 0 أو غير مؤرشف؛ المؤرشف مستحق 0 فقط", () => {
    let doc = emptyDebtsDoc();
    const r1 = addCustomer(doc, "أحمد", "0944000001", NOW);
    doc = r1.doc;
    const r2 = addCustomer(doc, "محمد", "0955000002", NOW);
    doc = r2.doc;
    doc = addInvoice(doc, r1.customer.id, 5000, TODAY, {}, NOW).doc;
    doc = addInvoice(doc, r2.customer.id, 5000, TODAY, {}, NOW).doc;
    doc = addPayment(doc, r1.customer.id, 5000, TODAY, NOW).doc;
    doc = archiveCustomer(doc, r1.customer.id, NOW);
    const { active, archived } = partitionCustomers(doc);
    expect(active.map((c) => c.id)).toEqual([r2.customer.id]);
    expect(archived.map((c) => c.id)).toEqual([r1.customer.id]);
  });

  it("نسخة قديمة بلا archivedAt تُستعاد سليمة، والتصدير يحافظ على الحقل", () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 22000, TODAY, NOW).doc;
    const archived = archiveCustomer(paid, customer.id, NOW);
    const { json } = exportDebtsJson(archived);
    expect(parseDebtsBackup(json)).toEqual(archived);
    const oldDoc = JSON.parse(JSON.stringify(archived)) as Record<string, unknown>;
    const customers = oldDoc["customers"] as Record<string, unknown>[];
    delete customers[0]!["archivedAt"];
    expect(() => parseDebtsBackup(JSON.stringify(oldDoc))).not.toThrow();
    expect(parseDebtsBackup(JSON.stringify(oldDoc)).customers[0]!["archivedAt"]).toBeUndefined();
  });

  it("validateDebtsDoc يقبل archivedAt الاختياري ويرفض قيمة غير رقمية", () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 22000, TODAY, NOW).doc;
    const archived = archiveCustomer(paid, customer.id, NOW);
    expect(validateDebtsDoc(archived)).toEqual(archived);
    const bad = JSON.parse(JSON.stringify(archived)) as DebtsDoc;
    (bad.customers[0] as unknown as Record<string, unknown>)["archivedAt"] = "أمس";
    expect(() => validateDebtsDoc(bad)).toThrow(INVALID_BACKUP_MSG);
  });
});

describe("v1.5.15 — تجميع الهواتف وآخر حركة والترتيب", () => {
  function twoSamePhone(): { doc: DebtsDoc; groups: PhoneGroup[] } {
    let doc = emptyDebtsDoc();
    const r1 = addCustomer(doc, "أحمد", "0944000001", NOW - 1000);
    doc = r1.doc;
    const r2 = addCustomer(doc, "أحمد الثاني", "0944000001", NOW);
    doc = r2.doc;
    doc = addInvoice(doc, r1.customer.id, 10000, "2026-11-01", {}, NOW).doc;
    doc = addInvoice(doc, r2.customer.id, 5000, "2026-12-01", {}, NOW).doc;
    doc = addPayment(doc, r2.customer.id, 2000, TODAY, NOW).doc;
    return { doc, groups: groupCustomersByPhone(doc) };
  }

  it("زبونان بنفس الهاتف بطاقة واحدة بمجاميع مدمجة واسم الأقدم", () => {
    const { groups } = twoSamePhone();
    expect(groups).toHaveLength(1);
    const g = groups[0]!;
    expect(g.phone).toBe("963944000001");
    expect(g.representative.name).toBe("أحمد");
    expect(g.members).toHaveLength(2);
    expect(g.invoiced).toBe(15000);
    expect(g.paid).toBe(2000);
    expect(g.outstanding).toBe(13000);
  });

  it("آخر حركة = أحدث تاريخ فاتورة أو دفعة", () => {
    const { doc, groups } = twoSamePhone();
    expect(customerLastActivity(doc, groups[0]!.members[0]!.id)).toBe("2026-11-01");
    expect(groups[0]!.lastActivity).toBe(TODAY);
    let clean = emptyDebtsDoc();
    clean = addCustomer(clean, "سارة", "0966000003", NOW).doc;
    expect(customerLastActivity(clean, clean.customers[0]!.id)).toBeNull();
  });

  it("الترتيب الثلاثة: الأعلى ديناً / الأحدث حركة / أبجدي", () => {
    let doc = emptyDebtsDoc();
    const mk = (name: string, phone: string, createdAt: number) => {
      const r = addCustomer(doc, name, phone, createdAt);
      doc = r.doc;
      return r.customer.id;
    };
    const big = mk("زياد", "0944000001", NOW);
    const small = mk("أحمد", "0955000002", NOW);
    const settled = mk("محمد", "0966000003", NOW);
    doc = addInvoice(doc, big, 20000, "2026-11-01", {}, NOW).doc;
    doc = addInvoice(doc, small, 5000, "2026-12-05", {}, NOW).doc;
    doc = addInvoice(doc, settled, 3000, "2026-12-01", {}, NOW).doc;
    doc = addPayment(doc, settled, 3000, TODAY, NOW).doc;
    const groups = groupCustomersByPhone(doc);
    expect(sortGroups(groups, "highest").map((g) => g.representative.name)).toEqual(["زياد", "أحمد", "محمد"]);
    // الأحدث حركة: محمد دفع اليوم، ثم أحمد دين 12-05، ثم زياد 11-01.
    expect(sortGroups(groups, "recent").map((g) => g.representative.name)).toEqual(["محمد", "أحمد", "زياد"]);
    expect(sortGroups(groups, "alpha").map((g) => g.representative.name)).toEqual(["أحمد", "زياد", "محمد"]);
  });
});

describe("v1.5.15 — دفعات الأسبوع وحالات الزبون", () => {
  it("دفعات الأسبوع: آخر 7 أيام تقويمية فقط، وتشمل المؤرشفين", () => {
    let doc = emptyDebtsDoc();
    const r = addCustomer(doc, "أحمد", "0944000001", NOW);
    doc = r.doc;
    doc = addInvoice(doc, r.customer.id, 50000, "2026-11-01", {}, NOW).doc;
    doc = addPayment(doc, r.customer.id, 10000, "2026-12-06", NOW).doc; // اليوم
    doc = addPayment(doc, r.customer.id, 5000, "2026-11-30", NOW).doc; // قبل 6 أيام — داخل الأسبوع
    doc = addPayment(doc, r.customer.id, 7000, "2026-11-29", NOW).doc; // قبل 7 أيام — خارج الأسبوع
    expect(weekPaymentsTotal(doc, NOW)).toBe(15000);
  });

  it("الحالات الثلاث: عليه دين / سدّد جزءاً / مسدِّد", () => {
    let doc = emptyDebtsDoc();
    const r1 = addCustomer(doc, "أحمد", "0944000001", NOW);
    doc = r1.doc;
    const r2 = addCustomer(doc, "محمد", "0955000002", NOW);
    doc = r2.doc;
    const r3 = addCustomer(doc, "سارة", "0966000003", NOW);
    doc = r3.doc;
    doc = addInvoice(doc, r1.customer.id, 5000, TODAY, {}, NOW).doc;
    doc = addInvoice(doc, r2.customer.id, 5000, TODAY, {}, NOW).doc;
    doc = addPayment(doc, r2.customer.id, 2000, TODAY, NOW).doc;
    doc = addInvoice(doc, r3.customer.id, 5000, TODAY, {}, NOW).doc;
    doc = addPayment(doc, r3.customer.id, 5000, TODAY, NOW).doc;
    expect(customerStatus(doc, r1.customer.id)).toBe("owed");
    expect(customerStatus(doc, r2.customer.id)).toBe("partial");
    expect(customerStatus(doc, r3.customer.id)).toBe("settled");
    expect(customerPaidTotal(doc, r2.customer.id)).toBe(2000);
  });
});

describe("v1.5.15 — عرض الليرة القديمة أولاً", () => {
  it("formatOldPrimary: مبلغ جديد N يعرض N×100 ل.س قديمة", () => {
    expect(formatOldPrimary(18500)).toBe(`${(1850000).toLocaleString("ar-SY")} ل.س قديمة`);
    expect(formatOldPrimary(0)).toBe(`${(0).toLocaleString("ar-SY")} ل.س قديمة`);
    expect(formatOldPrimary(1)).toBe(`${(100).toLocaleString("ar-SY")} ل.س قديمة`);
  });
});

describe("v1.5.15 — إصلاح م1: مبلغ قديم أقل من 50", () => {
  it("convertOldAmount يرفض 1–49 برسالة واضحة قبل addInvoice", () => {
    expect(() => convertOldAmount(30)).toThrow(OLD_LT_50_MSG);
    expect(() => convertOldAmount(1)).toThrow(OLD_LT_50_MSG);
    expect(() => convertOldAmount(49)).toThrow(OLD_LT_50_MSG);
    expect(convertOldAmount(50)).toBe(1);
    expect(convertOldAmount(1850000)).toBe(18500);
    expect(() => convertOldAmount(0)).toThrow(RangeError);
  });
});

describe("v1.5.15 — إصلاح م3: تطبيع الأرقام المشرقية والفواصل", () => {
  it("normalizeDigits يحوّل ٠–٩ و۰–۹ إلى غربية", () => {
    expect(normalizeDigits("٠٩٤٤٠٠٠٠٠١")).toBe("0944000001");
    expect(normalizeDigits("۱۲۳")).toBe("123");
    expect(normalizeDigits("1850000")).toBe("1850000");
  });

  it("parseAmountInput يجرّد الفواصل والمسافات ويطبّع المشرقية", () => {
    expect(parseAmountInput("١٬٨٥٠٬٠٠٠")).toBe(1850000);
    expect(parseAmountInput("1,850,000")).toBe(1850000);
    expect(parseAmountInput("1 850 000")).toBe(1850000);
    expect(parseAmountInput("  18500 ")).toBe(18500);
    expect(Number.isNaN(parseAmountInput("abc"))).toBe(true);
    expect(Number.isNaN(parseAmountInput(""))).toBe(true);
  });

  it("إضافة زبون بهاتف مشرقي تُخزَّن بصيغة intl", () => {
    const { customer } = addCustomer(emptyDebtsDoc(), "أحمد", "٠٩٤٤٠٠٠٠٠١", NOW);
    expect(customer.phone).toBe("963944000001");
  });

  it("البحث برقم مشرقي يجد الزبون", () => {
    const customers: DebtCustomer[] = [
      { id: "1", name: "أحمد", phone: "963944000001", createdAt: NOW },
      { id: "2", name: "محمد", phone: "963955000002", createdAt: NOW },
    ];
    expect(filterCustomers(customers, "٠٩٤٤").map((c) => c.id)).toEqual(["1"]);
    expect(filterCustomers(customers, "٩٦٣٩٥٥").map((c) => c.id)).toEqual(["2"]);
  });
});

describe("v1.5.15 — السجل الموحد مع الرصيد بعد كل حركة", () => {
  it("الرصيد بعدها يُحسب بترتيب العرض (الأحدث أولاً) ويبدأ من المتبقي الحالي", () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 12000, TODAY, NOW).doc;
    const timeline = buildTimeline(paid, [customer.id]);
    expect(timeline.map((t) => t.kind)).toEqual(["payment", "invoice", "invoice", "invoice"]);
    expect(timeline.map((t) => t.balanceAfter)).toEqual([10000, 22000, 15000, 10000]);
    expect(timeline[0]!.amount).toBe(12000);
    expect(timeline[0]!.date).toBe(TODAY);
    expect(timeline[3]!.amount).toBe(10000);
  });

  it("سجل بلا حركات فارغ، وسجل الديون فقط يتراجع إلى صفر", () => {
    const { doc, customer } = seedDoc();
    const timeline = buildTimeline(doc, [customer.id]);
    expect(timeline.map((t) => t.balanceAfter)).toEqual([22000, 15000, 10000]);
    let clean = emptyDebtsDoc();
    clean = addCustomer(clean, "سارة", "0966000003", NOW).doc;
    expect(buildTimeline(clean, [clean.customers[0]!.id])).toEqual([]);
  });
});

describe("v1.5.15 — نص كشف الحساب", () => {
  it("يحوي اسم المحل والزبون والتاريخ والديون والدفعات والمتبقي", () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 12000, TODAY, NOW).doc;
    const text = buildStatement(paid, [customer.id], "أحمد", "963944000001", "دكان أبو أحمد", TODAY);
    expect(text).toContain("دكان أبو أحمد");
    expect(text).toContain("أحمد");
    expect(text).toContain(TODAY);
    expect(text).toContain(formatOldPrimary(10000));
    expect(text).toContain(formatOldPrimary(12000));
    expect(text).toContain(formatOldPrimary(10000)); // المتبقي
    expect(text).toContain("2026-11-01");
  });
});

describe("v1.5.15 — شاشة القائمة (الواجهة الجديدة)", () => {
  it("بطاقة الملخص بقيم محسوبة: الإجمالي قديمة أولاً ودفعات الأسبوع", async () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 12000, TODAY, NOW).doc;
    saveDebts(paid);
    await renderApproved();
    expect(screen.getByText("إجمالي المتبقّي على الزبائن")).toBeInTheDocument();
    // المبلغ يظهر مرتين: بطاقة الملخص + بطاقة الزبون.
    expect(screen.getAllByText(formatOldPrimary(10000))).toHaveLength(2);
    expect(screen.getByText(/1 عليهم دين/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`سُدّد هذا الأسبوع`))).toBeInTheDocument();
    expect(screen.getAllByText(/≈ .* جديدة/)).toHaveLength(2);
  });

  it("بحث بلا نتائج يعرض حالة الفراغ الجديدة", async () => {
    let doc = emptyDebtsDoc();
    doc = addCustomer(doc, "أحمد", "0944000001", NOW).doc;
    saveDebts(doc);
    await renderApproved();
    fireEvent.change(screen.getByPlaceholderText("ابحث بالاسم أو رقم الهاتف"), { target: { value: "زيد" } });
    expect(screen.getByText("لا نتائج مطابقة — جرّب اسماً أو رقماً آخر.")).toBeInTheDocument();
  });

  it("شرائح التصفية تفصل عليه دين / سدّد جزءاً / مسدِّد", async () => {
    let doc = emptyDebtsDoc();
    const r1 = addCustomer(doc, "أحمد", "0944000001", NOW);
    doc = r1.doc;
    const r2 = addCustomer(doc, "محمد", "0955000002", NOW);
    doc = r2.doc;
    const r3 = addCustomer(doc, "سارة", "0966000003", NOW);
    doc = r3.doc;
    doc = addInvoice(doc, r1.customer.id, 5000, TODAY, {}, NOW).doc;
    doc = addInvoice(doc, r2.customer.id, 5000, TODAY, {}, NOW).doc;
    doc = addPayment(doc, r2.customer.id, 2000, TODAY, NOW).doc;
    doc = addInvoice(doc, r3.customer.id, 5000, TODAY, {}, NOW).doc;
    doc = addPayment(doc, r3.customer.id, 5000, TODAY, NOW).doc;
    saveDebts(doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: "عليه دين" }));
    expect(screen.queryByText("أحمد")).not.toBeNull();
    expect(screen.queryByText("محمد")).toBeNull();
    expect(screen.queryByText("سارة")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "سدّد جزءاً" }));
    expect(screen.queryByText("محمد")).not.toBeNull();
    expect(screen.queryByText("أحمد")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "مسدِّد بالكامل" }));
    expect(screen.queryByText("سارة")).not.toBeNull();
    expect(screen.queryByText("محمد")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "الكل" }));
    expect(screen.queryByText("أحمد")).not.toBeNull();
    expect(screen.queryByText("محمد")).not.toBeNull();
    expect(screen.queryByText("سارة")).not.toBeNull();
  });

  it("زر الترتيب يدور بين الأعلى ديناً والأحدث حركة وأبجدي", async () => {
    let doc = emptyDebtsDoc();
    const r1 = addCustomer(doc, "زياد", "0944000001", NOW);
    doc = r1.doc;
    const r2 = addCustomer(doc, "أحمد", "0955000002", NOW);
    doc = r2.doc;
    doc = addInvoice(doc, r1.customer.id, 20000, "2026-11-01", {}, NOW).doc;
    doc = addInvoice(doc, r2.customer.id, 5000, "2026-12-05", {}, NOW).doc;
    saveDebts(doc);
    await renderApproved();
    const list = () => screen.getAllByRole("button", { name: /زياد|أحمد/ }).map((b) => b.textContent ?? "");
    // الأعلى ديناً افتراضياً: زياد أولاً.
    expect(list()[0]).toContain("زياد");
    const sortBtn = screen.getByRole("button", { name: /الترتيب: الأعلى ديناً/ });
    fireEvent.click(sortBtn);
    expect(screen.getByRole("button", { name: /الترتيب: الأحدث حركة/ })).toBeInTheDocument();
    expect(list()[0]).toContain("أحمد");
    fireEvent.click(screen.getByRole("button", { name: /الترتيب: الأحدث حركة/ }));
    expect(screen.getByRole("button", { name: /الترتيب: أبجدي/ })).toBeInTheDocument();
    expect(list()[0]).toContain("أحمد");
  });

  it("هاتف مكرر بطاقة واحدة بالمجموع المدمج، والنقر يفتح التفاصيل", async () => {
    let doc = emptyDebtsDoc();
    const r1 = addCustomer(doc, "أحمد", "0944000001", NOW - 1000);
    doc = r1.doc;
    const r2 = addCustomer(doc, "أحمد الثاني", "0944000001", NOW);
    doc = r2.doc;
    doc = addInvoice(doc, r1.customer.id, 10000, TODAY, {}, NOW).doc;
    doc = addInvoice(doc, r2.customer.id, 5000, TODAY, {}, NOW).doc;
    saveDebts(doc);
    await renderApproved();
    expect(screen.getByText("أحمد")).toBeInTheDocument();
    expect(screen.queryByText("أحمد الثاني")).toBeNull();
    // المجموع المدمج يظهر في الملخص وفي البطاقة.
    expect(screen.getAllByText(formatOldPrimary(15000))).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: /أحمد/ }));
    await screen.findByText("تفاصيل الزبون");
    expect(screen.getByText("المتبقّي عليه الآن")).toBeInTheDocument();
  });

  it("زر واتساب السريع يظهر فقط مع دين متبقٍّ", async () => {
    const { doc, customer } = seedDoc();
    saveDebts(doc);
    const first = await renderApproved();
    const link = screen.getByRole("link", { name: "تذكير واتساب" });
    expect(link).toHaveAttribute("href", expect.stringContaining("https://wa.me/963944000001"));
    const paid = addPayment(doc, customer.id, 22000, TODAY, NOW).doc;
    saveDebts(paid, { userId: "u-1", shopId: "shop-1" });
    first.unmount();
    renderDebtsPage();
    await screen.findByText(/دفتر الديون/);
    expect(screen.queryByRole("link", { name: "تذكير واتساب" })).toBeNull();
  });

  it("الزر العائم يفتح ورقة إضافة زبون، والإلغاء يغلقها بلا حفظ", async () => {
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: "+ زبون جديد" }));
    const sheet = await screen.findByRole("dialog", { name: /زبون جديد/ });
    fireEvent.change(within(sheet).getByPlaceholderText("اسم الزبون"), { target: { value: "سارة" } });
    fireEvent.change(within(sheet).getByPlaceholderText("رقم الهاتف / واتساب"), { target: { value: "0955000002" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "إضافة زبون" }));
    await screen.findByText("سارة");
    expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).customers).toHaveLength(1);
    expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).customers[0]!.phone).toBe("963955000002");
    expect(toastSuccess).toHaveBeenCalledWith("تمت إضافة الزبون");
    fireEvent.click(screen.getByRole("button", { name: "+ زبون جديد" }));
    const sheet2 = await screen.findByRole("dialog", { name: /زبون جديد/ });
    fireEvent.click(within(sheet2).getByRole("button", { name: "إلغاء" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /زبون جديد/ })).toBeNull());
    expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).customers).toHaveLength(1);
  });

  it("هاتف مشرقي في ورقة الزبون يُقبل ويُخزَّن دولياً (م3)", async () => {
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: "+ زبون جديد" }));
    const sheet = await screen.findByRole("dialog", { name: /زبون جديد/ });
    fireEvent.change(within(sheet).getByPlaceholderText("اسم الزبون"), { target: { value: "سارة" } });
    fireEvent.change(within(sheet).getByPlaceholderText("رقم الهاتف / واتساب"), { target: { value: "٠٩٥٥٠٠٠٠٠٢" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "إضافة زبون" }));
    await screen.findByText("سارة");
    expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).customers[0]!.phone).toBe("963955000002");
  });
});

describe("v1.5.15 — شاشة التفاصيل (الواجهة الجديدة)", () => {
  async function openDetail() {
    const { doc } = seedDoc();
    saveDebts(doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: /أحمد/ }));
    await screen.findByText("تفاصيل الزبون");
  }

  it("بطاقة الرصيد: المتبقي قديمة أولاً + الإجمالي والمدفوع + الشريط الثابت", async () => {
    await openDetail();
    expect(screen.getByText("المتبقّي عليه الآن")).toBeInTheDocument();
    // المتبقي يظهر مرتين: الرقم الضخم + صندوق «إجمالي الديون».
    expect(screen.getAllByText(formatOldPrimary(22000))).toHaveLength(2);
    expect(screen.getByText(`≈ ${formatSyp(22000)} بالليرة الجديدة`)).toBeInTheDocument();
    expect(screen.getByText("إجمالي الديون")).toBeInTheDocument();
    expect(screen.getByText("مجموع المدفوع")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "دين جديد" })).toBeInTheDocument();
    // زر «تسجيل دفعة» مرتين: الزر الكبير + الشريط الثابت أسفل التفاصيل.
    expect(screen.getAllByRole("button", { name: "تسجيل دفعة" })).toHaveLength(2);
    expect(screen.getByRole("button", { name: "+ دين" })).toBeInTheDocument();
    expect(screen.getByText("لم يسدّد بعد")).toBeInTheDocument();
  });

  it("السجل الموحد: الأحدث أولاً مع «الرصيد بعدها» المتسق", async () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 12000, TODAY, NOW).doc;
    saveDebts(paid);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: /أحمد/ }));
    await screen.findByText("سجلّ الحركات");
    // «الرصيد بعدها: 10000» يظهر مرتين: بعد الدفعة وبعد أقدم دين.
    expect(screen.getAllByText(`الرصيد بعدها: ${formatOldPrimary(10000)}`)).toHaveLength(2);
    expect(screen.getByText(`الرصيد بعدها: ${formatOldPrimary(22000)}`)).toBeInTheDocument();
    // الدفعة قبل الدين الأحدث في العرض.
    const rows = screen.getAllByText(/الرصيد بعدها:/);
    expect(rows[0]!.textContent).toContain(formatOldPrimary(10000));
  });

  it("زر الرجوع يعود إلى القائمة", async () => {
    await openDetail();
    fireEvent.click(screen.getByRole("button", { name: "رجوع" }));
    await waitFor(() => expect(screen.queryByText("تفاصيل الزبون")).toBeNull());
    expect(screen.getByText("إجمالي المتبقّي على الزبائن")).toBeInTheDocument();
  });

  it("ورقة دين جديد: مبلغ قديم 30 يُرفض برسالة م1، ومبلغ مشرقي يُقبل (م3)", async () => {
    await openDetail();
    fireEvent.click(screen.getByRole("button", { name: "دين جديد" }));
    const sheet = await screen.findByRole("dialog", { name: /دين جديد/ });
    fireEvent.change(within(sheet).getByPlaceholderText("المبلغ بالليرة"), { target: { value: "30" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "ليرة قديمة" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "إضافة دين" }));
    expect(toastError).toHaveBeenCalledWith(OLD_LT_50_MSG);
    expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).invoices).toHaveLength(3);
    fireEvent.change(within(sheet).getByPlaceholderText("المبلغ بالليرة"), { target: { value: "١٬٨٥٠٬٠٠٠" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "إضافة دين" }));
    await waitFor(() => expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).invoices).toHaveLength(4));
    expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).invoices[3]!.amount).toBe(18500);
  });

  it("ورقة دين جديد: معاينة حية بالمكافئ بالجديدة أثناء الكتابة", async () => {
    await openDetail();
    fireEvent.click(screen.getByRole("button", { name: "دين جديد" }));
    const sheet = await screen.findByRole("dialog", { name: /دين جديد/ });
    fireEvent.change(within(sheet).getByPlaceholderText("المبلغ بالليرة"), { target: { value: "1850000" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "ليرة قديمة" }));
    expect(within(sheet).getByText(new RegExp(`= ${formatSyp(18500).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} جديدة`))).toBeInTheDocument();
  });

  it("تسجيل دفعة من الورقة ينقص المتبقي، والدفعة الزائدة مرفوضة", async () => {
    await openDetail();
    fireEvent.click(screen.getAllByRole("button", { name: "تسجيل دفعة" })[0]!);
    const sheet = await screen.findByRole("dialog", { name: /تسجيل دفعة/ });
    fireEvent.change(within(sheet).getByPlaceholderText("المبلغ بالليرة"), { target: { value: "12000" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "ليرة جديدة" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "تسجيل دفعة" }));
    await waitFor(() => expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).payments).toHaveLength(1));
    expect(screen.getByText(formatOldPrimary(10000))).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "تسجيل دفعة" })[0]!);
    const sheet2 = await screen.findByRole("dialog", { name: /تسجيل دفعة/ });
    fireEvent.change(within(sheet2).getByPlaceholderText("المبلغ بالليرة"), { target: { value: "99999" } });
    fireEvent.click(within(sheet2).getByRole("button", { name: "ليرة جديدة" }));
    fireEvent.click(within(sheet2).getByRole("button", { name: "تسجيل دفعة" }));
    expect(toastError).toHaveBeenCalledWith("المبلغ أكبر من المتبقي على الزبون");
    expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).payments).toHaveLength(1);
  });

  it("حذف دفعة من السجل مع تأكيد يعرض المتبقي الجديد بعد الحذف", async () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 12000, TODAY, NOW).doc;
    saveDebts(paid);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: /أحمد/ }));
    await screen.findByText("سجلّ الحركات");
    fireEvent.click(screen.getByRole("button", { name: "حذف الدفعة" }));
    const dialog = screen.getByRole("alertdialog");
    expect(within(dialog).getByText(new RegExp(`المتبقي الجديد بعد الحذف`))).toBeInTheDocument();
    expect(within(dialog).getByText(new RegExp(formatOldPrimary(22000).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "حذف" }));
    await waitFor(() => expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).payments).toHaveLength(0));
    // المتبقي عاد 22000: في بطاقة الرصيد وفي صندوق «إجمالي الديون».
    expect(screen.getAllByText(formatOldPrimary(22000))).toHaveLength(2);
  });

  it("حذف دين بلا تخصيصات من السجل بعد تأكيد", async () => {
    const { doc } = seedDoc();
    saveDebts(doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: /أحمد/ }));
    await screen.findByText("سجلّ الحركات");
    fireEvent.click(screen.getAllByRole("button", { name: "حذف الدين" })[0]!);
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "حذف" }));
    await waitFor(() => expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).invoices).toHaveLength(2));
  });

  it("دين عليه تخصيصات بلا زر حذف", async () => {
    const { doc, customer } = seedDoc();
    saveDebts(addPayment(doc, customer.id, 12000, TODAY, NOW).doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: /أحمد/ }));
    await screen.findByText("سجلّ الحركات");
    expect(screen.queryAllByRole("button", { name: "حذف الدين" })).toHaveLength(1);
  });

  it("ورقة تعديل الزبون تحفظ الاسم الجديد", async () => {
    await openDetail();
    fireEvent.click(screen.getByRole("button", { name: "تعديل الزبون" }));
    const sheet = await screen.findByRole("dialog", { name: /تعديل الزبون/ });
    fireEvent.change(within(sheet).getByPlaceholderText("اسم الزبون"), { target: { value: "أحمد علي" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "حفظ التعديلات" }));
    await waitFor(() => expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).customers[0]!.name).toBe("أحمد علي"));
    expect(screen.getByText("أحمد علي")).toBeInTheDocument();
  });

  it("ورقة تذكير واتساب تعرض نص الرسالة كاملاً قبل الإرسال", async () => {
    await openDetail();
    fireEvent.click(screen.getByRole("button", { name: "تذكير واتساب" }));
    const sheet = await screen.findByRole("dialog", { name: /تذكير واتساب/ });
    const text = decodeURIComponent(debtReminderLink("0944000001", "أحمد", 22000, "دكان أبو أحمد").split("text=")[1]!);
    expect(within(sheet).getByText(text)).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: "فتح واتساب وإرسال" })).toHaveAttribute(
      "href",
      expect.stringContaining("https://wa.me/963944000001"),
    );
  });

  it("ورقة كشف الحساب تعرض الكشف وتسمح بنسخه", async () => {
    await openDetail();
    fireEvent.click(screen.getByRole("button", { name: "كشف حساب" }));
    const sheet = await screen.findByRole("dialog", { name: /كشف حساب/ });
    expect(within(sheet).getByText(/دكان أبو أحمد/)).toBeInTheDocument();
    expect(within(sheet).getByText(new RegExp(formatOldPrimary(22000).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")))).toBeInTheDocument();
    expect(within(sheet).getByRole("link", { name: "فتح واتساب وإرسال" })).toHaveAttribute(
      "href",
      expect.stringContaining("https://wa.me/963944000001"),
    );
    expect(within(sheet).getByRole("button", { name: "نسخ الكشف" })).toBeInTheDocument();
  });

  it("حذف زبون بلا فواتير من التفاصيل بعد تأكيد", async () => {
    let doc = emptyDebtsDoc();
    doc = addCustomer(doc, "سارة", "0966000003", NOW).doc;
    saveDebts(doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: /سارة/ }));
    await screen.findByText("تفاصيل الزبون");
    fireEvent.click(screen.getByRole("button", { name: "حذف الزبون" }));
    const dialog = screen.getByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "حذف" }));
    await waitFor(() => expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).customers).toHaveLength(0));
  });

  it("زبون له فواتير بلا زر حذف في التفاصيل", async () => {
    await openDetail();
    expect(screen.queryByRole("button", { name: "حذف الزبون" })).toBeNull();
  });
});

describe("v1.5.15 — الأرشفة في الواجهة", () => {
  it("مسدِّد يُؤرشف من التفاصيل فيختفي من القائمة ويظهر في الأرشيف المطوي، ثم يُستعاد", async () => {
    const { doc, customer } = seedDoc();
    const paid = addPayment(doc, customer.id, 22000, TODAY, NOW).doc;
    saveDebts(paid, { userId: "u-1", shopId: "shop-1" });
    await renderApproved();
    expect(screen.getByText("أحمد")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /أحمد/ }));
    await screen.findByText("تفاصيل الزبون");
    fireEvent.click(screen.getByRole("button", { name: "أرشفة الزبون" }));
    await waitFor(() => expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).customers[0]!.archivedAt).toBeDefined());
    await screen.findByText(/أرشيف الزبائن المسدَّدين/);
    expect(screen.queryByText("أحمد")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /أرشيف الزبائن المسدَّدين/ }));
    expect(screen.getByText("أحمد")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "استعادة" }));
    await waitFor(() => expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).customers[0]!.archivedAt).toBeUndefined());
    expect(screen.getByText("أحمد")).toBeInTheDocument();
  });

  it("مدين بلا زر أرشفة في التفاصيل", async () => {
    const { doc } = seedDoc();
    saveDebts(doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: /أحمد/ }));
    await screen.findByText("تفاصيل الزبون");
    expect(screen.queryByRole("button", { name: "أرشفة الزبون" })).toBeNull();
  });
});

describe("v1.5.15 — ورقة النسخة الاحتياطية", () => {
  it("التصدير والاستعادة من الورقة، والتحذير ظاهر فيها", async () => {
    let doc = emptyDebtsDoc();
    doc = addCustomer(doc, "أحمد", "0944000001", NOW).doc;
    saveDebts(doc);
    const { doc: other } = seedDoc();
    const backup = new File([JSON.stringify({ ...other, customers: [{ ...other.customers[0]!, name: "محمد" }] })], "backup.json", { type: "application/json" });
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: "النسخة الاحتياطية" }));
    const sheet = await screen.findByRole("dialog", { name: /النسخة الاحتياطية/ });
    expect(within(sheet).getByText(/البيانات على جهازك فقط/)).toBeInTheDocument();
    const input = sheet.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [backup] } });
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "استعادة" }));
    await waitFor(() => expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).customers[0]!.name).toBe("محمد"));
    expect(toastSuccess).toHaveBeenCalledWith("تمت استعادة النسخة الاحتياطية");
  });

  it("ملف نسخة تالف مرفوض من الورقة بلا تغيير", async () => {
    const { doc } = seedDoc();
    saveDebts(doc);
    const bad = new File(["{broken"], "bad.json", { type: "application/json" });
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: "النسخة الاحتياطية" }));
    const sheet = await screen.findByRole("dialog", { name: /النسخة الاحتياطية/ });
    const input = sheet.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [bad] } });
    await waitFor(() => expect(toastError).toHaveBeenCalledWith(INVALID_BACKUP_MSG));
    expect(loadDebts({ userId: "u-1", shopId: "shop-1" })).toEqual(doc);
  });
});

describe("v1.5.15 — قفل الإصدار", () => {
  it("CURRENT_VERSION يساوي الإصدار في package.json", async () => {
    const { CURRENT_VERSION } = await import("@/lib/updateCheck");
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf-8")) as {
      version: string;
    };
    expect(CURRENT_VERSION).toBe(pkg.version);
    expect(CURRENT_VERSION).toBe("1.5.27");
  });
});

/* ---------- جولة الإصلاح 1 (بعد مراجعة NO-GO): عمليات واعية بالمجموعة ---------- */

describe("v1.5.15 — جولة الإصلاح 1: دفعة واعية بالمجموعة (منطق نقي)", () => {
  function groupWithSplitDebt(): { doc: DebtsDoc; repId: string; secondId: string } {
    let doc = emptyDebtsDoc();
    const r1 = addCustomer(doc, "أحمد", "0944000001", NOW - 1000);
    doc = r1.doc;
    const r2 = addCustomer(doc, "أحمد الثاني", "0944000001", NOW);
    doc = r2.doc;
    doc = addInvoice(doc, r1.customer.id, 10000, "2026-11-01", {}, NOW).doc;
    doc = addInvoice(doc, r2.customer.id, 5000, "2026-12-01", {}, NOW).doc;
    return { doc, repId: r1.customer.id, secondId: r2.customer.id };
  }

  it("توزّع الدفعة على أعضاء المجموعة بالأقدم أولاً بدفعة لكل عضو", () => {
    const { doc, repId, secondId } = groupWithSplitDebt();
    const { doc: next, payments } = addPaymentToGroup(doc, [repId, secondId], 12000, TODAY, NOW);
    expect(payments).toHaveLength(2);
    expect(payments[0]!.customerId).toBe(repId);
    expect(payments[0]!.amount).toBe(10000);
    expect(payments[1]!.customerId).toBe(secondId);
    expect(payments[1]!.amount).toBe(2000);
    expect(customerOutstanding(next, repId) + customerOutstanding(next, secondId)).toBe(3000);
    expect(validateDebtsDoc(next)).toEqual(next);
  });

  it("دين على العضو الثاني وحده يُسدَّد من دفعة المجموعة", () => {
    let doc = emptyDebtsDoc();
    const r1 = addCustomer(doc, "أحمد", "0944000001", NOW - 1000);
    doc = r1.doc;
    const r2 = addCustomer(doc, "أحمد الثاني", "0944000001", NOW);
    doc = r2.doc;
    doc = addInvoice(doc, r2.customer.id, 5000, "2026-12-01", {}, NOW).doc;
    const { doc: next, payments } = addPaymentToGroup(doc, [r1.customer.id, r2.customer.id], 5000, TODAY, NOW);
    expect(payments).toHaveLength(1);
    expect(payments[0]!.customerId).toBe(r2.customer.id);
    expect(customerOutstanding(next, r2.customer.id)).toBe(0);
    expect(validateDebtsDoc(next)).toEqual(next);
  });

  it("ترفض مبلغاً أكبر من مستحق المجموعة كله، وعضواً غير موجود، وتاريخاً مستقبلياً", () => {
    const { doc, repId, secondId } = groupWithSplitDebt();
    expect(() => addPaymentToGroup(doc, [repId, secondId], 15001, TODAY, NOW)).toThrow(
      "المبلغ أكبر من المتبقي على الزبون",
    );
    expect(() => addPaymentToGroup(doc, [repId, "no-such"], 100, TODAY, NOW)).toThrow(RangeError);
    expect(() => addPaymentToGroup(doc, [repId, secondId], 100, "2027-01-01", NOW)).toThrow(RangeError);
  });

  it("groupOverdueBand: نطاق أقدم فاتورة غير مسددة بين أعضاء المجموعة", () => {
    const { doc, repId, secondId } = groupWithSplitDebt();
    // أقدم دين 2026-11-01: قبل NOW (2026-12-06) بـ 35 يوماً → نطاق 30.
    expect(groupOverdueBand(doc, [repId, secondId], NOW)).toBe(30);
    expect(overdueBandLabel(groupOverdueBand(doc, [repId, secondId], NOW))).toBe("متأخر 30+ يوماً");
    const paid = addPaymentToGroup(doc, [repId, secondId], 15000, TODAY, NOW).doc;
    expect(groupOverdueBand(paid, [repId, secondId], NOW)).toBe(0);
  });

  it("نافذة الأسبوع بأيام تقويمية حتى قرب منتصف الليل", () => {
    const nearMidnight = new Date(2026, 11, 6, 0, 30, 0).getTime();
    let doc = emptyDebtsDoc();
    const r = addCustomer(doc, "أحمد", "0944000001", NOW);
    doc = r.doc;
    doc = addInvoice(doc, r.customer.id, 50000, "2026-11-01", {}, NOW).doc;
    doc = addPayment(doc, r.customer.id, 5000, "2026-11-30", NOW).doc; // قبل 6 أيام تقويمية — داخل
    doc = addPayment(doc, r.customer.id, 7000, "2026-11-29", NOW).doc; // قبل 7 أيام — خارج
    expect(weekPaymentsTotal(doc, nearMidnight)).toBe(5000);
  });
});

describe("v1.5.15 — جولة الإصلاح 1: عمليات المجموعة في الواجهة", () => {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  it("بحث إيجابي: كتابة اسم تُظهر صاحبه وحده", async () => {
    let doc = emptyDebtsDoc();
    for (const [name, phone] of [
      ["أحمد", "0944000001"],
      ["محمد", "0955000002"],
      ["سارة", "0966000003"],
    ] as const) {
      doc = addCustomer(doc, name, phone, NOW).doc;
    }
    saveDebts(doc);
    await renderApproved();
    fireEvent.change(screen.getByPlaceholderText("ابحث بالاسم أو رقم الهاتف"), { target: { value: "محمد" } });
    expect(screen.queryByText("محمد")).not.toBeNull();
    expect(screen.queryByText("أحمد")).toBeNull();
    expect(screen.queryByText("سارة")).toBeNull();
  });

  it("هاتف سيئ في ورقة الزبون مرفوض بلا حفظ", async () => {
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: "+ زبون جديد" }));
    const sheet = await screen.findByRole("dialog", { name: /زبون جديد/ });
    fireEvent.change(within(sheet).getByPlaceholderText("اسم الزبون"), { target: { value: "سارة" } });
    fireEvent.change(within(sheet).getByPlaceholderText("رقم الهاتف / واتساب"), { target: { value: "123" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "إضافة زبون" }));
    expect(toastError).toHaveBeenCalledWith("أدخل رقم هاتف سوري صحيح");
    expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).customers).toHaveLength(0);
  });

  it("دفعة سريعة لمجموعة دينها على العضو الثاني تنقص المتبقي المدمج", async () => {
    let doc = emptyDebtsDoc();
    const r1 = addCustomer(doc, "أحمد", "0944000001", NOW - 1000);
    doc = r1.doc;
    const r2 = addCustomer(doc, "أحمد الثاني", "0944000001", NOW);
    doc = r2.doc;
    doc = addInvoice(doc, r2.customer.id, 5000, "2026-12-01", {}, NOW).doc;
    saveDebts(doc);
    await renderApproved();
    // البطاقة تعرض المتبقي المدمج 5000 (في الملخص وفي البطاقة) رغم أن الممثل بلا دين.
    expect(screen.getAllByText(formatOldPrimary(5000))).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "تسجيل دفعة سريعة" }));
    const sheet = await screen.findByRole("dialog", { name: /تسجيل دفعة/ });
    fireEvent.change(within(sheet).getByPlaceholderText("المبلغ بالليرة"), { target: { value: "5000" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "ليرة جديدة" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "تسجيل دفعة" }));
    await waitFor(() => expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).payments).toHaveLength(1));
    expect(loadDebts({ userId: "u-1", shopId: "shop-1" }).payments[0]!.customerId).toBe(r2.customer.id);
    expect(toastSuccess).toHaveBeenCalledWith("تم تسجيل الدفعة");
    await waitFor(() => expect(screen.getAllByText(formatOldPrimary(0))).toHaveLength(2));
  });

  it("أرشفة مجموعة مسدَّدة فيها عضو بلا فواتير تؤرشف المؤهل وتتخطى الآخر", async () => {
    let doc = emptyDebtsDoc();
    const r1 = addCustomer(doc, "أحمد", "0944000001", NOW - 1000);
    doc = r1.doc;
    const r2 = addCustomer(doc, "أحمد الثاني", "0944000001", NOW);
    doc = r2.doc;
    doc = addInvoice(doc, r1.customer.id, 5000, "2026-12-01", {}, NOW).doc;
    doc = addPayment(doc, r1.customer.id, 5000, TODAY, NOW).doc;
    saveDebts(doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: /أحمد/ }));
    await screen.findByText("تفاصيل الزبون");
    fireEvent.click(screen.getByRole("button", { name: "أرشفة الزبون" }));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("تمت أرشفة الزبون"));
    const saved = loadDebts({ userId: "u-1", shopId: "shop-1" });
    expect(saved.customers.find((c) => c.id === r1.customer.id)!.archivedAt).toBeDefined();
    expect(saved.customers.find((c) => c.id === r2.customer.id)!.archivedAt).toBeUndefined();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("تأكيد حذف الدفعة يعرض المتبقي الجديد لمجموعة الأعضاء كلها", async () => {
    let doc = emptyDebtsDoc();
    const r1 = addCustomer(doc, "أحمد", "0944000001", NOW - 1000);
    doc = r1.doc;
    const r2 = addCustomer(doc, "أحمد الثاني", "0944000001", NOW);
    doc = r2.doc;
    doc = addInvoice(doc, r1.customer.id, 10000, "2026-11-01", {}, NOW).doc;
    doc = addInvoice(doc, r2.customer.id, 5000, "2026-12-01", {}, NOW).doc;
    doc = addPayment(doc, r2.customer.id, 5000, TODAY, NOW).doc;
    saveDebts(doc);
    await renderApproved();
    fireEvent.click(screen.getByRole("button", { name: /أحمد/ }));
    await screen.findByText("سجلّ الحركات");
    fireEvent.click(screen.getByRole("button", { name: "حذف الدفعة" }));
    const dialog = screen.getByRole("alertdialog");
    // مستحق المجموعة 10000 + الدفعة 5000 = 15000 (لا مستحق عضو الدفعة وحده 5000).
    expect(
      within(dialog).getByText(
        new RegExp(`المتبقي الجديد بعد الحذف: ${esc(formatOldPrimary(15000))}`),
      ),
    ).toBeInTheDocument();
  });

  it("بطاقة الزبون المتأخر تعرض شارة التأخر في سطر آخر حركة", async () => {
    let doc = emptyDebtsDoc();
    doc = addCustomer(doc, "أحمد", "0944000001", NOW).doc;
    doc = addInvoice(doc, doc.customers[0]!.id, 10000, "2026-11-01", {}, NOW).doc;
    saveDebts(doc);
    await renderApproved();
    expect(screen.getByText(/آخر حركة:.*متأخر \d+\+ يوماً/)).toBeInTheDocument();
  });

  it("صف «سُدّد هذا الأسبوع» يظهر حتى حين الإجمالي صفر", async () => {
    // تاريخ الدفعة بتاريخ اليوم الفعلي — لا بتاريخ NOW الثابت — حتى
    // تبقى الدفعة داخل نافذة الأسبوع مهما تأخر تشغيل الاختبار.
    const realNow = Date.now();
    const realToday = localDateString(new Date(realNow));
    let doc = emptyDebtsDoc();
    doc = addCustomer(doc, "أحمد", "0944000001", NOW).doc;
    doc = addInvoice(doc, doc.customers[0]!.id, 5000, realToday, {}, realNow).doc;
    doc = addPayment(doc, doc.customers[0]!.id, 5000, realToday, realNow).doc;
    saveDebts(doc);
    await renderApproved();
    expect(screen.getByText(/سُدّد هذا الأسبوع/)).toBeInTheDocument();
    // قيمة الأسبوع نفسها محسوبة لا ثابتة: دفعة 5000 الجديدة في الصف.
    expect(screen.getByText(new RegExp(esc(formatOldPrimary(5000))))).toBeInTheDocument();
    expect(screen.getByText("لا مبالغ مستحقة — دفترك صافٍ.")).toBeInTheDocument();
  });

  it("كل الزبائن مؤرشفين وبلا بحث: حالة «لا يوجد زبائن» لا «لا نتائج»", async () => {
    let doc = emptyDebtsDoc();
    doc = addCustomer(doc, "أحمد", "0944000001", NOW).doc;
    doc = addInvoice(doc, doc.customers[0]!.id, 5000, TODAY, {}, NOW).doc;
    doc = addPayment(doc, doc.customers[0]!.id, 5000, TODAY, NOW).doc;
    doc = archiveCustomer(doc, doc.customers[0]!.id, NOW);
    saveDebts(doc);
    await renderApproved();
    expect(screen.getByText("لا يوجد زبائن بعد — أضف أول زبون بالاسم ورقم الهاتف.")).toBeInTheDocument();
    expect(screen.queryByText("لا نتائج مطابقة — جرّب اسماً أو رقماً آخر.")).toBeNull();
  });

  it("المبالغ في الملخص والبطاقة وحدات nowrap واحدة", async () => {
    const { doc } = seedDoc();
    saveDebts(doc);
    await renderApproved();
    const amounts = screen.getAllByText(formatOldPrimary(22000));
    expect(amounts).toHaveLength(2);
    for (const a of amounts) expect(a.className).toContain("whitespace-nowrap");
  });
});
