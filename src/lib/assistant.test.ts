import { describe, it, expect } from "vitest";
import { parseAssistantQuery } from "./assistant";

describe("parseAssistantQuery", () => {
  it("parses simple product query", () => {
    const res = parseAssistantQuery("شوفلي بطاطا");
    expect(res.product).toBe("بطاطا");
    expect(res.shop).toBeUndefined();
  });

  it("parses shop query", () => {
    const res = parseAssistantQuery("شو عند دكان أبو أحمد");
    expect(res.shop).toBe("أبو أحمد");
  });

  // Konan defect 2026-12-14: filler removal had no word boundaries,
  // so «في» was cut out of «فيتامين» leaving «تامين سي».
  it("removes fillers as whole words only (فيتامين stays intact)", () => {
    expect(parseAssistantQuery("بدي فيتامين سي").product).toBe("فيتامين سي");
    expect(parseAssistantQuery("فيتامين سي").product).toBe("فيتامين سي");
    expect(parseAssistantQuery("هل فيه فيتامين").product).toBe("فيتامين");
    // The filler itself, as a whole word, is still removed.
    expect(parseAssistantQuery("في بطاطا").product).toBe("بطاطا");
    expect(parseAssistantQuery("شوف لي فيتامين د").product).toBe("فيتامين د");
  });
});
