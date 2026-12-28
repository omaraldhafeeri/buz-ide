import { describe, expect, it } from "vitest";
import {
  applyHashlineEdits,
  computeLineHash,
  formatHashlinedContent,
} from "./hashline";

describe("Hashline engine (hash-anchored surgical editing)", () => {
  it("computes deterministic 2-hex hashes and ignores trailing CR", () => {
    const h1 = computeLineHash("int main() {");
    const h2 = computeLineHash("int main() {\r");
    expect(h1).toMatch(/^[0-9a-f]{2}$/);
    expect(h1).toBe(h2);
    expect(h1).not.toBe(computeLineHash("int main() {}"));
  });

  it("formats hash-anchored slices for read_file output", () => {
    const out = formatHashlinedContent("alpha\nbeta\ngamma\n");
    const lines = out.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(`   1:${computeLineHash("alpha")} | alpha`);
    expect(lines[1]).toBe(`   2:${computeLineHash("beta")} | beta`);
    expect(lines[2]).toBe(`   3:${computeLineHash("gamma")} | gamma`);
  });

  it("applies multi-op edits bottom-to-top without line drift", () => {
    const src = "line one\nline two\nline three\nline four\n";
    const h1 = computeLineHash("line one");
    const h2 = computeLineHash("line two");
    const h4 = computeLineHash("line four");

    const updated = applyHashlineEdits(src, [
      { op: "replace", start_anchor: `2:${h2}`, content: "LINE TWO UPDATED" },
      { op: "insert_after", start_anchor: `4:${h4}`, content: "line five" },
      { op: "insert_before", start_anchor: `1:${h1}`, content: "// header" },
    ]);

    expect(updated).toBe(
      "// header\nline one\nLINE TWO UPDATED\nline three\nline four\nline five\n"
    );
  });

  it("rejects stale hash atomically without mutating file", () => {
    const src = "alpha\nbeta\ngamma\n";
    const wrongHash = computeLineHash("beta") === "ff" ? "00" : "ff";
    expect(() =>
      applyHashlineEdits(src, [
        { op: "replace", start_anchor: `2:${wrongHash}`, content: "BETA" },
      ])
    ).toThrow(/Hash mismatch at line 2/);
  });

  it("preserves CRLF endings and rejects overlapping edit ranges", () => {
    const src = "a\r\nb\r\nc\r\nd\r\n";
    const hb = computeLineHash("b");
    const hc = computeLineHash("c");

    const deleted = applyHashlineEdits(src, [
      { op: "delete", start_anchor: `2:${hb}`, end_anchor: `3:${hc}` },
    ]);
    expect(deleted).toBe("a\r\nd\r\n");

    expect(() =>
      applyHashlineEdits(src, [
        { op: "replace", start_anchor: `2:${hb}`, end_anchor: `3:${hc}`, content: "x" },
        { op: "delete", start_anchor: `3:${hc}` },
      ])
    ).toThrow(/Overlapping hashline_edit ranges/);
  });
});
