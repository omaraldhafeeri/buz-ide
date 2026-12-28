use serde::Deserialize;

/// Computes a deterministic 2-hex-character content hash for a single line.
/// Uses FNV-1a folded to 8 bits (identical to the TypeScript implementation in `src/lib/hashline.ts`).
pub fn compute_line_hash(line: &str) -> String {
    let clean = line.strip_suffix('\r').unwrap_or(line);
    let mut hash: u32 = 2166136261;
    for b in clean.as_bytes() {
        hash ^= *b as u32;
        hash = hash.wrapping_mul(16777619);
    }
    let folded = ((hash >> 24) ^ (hash >> 16) ^ (hash >> 8) ^ hash) & 0xff;
    format!("{:02x}", folded)
}

/// Formats a 0-based `[start_idx..end_idx]` slice of lines with `line:hash | content` anchors.
pub fn format_hashlined_slice(lines: &[&str], start_idx: usize, end_idx: usize) -> String {
    let mut out = String::new();
    for (offset, line) in lines[start_idx..end_idx].iter().enumerate() {
        let line_no = start_idx + offset + 1;
        let tag = compute_line_hash(line);
        out.push_str(&format!("{:>4}:{} | {}\n", line_no, tag, line));
    }
    out
}

#[derive(Debug, Clone, Deserialize)]
pub struct HashlineEditOp {
    /// Operation: "replace", "insert_after", "insert_before", or "delete"
    pub op: String,
    /// Anchor in "<line>:<2-hex-hash>" format, e.g. "12:a4"
    pub start_anchor: String,
    /// Optional inclusive end anchor for multi-line replace/delete, e.g. "15:0f"
    #[serde(default)]
    pub end_anchor: Option<String>,
    /// Replacement or inserted text (may contain newlines)
    #[serde(default)]
    pub content: Option<String>,
}

fn parse_anchor(raw: &str) -> Result<(usize, String), String> {
    let trimmed = raw.trim();
    let (line_str, hash_str) = trimmed.split_once(':').ok_or_else(|| {
        format!(
            "Invalid hashline anchor '{}'. Expected '<line>:<2-hex-hash>' (e.g. '12:a4').",
            raw
        )
    })?;
    let line_no: usize = line_str.trim().parse().map_err(|_| {
        format!(
            "Invalid line number in anchor '{}'. Line numbers are 1-based positive integers.",
            raw
        )
    })?;
    if line_no == 0 {
        return Err(format!(
            "Invalid line number 0 in anchor '{}'. Line numbers start at 1.",
            raw
        ));
    }
    let hash = hash_str.trim().to_ascii_lowercase();
    if hash.len() != 2 || !hash.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(format!(
            "Invalid 2-hex hash in anchor '{}'. Expected two hex characters (e.g. 'a4').",
            raw
        ));
    }
    Ok((line_no, hash))
}

#[derive(Debug, Clone)]
struct ValidatedOp {
    op: String,
    start_idx: usize,
    end_idx: usize,
    new_lines: Vec<String>,
}

