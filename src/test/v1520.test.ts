import { describe, expect, it } from "vitest";
import {
  addCustomer,
  addInvoice,
  addPayment,
  addPaymentToGroup,
  buildTimeline,
  emptyDebtsDoc,
  validateDebtsDoc,
  type DebtsDoc,
} from "@/lib/debts";

// v1.5.20 — عيب كونان: دفعة بتاريخ قبل فاتورتها كانت تُخصَّص لها
// فيظهر رصيد سالب في السجل. القاعدة: لا تُخصَّص دفعة إلا لفواتير
// تاريخها ≤ تاريخ الدفعة؛ ما تجاوز المستحق المؤهل بتاريخ الدفعة
// مرفوض، ووثيقة فيها تخصيص سابق لفاتورته غير صالحة.

const NOW = Date.UTC(2026, 11, 16, 12, 0, 0); // 2026-12-16

function customerWithInvoices(
  invoices: { amount: number; date: string }[],
  phone = "0944000001",
): { doc: DebtsDoc; customerId: string; invoiceIds: string[] } {
  let doc = emptyDebtsDoc();
  const added = addCustomer(doc, "زبون", phone, NOW);
  doc = added.doc;
  const invoiceIds: string[] = [];
  for (const inv of invoices) {
    const r = addInvoice(doc, added.customer.id, inv.amount, inv.date, {}, NOW);
    doc = r.doc;
    invoiceIds.push(r.invoice.id);
  }
  return { doc, customerId: added.customer.id, invoiceIds };
}

describe("v1.5.20 — payment dated before its invoice (Konan)", () => {
  it("Konan example literally: invoice 2026-12-10/100 + payment 2026-12-01/100 is rejected", () => {
    const { doc, customerId } = customerWithInvoices([{ amount: 100, date: "2026-12-10" }]);
    expect(() => addPayment(doc, customerId, 100, "2026-12-01", NOW)).toThrow(
      "تاريخ الدفعة قبل تاريخ الدين",
    );
  });

  it("payment on the invoice date itself is accepted", () => {
    const { doc, customerId, invoiceIds } = customerWithInvoices([
      { amount: 100, date: "2026-12-10" },
    ]);
    const { payment } = addPayment(doc, customerId, 100, "2026-12-10", NOW);
    expect(payment.allocations).toEqual([{ invoiceId: invoiceIds[0], amount: 100 }]);
  });

  it("partial backdated payment within the older eligible debt allocates to the older invoice only", () => {
    const { doc, customerId, invoiceIds } = customerWithInvoices([
      { amount: 100, date: "2026-12-01" },
      { amount: 100, date: "2026-12-10" },
    ]);
    const { doc: next, payment } = addPayment(doc, customerId, 100, "2026-12-05", NOW);
    expect(payment.allocations).toEqual([{ invoiceId: invoiceIds[0], amount: 100 }]);
    // لا رصيد سالب في السجل بعدها أبداً.
    for (const entry of buildTimeline(next, [customerId])) {
      expect(entry.balanceAfter).toBeGreaterThanOrEqual(0);
    }
  });

  it("backdated payment exceeding the eligible debt is rejected even within total outstanding", () => {
    const { doc, customerId } = customerWithInvoices([
      { amount: 100, date: "2026-12-01" },
      { amount: 100, date: "2026-12-10" },
    ]);
    expect(() => addPayment(doc, customerId, 150, "2026-12-05", NOW)).toThrow(
      "تاريخ الدفعة قبل تاريخ الدين",
    );
  });

  it("amount above total outstanding keeps the original message", () => {
    const { doc, customerId } = customerWithInvoices([{ amount: 100, date: "2026-12-01" }]);
    expect(() => addPayment(doc, customerId, 101, "2026-12-05", NOW)).toThrow(
      "المبلغ أكبر من المتبقي على الزبون",
    );
  });

  it("phone group: each member capped by eligible-at-date, valid cross-member split accepted", () => {
    // العضو الأول: قديم 10 (مؤهل) + لاحق 100 (غير مؤهل بتاريخ الدفعة).
    // العضو الثاني: 100 مؤهلة. دفعة 110 بتاريخ 2026-12-05 صالحة
    // فقط إن حُدّ الأول بـ10 وذهب الباقي للثاني.
    let { doc, customerId: first, invoiceIds: firstInvoices } = customerWithInvoices([
      { amount: 10, date: "2026-12-01" },
      { amount: 100, date: "2026-12-10" },
    ]);
    const secondAdded = addCustomer(doc, "زبون ثانٍ", "0944000001", NOW);
    doc = secondAdded.doc;
    const secondInvoice = addInvoice(doc, secondAdded.customer.id, 100, "2026-12-02", {}, NOW);
    doc = secondInvoice.doc;

    const { payments } = addPaymentToGroup(
      doc,
      [first, secondAdded.customer.id],
      110,
      "2026-12-05",
      NOW,
    );
    expect(payments).toHaveLength(2);
    expect(payments[0]!.customerId).toBe(first);
    expect(payments[0]!.allocations).toEqual([{ invoiceId: firstInvoices[0], amount: 10 }]);
    expect(payments[1]!.customerId).toBe(secondAdded.customer.id);
    expect(payments[1]!.allocations).toEqual([
      { invoiceId: secondInvoice.invoice.id, amount: 100 },
    ]);
  });

  it("phone group: total above group eligible-at-date is rejected", () => {
    let { doc, customerId: first } = customerWithInvoices([
      { amount: 50, date: "2026-12-01" },
    ]);
    const secondAdded = addCustomer(doc, "زبون ثانٍ", "0944000001", NOW);
    doc = secondAdded.doc;
    doc = addInvoice(doc, secondAdded.customer.id, 100, "2026-12-10", {}, NOW).doc;
    // المستحق الكلي 150 لكن المؤهل بتاريخ 2026-12-05 هو 50 فقط.
    expect(() =>
      addPaymentToGroup(doc, [first, secondAdded.customer.id], 80, "2026-12-05", NOW),
    ).toThrow("تاريخ الدفعة قبل تاريخ الدين");
  });

  it("validateDebtsDoc rejects a backup whose allocation predates its invoice", () => {
    const { doc, customerId, invoiceIds } = customerWithInvoices([
      { amount: 100, date: "2026-12-10" },
    ]);
    const bad: DebtsDoc = {
      ...doc,
      payments: [
        {
          id: "pay-1",
          customerId,
          amount: 100,
          date: "2026-12-01",
          createdAt: NOW,
          allocations: [{ invoiceId: invoiceIds[0]!, amount: 100 }],
        },
      ],
    };
    expect(() => validateDebtsDoc(bad)).toThrow("ملف النسخة الاحتياطية غير صالح");
  });

  it("validateDebtsDoc still accepts a valid doc", () => {
    const { doc, customerId } = customerWithInvoices([{ amount: 100, date: "2026-12-01" }]);
    const paid = addPayment(doc, customerId, 40, "2026-12-05", NOW).doc;
    expect(validateDebtsDoc(paid)).toEqual(paid);
  });
});
