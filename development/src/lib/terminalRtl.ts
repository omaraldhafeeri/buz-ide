const ARABIC_RTL_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const STRONG_RTL_RE = /[\u0590-\u05FF\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const STRONG_LTR_RE = /[A-Za-z]/;

/**
 * Returns true when a terminal row contains Arabic/RTL script characters
 * that require native browser shaping and Unicode BiDi rendering.
 */
export function hasArabicText(line: string): boolean {
  return ARABIC_RTL_RE.test(line);
}

/**
 * Determines the base paragraph direction for a terminal line containing Arabic:
 * - Lines starting with a shell prompt or Latin identifier (e.g. `PS D:\test> echo مرحبا`)
 *   keep LTR base direction so the prompt stays on the left while Arabic phrases shape RTL.
 * - Lines whose first strong letter is Arabic (e.g. `برنامج حاسبة بلغة C` or
 *   `أدخل العملية (+, -, *, /): *`) use RTL base direction so words and punctuation flow naturally.
 */
export function detectTerminalLineDirection(line: string): "rtl" | "ltr" {
  for (const ch of line) {
    if (STRONG_RTL_RE.test(ch)) return "rtl";
    if (STRONG_LTR_RE.test(ch)) return "ltr";
  }
  return "rtl";
}
