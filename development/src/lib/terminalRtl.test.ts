import { describe, expect, it } from "vitest";
import { detectTerminalLineDirection, hasArabicText } from "./terminalRtl";

describe("terminalRtl", () => {
  it("detects Arabic lines and ignores pure ASCII lines", () => {
    expect(hasArabicText("=========================")).toBe(false);
    expect(hasArabicText("PS D:\\test code> gcc calculator.c")).toBe(false);
    expect(hasArabicText("   برنامج حاسبة بلغة C    ")).toBe(true);
    expect(hasArabicText("أدخل العملية التي تريدها (+, -, *, /): *")).toBe(true);
    expect(hasArabicText("النتيجة: 12.00 * 12.00 = 144.00")).toBe(true);
  });

  it("uses RTL base direction for Arabic output and LTR for shell prompts", () => {
    expect(detectTerminalLineDirection("   برنامج حاسبة بلغة C    ")).toBe("rtl");
    expect(detectTerminalLineDirection("أدخل الرقم الأول: 12")).toBe("rtl");
    expect(detectTerminalLineDirection("النتيجة: 12.00 * 12.00 = 144.00")).toBe("rtl");
    expect(detectTerminalLineDirection("PS D:\\test code> echo مرحبا")).toBe("ltr");
  });
});
