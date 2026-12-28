export type HashlineOpKind =
  | "replace"
  | "insert_after"
  | "insert_before"
  | "delete";

export interface HashlineEditOp {
  op: HashlineOpKind;
  start_anchor: string;
  end_anchor?: string | null;
  content?: string | null;
}

/**
 * Deterministic 2-hex-character line content hash (FNV-1a folded to 8 bits).
 * Byte-for-byte identical to `compute_line_hash` in `src-tauri/src/hashline.rs`.
 */
export function computeLineHash(line: string): string {
  const clean = line.endsWith("\r") ? line.slice(0, -1) : line;
  const bytes = new TextEncoder().encode(clean);
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  const folded = ((hash >>> 24) ^ (hash >>> 16) ^ (hash >>> 8) ^ hash) & 0xff;
  return folded.toString(16).padStart(2, "0");
}

/**
 * Formats file text with `line:hash | content` anchors.
 */
export function formatHashlinedContent(
  content: string,
  startLine = 1,
  endLine?: number
): string {
  const norm = content.replace(/\r\n/g, "\n");
  if (!norm) return "";
  const lines = norm.endsWith("\n") ? norm.slice(0, -1).split("\n") : norm.split("\n");
  const startIdx = Math.max(0, Math.min(lines.length, startLine - 1));
  const endIdx = Math.max(
    startIdx,
    Math.min(lines.length, endLine ?? lines.length)
  );
  const out: string[] = [];
  for (let i = startIdx; i < endIdx; i++) {
    const lineNo = String(i + 1).padStart(4, " ");
    out.push(`${lineNo}:${computeLineHash(lines[i])} | ${lines[i]}`);
  }
  return out.join("\n");
}

function parseAnchor(raw: string): { lineNo: number; hash: string } {
  const trimmed = raw.trim();
  const colonIdx = trimmed.indexOf(":");
  if (colonIdx <= 0) {
    throw new Error(
      `Invalid hashline anchor '${raw}'. Expected '<line>:<2-hex-hash>' (e.g. '12:a4').`
    );
  }
  const lineNo = Number(trimmed.slice(0, colonIdx).trim());
  const hash = trimmed.slice(colonIdx + 1).trim().toLowerCase();
  if (!Number.isInteger(lineNo) || lineNo < 1) {
    throw new Error(`Invalid line number in anchor '${raw}'.`);
  }
  if (!/^[0-9a-f]{2}$/.test(hash)) {
    throw new Error(`Invalid 2-hex hash in anchor '${raw}'.`);
  }
  return { lineNo, hash };
}

/**
 * Atomically verifies every `line:hash` anchor and applies edits bottom-to-top.
 */
export function applyHashlineEdits(
  original: string,
  ops: HashlineEditOp[]
): string {
  if (!ops.length) {
    throw new Error("hashline_edit requires at least one edit operation.");
  }
  const usesCrlf = original.includes("\r\n");
  const hadTrailingNewline = original.endsWith("\n");
  const norm = original.replace(/\r\n/g, "\n");
  const lines = norm
    ? (norm.endsWith("\n") ? norm.slice(0, -1) : norm).split("\n")
    : [];

  if (!lines.length) {
    throw new Error("Cannot apply hashline_edit to an empty file.");
  }

  const validated = ops.map((op) => {
    const start = parseAnchor(op.start_anchor);
    if (start.lineNo > lines.length) {
      throw new Error(
        `Anchor '${op.start_anchor}' is out of bounds (file has ${lines.length} lines).`
      );
    }
    const actualStart = computeLineHash(lines[start.lineNo - 1]);
    if (actualStart !== start.hash) {
      throw new Error(
        `Hash mismatch at line ${start.lineNo}: expected '${start.lineNo}:${start.hash}', actual '${start.lineNo}:${actualStart}'.`
      );
    }

    let endLineNo = start.lineNo;
    if (op.end_anchor && op.end_anchor.trim()) {
      const end = parseAnchor(op.end_anchor);
      if (end.lineNo < start.lineNo || end.lineNo > lines.length) {
        throw new Error(`Invalid end_anchor '${op.end_anchor}'.`);
      }
      const actualEnd = computeLineHash(lines[end.lineNo - 1]);
      if (actualEnd !== end.hash) {
        throw new Error(
          `Hash mismatch at end line ${end.lineNo}: expected '${end.lineNo}:${end.hash}', actual '${end.lineNo}:${actualEnd}'.`
        );
      }
      endLineNo = end.lineNo;
    }

    let newLines: string[] = [];
    if (op.op !== "delete") {
      if (op.content === undefined || op.content === null) {
        throw new Error(`hashline_edit op '${op.op}' requires 'content'.`);
      }
      const normContent = op.content.replace(/\r\n/g, "\n");
      const trimmed = normContent.endsWith("\n")
        ? normContent.slice(0, -1)
        : normContent;
      newLines = op.content === "" ? [] : trimmed.split("\n");
    }

    return {
      op: op.op,
      startIdx: start.lineNo - 1,
      endIdx: endLineNo - 1,
      newLines,
    };
  });

  // Check overlapping ranges
  const asc = [...validated].sort((a, b) => a.startIdx - b.startIdx);
  for (let i = 1; i < asc.length; i++) {
    if (asc[i].startIdx <= asc[i - 1].endIdx) {
      throw new Error(
        `Overlapping hashline_edit ranges: lines ${asc[i - 1].startIdx + 1}-${asc[i - 1].endIdx + 1} and ${asc[i].startIdx + 1}-${asc[i].endIdx + 1}.`
      );
    }
  }

  // Apply bottom-to-top
  const desc = [...validated].sort((a, b) => b.startIdx - a.startIdx);
  for (const item of desc) {
    if (item.op === "replace") {
      lines.splice(item.startIdx, item.endIdx - item.startIdx + 1, ...item.newLines);
    } else if (item.op === "delete") {
      lines.splice(item.startIdx, item.endIdx - item.startIdx + 1);
    } else if (item.op === "insert_after") {
      lines.splice(item.endIdx + 1, 0, ...item.newLines);
    } else if (item.op === "insert_before") {
      lines.splice(item.startIdx, 0, ...item.newLines);
    }
  }

  const joined = lines.join("\n");
  const withNl = hadTrailingNewline && joined ? `${joined}\n` : joined;
  return usesCrlf ? withNl.replace(/\n/g, "\r\n") : withNl;
}
