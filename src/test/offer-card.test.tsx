import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { OfferCard } from "@/components/market/OfferCard";
import type { Offer } from "@/lib/market";

// OfferCard يرسم روابط TanStack Router؛ نستبدل Link بوسم a عادي
// لأن الاختبار هنا عن رابط tel: لا عن التوجيه.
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

const shop = {
  id: "s-1",
  owner_id: null,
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

const offer = (phone: string): Offer & { photoSrc?: string | null } => ({
  id: "p-1",
  shop_id: "s-1",
  name: "بطاطا",
  category: "خضار",
  description: null,
  unit: "كغ",
  price_syp: 7000,
  price_usd: 0,
  stock: 5,
  photo_url: null,
  visible: true,
  photoSrc: null,
  shop: { ...shop, phone },
});

describe("OfferCard tel: link", () => {
  it("a local-format shop number becomes an international tel: link", () => {
    render(<OfferCard offer={offer("0944000001")} distance={null} />);
    const link = screen.getByRole("link", { name: /اتصل بالدكان/ });
    expect(link).toHaveAttribute("href", "tel:+963944000001");
    // مهلة أطول من الافتراضي (5ث): أول رسم في الملف يأخذ ~2ث حتى دون حمل،
    // ويتجاوز 5ث عند تشغيل الملفات بالتوازي على جهاز مثقل — الفشل كان مهلة فقط لا تأكيداً.
  }, 15000);

  it("an already-international number stays unchanged in tel:", () => {
    render(<OfferCard offer={offer("963944000001")} distance={null} />);
    const link = screen.getByRole("link", { name: /اتصل بالدكان/ });
    expect(link).toHaveAttribute("href", "tel:+963944000001");
  });

  it("shows the cash-on-delivery-only safety warning", () => {
    render(<OfferCard offer={offer("0944000001")} distance={null} />);
    expect(
      screen.getByText("ادفع نقداً عند الاستلام فقط — لا تحوّل أي مبلغ مقدماً لأي سبب"),
    ).toBeInTheDocument();
  });
});
