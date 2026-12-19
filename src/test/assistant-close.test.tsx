import { describe, expect, it, vi, beforeAll, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { Assistant } from "@/components/Assistant";

// إغلاق لوحة المساعد أثناء التسجيل أو انتظار الرد (كونان): يجب أن
// يوقف الميكروفون، وألا يُرسل نص متعرَّف بعد الإغلاق، وألا يُنطق رد
// يصل واللوحة مغلقة.
const mockAskAssistant = vi.hoisted(() => vi.fn());
vi.mock("@/lib/assistant", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/assistant")>();
  return { ...actual, askAssistant: mockAskAssistant };
});
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform: () => false } }));

class FakeRecognition {
  static instances: FakeRecognition[] = [];
  lang = "";
  interimResults = false;
  maxAlternatives = 1;
  onstart: (() => void) | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onresult: ((event: any) => void) | null = null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onerror: ((event: any) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn(() => this.onstart?.());
  stop = vi.fn();
  constructor() {
    FakeRecognition.instances.push(this);
  }
}

const speak = vi.fn();
const cancel = vi.fn();

beforeAll(() => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (Element.prototype as any).scrollIntoView = vi.fn();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).SpeechRecognition = FakeRecognition;
  Object.defineProperty(window, "speechSynthesis", {
    value: { speak, cancel },
    configurable: true,
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (window as any).SpeechSynthesisUtterance = class {
    lang = "";
    constructor(public text: string) {}
  };
});

beforeEach(() => {
  FakeRecognition.instances = [];
  mockAskAssistant.mockReset();
  speak.mockClear();
  cancel.mockClear();
});

function openAssistant() {
  render(<Assistant />);
  fireEvent.click(screen.getByRole("button", { name: "المساعد الصوتي والنصي" }));
}

describe("Assistant close during recording / pending reply (كونان)", () => {
  it("closing while recording stops the microphone and a transcript arriving after close is not sent", () => {
    mockAskAssistant.mockResolvedValue({ reply: "رد", offers: [] });
    openAssistant();
    fireEvent.click(screen.getByTitle("تحدث بالصوت"));
    const recognition = FakeRecognition.instances[0]!;
    expect(recognition).toBeDefined();
    expect(recognition.start).toHaveBeenCalled();

    fireEvent.click(screen.getByTitle("إغلاق"));
    expect(recognition.stop).toHaveBeenCalled();

    // النص المتعرَّف يصل بعد الإغلاق (stop في الويب يسلّم نتيجة أخيرة):
    // لا إرسال تلقائياً واللوحة مغلقة.
    act(() => {
      recognition.onresult?.({ results: [[{ transcript: "بطاطا" }]] });
    });
    expect(mockAskAssistant).not.toHaveBeenCalled();
  });

  it("a reply arriving after the panel was closed is not spoken", async () => {
    let resolveReply: (value: { reply: string; offers: never[] }) => void = () => {};
    mockAskAssistant.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveReply = resolve;
        }),
    );
    openAssistant();
    fireEvent.change(screen.getByPlaceholderText(/اسأل المساعد/), {
      target: { value: "بطاطا" },
    });
    fireEvent.click(screen.getByTitle("إرسال"));
    expect(mockAskAssistant).toHaveBeenCalled();

    fireEvent.click(screen.getByTitle("إغلاق"));
    await act(async () => {
      resolveReply({ reply: "يوجد بطاطا", offers: [] });
    });
    expect(speak).not.toHaveBeenCalled();
  });

  it("a reply arriving while the panel is open is still spoken", async () => {
    mockAskAssistant.mockResolvedValue({ reply: "يوجد بطاطا", offers: [] });
    openAssistant();
    fireEvent.change(screen.getByPlaceholderText(/اسأل المساعد/), {
      target: { value: "بطاطا" },
    });
    fireEvent.click(screen.getByTitle("إرسال"));
    await screen.findByText("يوجد بطاطا");
    expect(speak).toHaveBeenCalled();
  });
});