/// Atomically verifies every `line:hash` anchor against `original` and applies all edits
/// in reverse line order (bottom-to-top) so line indices never drift within a batch.
pub fn apply_hashline_edits(original: &str, ops: &[HashlineEditOp]) -> Result<String, String> {
    if ops.is_empty() {
        return Err("hashline_edit requires at least one edit operation.".into());
    }

    let uses_crlf = original.contains("\r\n");
    let had_trailing_newline = original.ends_with('\n');
    let norm = original.replace("\r\n", "\n");

    let mut lines: Vec<String> = if norm.is_empty() {
        Vec::new()
    } else {
        norm.lines().map(|l| l.to_string()).collect()
    };

    if lines.is_empty() {
        return Err(
            "Cannot apply hashline_edit to an empty file. Use propose_edit to write initial content."
                .into(),
        );
    }

    let mut validated: Vec<ValidatedOp> = Vec::with_capacity(ops.len());

    for raw_op in ops {
        let op_kind = raw_op.op.trim().to_ascii_lowercase();
        if !matches!(
            op_kind.as_str(),
            "replace" | "delete" | "insert_after" | "insert_before"
        ) {
            return Err(format!(
                "Unsupported hashline_edit op '{}'. Use 'replace', 'insert_after', 'insert_before', or 'delete'.",
                raw_op.op
            ));
        }

        let (start_line, start_hash) = parse_anchor(&raw_op.start_anchor)?;
        if start_line > lines.len() {
            return Err(format!(
                "Anchor '{}' is out of bounds (file has {} lines).",
                raw_op.start_anchor,
                lines.len()
            ));
        }
        let actual_start_hash = compute_line_hash(&lines[start_line - 1]);
        if actual_start_hash != start_hash {
            return Err(format!(
                "Hash mismatch at line {}: expected '{}:{}', actual '{}:{}' (\"{}\"). Re-read the file with read_file to get fresh anchors.",
                start_line,
                start_line,
                start_hash,
                start_line,
                actual_start_hash,
                lines[start_line - 1].chars().take(80).collect::<String>()
            ));
        }

        let end_line = if let Some(ref end_raw) = raw_op.end_anchor {
            if end_raw.trim().is_empty() {
                start_line
            } else {
                let (el, eh) = parse_anchor(end_raw)?;
                if el < start_line {
                    return Err(format!(
                        "end_anchor '{}' cannot precede start_anchor '{}'.",
                        end_raw, raw_op.start_anchor
                    ));
                }
                if el > lines.len() {
                    return Err(format!(
                        "end_anchor '{}' is out of bounds (file has {} lines).",
                        end_raw,
                        lines.len()
                    ));
                }
                let actual_end_hash = compute_line_hash(&lines[el - 1]);
                if actual_end_hash != eh {
                    return Err(format!(
                        "Hash mismatch at end line {}: expected '{}:{}', actual '{}:{}' (\"{}\"). Re-read the file with read_file to get fresh anchors.",
                        el,
                        el,
                        eh,
                        el,
                        actual_end_hash,
                        lines[el - 1].chars().take(80).collect::<String>()
                    ));
                }
                el
            }
        } else {
            start_line
        };

        let new_lines: Vec<String> = match op_kind.as_str() {
            "delete" => Vec::new(),
            _ => {
                let raw_content = raw_op.content.as_deref().ok_or_else(|| {
                    format!("hashline_edit op '{}' requires 'content'.", op_kind)
                })?;
                let norm_content = raw_content.replace("\r\n", "\n");
                let trimmed_end = norm_content.strip_suffix('\n').unwrap_or(&norm_content);
                if trimmed_end.is_empty() && raw_content.is_empty() {
                    Vec::new()
                } else {
                    trimmed_end.split('\n').map(|s| s.to_string()).collect()
                }
            }
        };

        validated.push(ValidatedOp {
            op: op_kind,
            start_idx: start_line - 1,
            end_idx: end_line - 1,
            new_lines,
        });
    }

    // Check for overlapping ranges on sorted ascending copy
    let mut by_start = validated.clone();
    by_start.sort_by_key(|v| (v.start_idx, v.end_idx));
    for pair in by_start.windows(2) {
        let prev = &pair[0];
        let next = &pair[1];
        if next.start_idx <= prev.end_idx {
            return Err(format!(
                "Overlapping hashline_edit ranges: lines {}-{} and {}-{}. Combine them into one edit.",
                prev.start_idx + 1,
                prev.end_idx + 1,
                next.start_idx + 1,
                next.end_idx + 1
            ));
        }
    }

    // Apply bottom-to-top so indices above remain valid
    validated.sort_by_key(|a| std::cmp::Reverse(a.start_idx));
    for item in validated {
        match item.op.as_str() {
            "replace" => {
                lines.splice(item.start_idx..=item.end_idx, item.new_lines);
            }
            "delete" => {
                lines.drain(item.start_idx..=item.end_idx);
            }
            "insert_after" => {
                let insert_pos = (item.end_idx + 1).min(lines.len());
                lines.splice(insert_pos..insert_pos, item.new_lines);
            }
            "insert_before" => {
                lines.splice(item.start_idx..item.start_idx, item.new_lines);
            }
            _ => {}
        }
    }

    let joined = lines.join("\n");
    let with_nl = if had_trailing_newline && !joined.is_empty() {
        format!("{joined}\n")
    } else {
        joined
    };

    if uses_crlf {
        Ok(with_nl.replace('\n', "\r\n"))
    } else {
        Ok(with_nl)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_stable_two_char_hex_hash() {
        let h1 = compute_line_hash("int main() {");
        let h2 = compute_line_hash("int main() {\r");
        assert_eq!(h1.len(), 2);
        assert_eq!(h1, h2);
        assert_ne!(h1, compute_line_hash("int main() {}"));
    }

    #[test]
    fn applies_multi_op_hashline_edits_atomically() {
        let src = "line one\nline two\nline three\nline four\n";
        let h1 = compute_line_hash("line one");
        let h2 = compute_line_hash("line two");
        let h4 = compute_line_hash("line four");

        let edited = apply_hashline_edits(
            src,
            &[
                HashlineEditOp {
                    op: "replace".into(),
                    start_anchor: format!("2:{h2}"),
                    end_anchor: None,
                    content: Some("LINE TWO UPDATED".into()),
                },
                HashlineEditOp {
                    op: "insert_after".into(),
                    start_anchor: format!("4:{h4}"),
                    end_anchor: None,
                    content: Some("line five".into()),
                },
                HashlineEditOp {
                    op: "insert_before".into(),
                    start_anchor: format!("1:{h1}"),
                    end_anchor: None,
                    content: Some("// header".into()),
                },
            ],
        )
        .expect("edits should apply");

        assert_eq!(
            edited,
            "// header\nline one\nLINE TWO UPDATED\nline three\nline four\nline five\n"
        );
    }

    #[test]
    fn rejects_stale_hash_without_mutating() {
        let src = "alpha\nbeta\ngamma\n";
        let err = apply_hashline_edits(
            src,
            &[HashlineEditOp {
                op: "replace".into(),
                start_anchor: "2:ff".into(),
                end_anchor: None,
                content: Some("BETA".into()),
            }],
        )
        .unwrap_err();
        assert!(err.contains("Hash mismatch at line 2"));
    }

    #[test]
    fn preserves_crlf_and_range_delete() {
        let src = "a\r\nb\r\nc\r\nd\r\n";
        let hb = compute_line_hash("b");
        let hc = compute_line_hash("c");
        let edited = apply_hashline_edits(
            src,
            &[HashlineEditOp {
                op: "delete".into(),
                start_anchor: format!("2:{hb}"),
                end_anchor: Some(format!("3:{hc}")),
                content: None,
            }],
        )
        .expect("range delete should work");
        assert_eq!(edited, "a\r\nd\r\n");
    }
}
