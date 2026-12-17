import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchBar } from "@/components/market/SearchBar";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
}));

// وحدة Capacitor وهمية: start معلّقة حتى نتحكم بنتيجتها، وstop مسجّلة.
// المكوّن يستوردها ديناميكياً، فالـ mock يصلها كما يصل الحقيقية.
const cap = vi.hoisted(() => ({
  available: vi.fn(),
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
}));

vi.mock("@capacitor-community/speech-recognition", () => ({
  SpeechRecognition: cap,
}));

// تعرّف ويب وهمي كما في اختبار البديل: نسجّل start/stop ونطلق الأحداث يدوياً.
class FakeRecognition {
  static instances: FakeRecognition[] = [];
  lang = "";
  interimResults = false;
  maxAlternatives = 1;
  onresult: ((e: { results: { transcript: string }[][] }) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn();

  constructor() {
    FakeRecognition.instances.push(this);
  }
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  FakeRecognition.instances = [];
  vi.clearAllMocks();
  cap.available.mockResolvedValue({ available: true });
  cap.checkPermissions.mockResolvedValue({ speechRecognition: "granted" });
  cap.requestPermissions.mockResolvedValue({ speechRecognition: "granted" });
  cap.stop.mockResolvedValue(undefined);
});

afterEach(() => {
  delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
  delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
});

describe("SearchBar voice stops on unmount (v1.5.23)", () => {
  it("مسار الويب: مغادرة الشاشة أثناء الاستماع تستدعي rec.stop، وأحداث متأخرة لا تعيد البدء", () => {
    (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = FakeRecognition;
    const { unmount } = render(<SearchBar />);
    fireEvent.click(screen.getByRole("button", { name: "بحث صوتي" }));
    const rec = FakeRecognition.instances[0];
    if (!rec) throw new Error("لم يُنشأ التعرّف الصوتي الوهمي");
    expect(rec.start).toHaveBeenCalledTimes(1);
    expect(rec.stop).not.toHaveBeenCalled();

    unmount();
    expect(rec.stop).toHaveBeenCalledTimes(1);

    // نتيجة/خطأ يصلان بعد المغادرة: لا إعادة بدء بالبديل ولا انهيار.
    act(() => rec.onerror?.({ error: "language-not-supported" }));
    act(() => rec.onresult?.({ results: [[{ transcript: "بطاطا" }]] }));
    act(() => rec.onend?.());
    expect(rec.start).toHaveBeenCalledTimes(1);
  });

  it("مسار Capacitor: مغادرة الشاشة أثناء start المعلّق تستدعي SpeechRecognition.stop ورفضه المتأخر صامت", async () => {
    const pending = deferred<{ matches: string[] }>();
    cap.start.mockReturnValue(pending.promise);
    const { unmount } = render(<SearchBar />);
    fireEvent.click(screen.getByRole("button", { name: "بحث صوتي" }));
    await waitFor(() => expect(cap.start).toHaveBeenCalledTimes(1));
    expect(cap.stop).not.toHaveBeenCalled();

    unmount();
    expect(cap.stop).toHaveBeenCalledTimes(1);

    // الإيقاف قد يجعل start المعلّق يرفض: لا رسالة ولا setState بعد المغادرة.
    await act(async () => {
      pending.reject(new Error("stopped"));
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("مسار Capacitor: مغادرة الشاشة أثناء فحص الإذن تمنع بدء الاستماع أصلاً", async () => {
    const perm = deferred<{ speechRecognition: string }>();
    cap.checkPermissions.mockReturnValue(perm.promise);
    const { unmount } = render(<SearchBar />);
    fireEvent.click(screen.getByRole("button", { name: "بحث صوتي" }));
    await waitFor(() => expect(cap.checkPermissions).toHaveBeenCalledTimes(1));

    unmount();
    await act(async () => {
      perm.resolve({ speechRecognition: "granted" });
    });
    expect(cap.start).not.toHaveBeenCalled();
    expect(cap.stop).not.toHaveBeenCalled();
  });
});
