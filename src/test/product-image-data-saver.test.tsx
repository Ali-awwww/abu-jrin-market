import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ProductImage } from "@/components/market/ProductImage";

beforeEach(() => {
  localStorage.clear();
  // وضع توفير البيانات مفعّل (نفس مفتاح lib/local).
  localStorage.setItem("abu-jrin-data-saver", "1");
});

describe("data-saver image button inside a card link (Konan defect 2026-12-16)", () => {
  it("shows the image in place without activating the parent card link", () => {
    // نفس بنية OfferMiniCard في الرئيسية: البطاقة كلها رابط، والصورة داخلها.
    const cardClick = vi.fn((e: React.MouseEvent) => e.preventDefault());
    render(
      <a href="/product/p-1" onClick={cardClick}>
        <ProductImage src="https://example.com/p.jpg" alt="منتج الاختبار" className="h-24 w-full" />
        <p>منتج الاختبار</p>
      </a>,
    );
    // قبل الضغط: لا صورة محمّلة، فقط زر العرض.
    expect(screen.queryByRole("img", { name: "منتج الاختبار" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /اضغط لعرض الصورة/ }));
    // بعد الضغط: الصورة ظهرت في البطاقة نفسها، ورابط البطاقة لم يُفعَّل
    // (المستخدم باقٍ في الرئيسية، لم ينتقل لصفحة المنتج).
    expect(screen.getByRole("img", { name: "منتج الاختبار" })).toBeInTheDocument();
    expect(cardClick).not.toHaveBeenCalled();
  });
});
