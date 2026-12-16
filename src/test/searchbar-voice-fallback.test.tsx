import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchBar } from "@/components/market/SearchBar";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
}));

// تعرّف صوتي وهمي: نسجّل كل start واللغة الحالية، ونطلق الأحداث يدوياً
// كما يفعل المتصفح (onerror ثم onend لكل جلسة).
class FakeRecognition {
  static instances: FakeRecognition[] = [];
  static failOnStartCall = 0; // رقم استدعاء start الذي يرمي خطأ (0 = لا فشل)
  lang = "";
  interimResults = false;
  maxAlternatives = 1;
  onresult: ((e: { results: { transcript: string }[][] }) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn(() => {
    if (FakeRecognition.failOnStartCall === this.start.mock.calls.length) {
      throw new Error("InvalidStateError");
    }
  });
  stop = vi.fn();

  constructor() {
    FakeRecognition.instances.push(this);
  }
}

const UNSUPPORTED = "البحث الصوتي غير مدعوم بهذه اللغة في هذا المتصفح — اكتب البحث";

function startVoice() {
  render(<SearchBar />);
  const button = screen.getByRole("button", { name: "بحث صوتي" });
  fireEvent.click(button);
  const rec = FakeRecognition.instances[0];
  if (!rec) throw new Error("لم يُنشأ التعرّف الصوتي الوهمي");
  return { button, rec };
}

beforeEach(() => {
  FakeRecognition.instances = [];
  FakeRecognition.failOnStartCall = 0;
  (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = FakeRecognition;
});

afterEach(() => {
  delete (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition;
});

describe("SearchBar voice language fallback", () => {
  it("رفض اللغتين ينتهي برسالة واحدة دون إعادة بدء ثالثة، والزر معطّل أثناء البديل", () => {
    const { button, rec } = startVoice();
    expect(rec.lang).toBe("ar-SY");
    expect(rec.start).toHaveBeenCalledTimes(1);
    expect(button).toBeDisabled();

    // رُفضت ar-SY: بديل واحد ar-SA، وحالة الاستماع تعود مفعّلة.
    act(() => rec.onerror?.({ error: "language-not-supported" }));
    expect(rec.lang).toBe("ar-SA");
    expect(rec.start).toHaveBeenCalledTimes(2);
    expect(button).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("جارٍ الاستماع… تحدث الآن");

    // onend القديم للجلسة الأولى لا يُطفئ الاستماع البديل.
    act(() => rec.onend?.());
    expect(button).toBeDisabled();

    // رُفضت ar-SA أيضاً: لا إعادة بدء ثالثة، رسالة واحدة، والزر يعود مفعّلاً.
    act(() => rec.onerror?.({ error: "language-not-supported" }));
    expect(rec.start).toHaveBeenCalledTimes(2);
    expect(button).not.toBeDisabled();
    expect(screen.getAllByText(UNSUPPORTED)).toHaveLength(1);

    act(() => rec.onend?.());
    expect(rec.start).toHaveBeenCalledTimes(2);
    expect(screen.getAllByText(UNSUPPORTED)).toHaveLength(1);
    expect(button).not.toBeDisabled();
  });

  it("فشل إعادة بدء البديل نفسه ينتهي بالرسالة نفسها دون محاولة أخرى", () => {
    FakeRecognition.failOnStartCall = 2;
    const { button, rec } = startVoice();

    act(() => rec.onerror?.({ error: "language-not-supported" }));
    expect(rec.start).toHaveBeenCalledTimes(2);
    expect(button).not.toBeDisabled();
    expect(screen.getAllByText(UNSUPPORTED)).toHaveLength(1);
  });
});
