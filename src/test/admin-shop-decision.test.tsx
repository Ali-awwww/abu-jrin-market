import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decidePendingShop } from "@/lib/market";
import { ShopDecisionButtons } from "@/routes/admin";

// محاكاة جدول shops في الذاكرة تطبّق مرشّحات eq فعلياً مثل PostgREST:
// التحديث لا يمسّ إلا الصفوف المطابقة لكل المرشّحات، و.select("id")
// ترجع الصفوف المعدّلة فعلاً. بهذا يثبت الاختبار أن غياب شرط
// status='pending' كان سيقلب دكاناً معتمداً إلى مرفوض.
type ShopRow = { id: string; status: string };
const db = vi.hoisted(() => ({
  shops: [] as { id: string; status: string }[],
  updateCalls: 0,
  failWith: null as string | null,
  gate: null as Promise<void> | null,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      update: (patch: Partial<ShopRow>) => {
        db.updateCalls += 1;
        const filters: [string, unknown][] = [];
        const builder = {
          eq: (column: string, value: unknown) => {
            filters.push([column, value]);
            return builder;
          },
          select: async () => {
            if (db.gate) await db.gate;
            if (db.failWith) return { data: null, error: { message: db.failWith } };
            if (table !== "shops") return { data: [], error: null };
            const matched = db.shops.filter((row) =>
              filters.every(([column, value]) => row[column as keyof ShopRow] === value),
            );
            for (const row of matched) Object.assign(row, patch);
            return { data: matched.map((row) => ({ id: row.id })), error: null };
          },
        };
        return builder;
      },
    }),
  } as unknown as SupabaseClient,
}));

const toastSuccess = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: {
    success: (...args: unknown[]) => toastSuccess(...args),
    error: (...args: unknown[]) => toastError(...args),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  db.shops = [{ id: "shop-1", status: "pending" }];
  db.updateCalls = 0;
  db.failWith = null;
  db.gate = null;
});

describe("decidePendingShop — حارس حالة pending", () => {
  it("الموافقة على دكان pending تنجح وتغيّر حالته", async () => {
    const res = await decidePendingShop("shop-1", "approved");
    expect(res.ok).toBe(true);
    expect(db.shops[0]!.status).toBe("approved");
  });

  it("الرفض لدكان pending ينجح ويغيّر حالته", async () => {
    const res = await decidePendingShop("shop-1", "rejected");
    expect(res.ok).toBe(true);
    expect(db.shops[0]!.status).toBe("rejected");
  });

  it("رفض دكان معتمد أصلاً (قائمة قديمة) لا يغيّر حالته ولا يدّعي النجاح", async () => {
    db.shops[0]!.status = "approved";
    const res = await decidePendingShop("shop-1", "rejected");
    expect(res.ok).toBe(false);
    expect(res.error).toBe("already-decided");
    expect(db.shops[0]!.status).toBe("approved");
  });

  it("الموافقة على دكان مرفوض أصلاً لا تغيّر حالته", async () => {
    db.shops[0]!.status = "rejected";
    const res = await decidePendingShop("shop-1", "approved");
    expect(res.ok).toBe(false);
    expect(res.error).toBe("already-decided");
    expect(db.shops[0]!.status).toBe("rejected");
  });

  it("قرار ثانٍ بعد قرار أول ناجح لا يقلب الحالة (سباق موافقة ثم رفض)", async () => {
    expect((await decidePendingShop("shop-1", "approved")).ok).toBe(true);
    const second = await decidePendingShop("shop-1", "rejected");
    expect(second.ok).toBe(false);
    expect(second.error).toBe("already-decided");
    expect(db.shops[0]!.status).toBe("approved");
  });

  it("خطأ الخادم يرجع not-ok ولا يغيّر الحالة", async () => {
    db.failWith = "row-level security";
    const res = await decidePendingShop("shop-1", "approved");
    expect(res.ok).toBe(false);
    expect(res.error).toBe("row-level security");
    expect(db.shops[0]!.status).toBe("pending");
  });
});

describe("ShopDecisionButtons — تعطيل الزرّين أثناء التنفيذ", () => {
  it("أثناء تنفيذ الموافقة يُعطَّل الزرّان معاً ولا ينطلق تحديث ثانٍ، ثم يُعاد تفعيلهما", async () => {
    let release!: () => void;
    db.gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onRefresh = vi.fn();
    render(<ShopDecisionButtons shopId="shop-1" onRefresh={onRefresh} />);
    const approve = screen.getByRole("button", { name: "موافقة" });
    const reject = screen.getByRole("button", { name: "رفض" });

    fireEvent.click(approve);
    await waitFor(() => expect(approve).toBeDisabled());
    expect(reject).toBeDisabled();

    fireEvent.click(reject);
    fireEvent.click(approve);
    expect(db.updateCalls).toBe(1);

    await act(async () => release());
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("تمت الموافقة على الدكان"));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(approve).not.toBeDisabled();
    expect(reject).not.toBeDisabled();
    expect(db.shops[0]!.status).toBe("approved");
  });

  it("حالة تغيّرت قبل القرار: رسالة صادقة وتحديث القائمة بلا نجاح كاذب", async () => {
    db.shops[0]!.status = "approved";
    const onRefresh = vi.fn();
    render(<ShopDecisionButtons shopId="shop-1" onRefresh={onRefresh} />);
    fireEvent.click(screen.getByRole("button", { name: "رفض" }));
    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith("تغيّرت حالة هذا الدكان قبل قرارك — حدّثنا القائمة"),
    );
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(db.shops[0]!.status).toBe("approved");
  });

  it("فشل التنفيذ: رسالة خطأ، إعادة تفعيل الزرّين، ولا تحديث قائمة", async () => {
    db.failWith = "offline";
    const onRefresh = vi.fn();
    render(<ShopDecisionButtons shopId="shop-1" onRefresh={onRefresh} />);
    const approve = screen.getByRole("button", { name: "موافقة" });
    const reject = screen.getByRole("button", { name: "رفض" });
    fireEvent.click(approve);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("تعذرت الموافقة"));
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(onRefresh).not.toHaveBeenCalled();
    expect(approve).not.toBeDisabled();
    expect(reject).not.toBeDisabled();
    expect(db.shops[0]!.status).toBe("pending");
  });
});
