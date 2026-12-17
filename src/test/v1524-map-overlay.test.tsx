// اختبارات v1.5.24 — غطاء تحميل خريطة ماين كرافت لا يحجب الخريطة أبداً
// (مهمة كونان المراجع 2026-12-17): كان الغطاء المعتم لا يزول إلا بحدث
// load لطبقة البلاطات (كل البلاطات المرئية مستقرة)، فبلاطة واحدة معلّقة
// على شبكة بطيئة تحجب الدبابيس والحدود المرسومة أصلاً بلا حد.
// الآن: أول tileload أو مهلة قصيرة أو tileerror — أيها أول — يزيل الغطاء،
// وعند الفشل/المهلة يظهر تنبيه صغير غير حاجب، ووصول بلاطة بعده يزيله.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// محاكاة Leaflet: نسجّل معالجات أحداث طبقة البلاطات لنطلقها يدوياً،
// ونسجّل off/remove للتحقق من التنظيف عند فك المكوّن.
const leafletMock = vi.hoisted(() => {
  const handlers = new Map<string, () => void>();
  const off = vi.fn((type: string) => {
    handlers.delete(type);
  });
  const remove = vi.fn();
  const tileLayer = {
    on(type: string, fn: () => void) {
      handlers.set(type, fn);
      return tileLayer;
    },
    off,
    addTo() {
      return tileLayer;
    },
  };
  const group = { clearLayers: vi.fn(), addTo: () => group };
  const marker = { bindPopup: () => marker, addTo: vi.fn() };
  return {
    handlers,
    off,
    remove,
    api: {
      divIcon: (opts: unknown) => opts,
      latLngBounds: (bounds: unknown) => bounds,
      map: () => ({
        getPane: () => ({ style: {} }),
        on: vi.fn(),
        remove,
      }),
      tileLayer: () => tileLayer,
      control: { scale: () => ({ addTo: vi.fn() }) },
      rectangle: () => ({ addTo: vi.fn() }),
      layerGroup: () => group,
      marker: () => marker,
    },
  };
});

vi.mock("leaflet", () => ({ default: leafletMock.api }));
vi.mock("leaflet/dist/leaflet.css", () => ({}));

// حدود القرية والدوال المساعدة فقط — لا حاجة لعميل Supabase في هذا الاختبار.
vi.mock("@/lib/market", () => ({
  VILLAGE_CENTER: [36.0475, 37.4508],
  VILLAGE_BOUNDS: [
    [36.0395, 37.4398],
    [36.0555, 37.4618],
  ],
  isShopOpen: () => true,
  isShopTemporarilyClosed: () => false,
  tempClosedLabel: () => "",
  directionsLink: () => "https://example.invalid/directions",
  escapeHtml: (s: string) => s,
}));

import VillageMap, { TILE_OVERLAY_TIMEOUT_MS } from "@/components/market/VillageMap";

const OVERLAY = /جارِ تحميل خريطة ماين كرافت/;
const NOTICE = /لم تُحمَّل بلاطات الخريطة/;
const BADGE = /خريطة ماين كرافت · قرية أبو جرين/;
// المهلة المعلنة: 3.5 ثانية — بلاطة OSM الأولى تصل عادة خلال ثانية أو
// ثانيتين حتى على شبكة بطيئة، فلا وميض تنبيه لمجرد البطء، ولا حجب طويل.
const EXPECTED_TIMEOUT_MS = 3500;

function fireTileEvent(type: string) {
  const handler = leafletMock.handlers.get(type);
  act(() => {
    handler?.();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  leafletMock.handlers.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("v1.5.24 — map loading overlay never traps the map (Konan)", () => {
  it("exports the announced overlay timeout", () => {
    expect(TILE_OVERLAY_TIMEOUT_MS).toBe(EXPECTED_TIMEOUT_MS);
  });

  it("(a) no tile ever arrives: overlay lifts at the timeout and the non-blocking notice appears", () => {
    render(<VillageMap shops={[]} />);
    expect(screen.getByText(OVERLAY)).toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    // قبل المهلة بقليل: الغطاء ما زال — لا إخفاء مبكر.
    act(() => {
      vi.advanceTimersByTime(EXPECTED_TIMEOUT_MS - 1);
    });
    expect(screen.getByText(OVERLAY)).toBeInTheDocument();
    // عند المهلة: يزول الغطاء ويظهر التنبيه، والخريطة (شارتها) باقية.
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText(OVERLAY)).not.toBeInTheDocument();
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(screen.getByText(BADGE)).toBeInTheDocument();
  });

  it("(b) first tileload lifts the overlay immediately, long before the timeout, with no notice after it", () => {
    render(<VillageMap shops={[]} />);
    expect(screen.getByText(OVERLAY)).toBeInTheDocument();
    fireTileEvent("tileload");
    expect(screen.queryByText(OVERLAY)).not.toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    // انقضاء المهلة بعد نجاح التحميل لا يُظهر أي تنبيه.
    act(() => {
      vi.advanceTimersByTime(EXPECTED_TIMEOUT_MS * 2);
    });
    expect(screen.queryByText(OVERLAY)).not.toBeInTheDocument();
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
  });

  it("(c) tileerror lifts the overlay, keeps the map visible, and shows the notice", () => {
    render(<VillageMap shops={[]} />);
    fireTileEvent("tileerror");
    expect(screen.queryByText(OVERLAY)).not.toBeInTheDocument();
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(screen.getByText(BADGE)).toBeInTheDocument();
  });

  it("(d) a tile arriving after the timeout clears the notice", () => {
    render(<VillageMap shops={[]} />);
    act(() => {
      vi.advanceTimersByTime(EXPECTED_TIMEOUT_MS);
    });
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    fireTileEvent("tileload");
    expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    expect(screen.queryByText(OVERLAY)).not.toBeInTheDocument();
  });

  it("cleans up the timer and tile listeners on unmount (no setState after unmount)", () => {
    const { unmount } = render(<VillageMap shops={[]} />);
    const tileload = leafletMock.handlers.get("tileload");
    const tileerror = leafletMock.handlers.get("tileerror");
    unmount();
    expect(leafletMock.off).toHaveBeenCalledWith("tileload", tileload);
    expect(leafletMock.off).toHaveBeenCalledWith("tileerror", tileerror);
    expect(leafletMock.remove).toHaveBeenCalled();
    // المؤقّت نُظّف: تقدّم الوقت بعد الفك لا يرمي ولا يغيّر شيئاً.
    act(() => {
      vi.advanceTimersByTime(EXPECTED_TIMEOUT_MS * 2);
    });
  });

  it("version lock: package.json is 1.5.25 / versionCode 30", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf-8")) as {
      version: string;
      versionCode: number;
    };
    expect(pkg.version).toBe("1.5.25");
    expect(pkg.versionCode).toBe(30);
  });
});
