use serde::Serialize;
use similar::{ChangeTag, TextDiff};

const MAX_DIFF_LINES: usize = 120;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffSummary {
    pub file_name: String,
    pub has_changes: bool,
    pub added_lines: usize,
    pub removed_lines: usize,
    pub unified_diff: String,
    pub truncated: bool,
}

/// Computes a token-efficient unified diff between `old_text` and `new_text`.
pub fn compute_unified_diff(file_name: &str, old_text: &str, new_text: &str) -> DiffSummary {
    if old_text == new_text {
        return DiffSummary {
            file_name: file_name.to_string(),
            has_changes: false,
            added_lines: 0,
            removed_lines: 0,
            unified_diff: String::new(),
            truncated: false,
        };
    }

    let diff = TextDiff::from_lines(old_text, new_text);
    let mut added_lines = 0usize;
    let mut removed_lines = 0usize;
    let mut output_lines = Vec::new();
    let mut truncated = false;

    for group in diff.grouped_ops(2) {
        if output_lines.len() >= MAX_DIFF_LINES {
            truncated = true;
            break;
        }
        output_lines.push(format!("@@ {} @@", file_name));
        for op in group {
            for change in diff.iter_changes(&op) {
                let sign = match change.tag() {
                    ChangeTag::Delete => {
                        removed_lines += 1;
                        '-'
                    }
                    ChangeTag::Insert => {
                        added_lines += 1;
                        '+'
                    }
                    ChangeTag::Equal => ' ',
                };
                if output_lines.len() < MAX_DIFF_LINES {
                    let line = change.value().trim_end_matches(&['\r', '\n'][..]);
                    output_lines.push(format!("{sign}{line}"));
                } else {
                    truncated = true;
                }
            }
        }
    }

    DiffSummary {
        file_name: file_name.to_string(),
        has_changes: added_lines > 0 || removed_lines > 0,
        added_lines,
        removed_lines,
        unified_diff: output_lines.join("\n"),
        truncated,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_no_changes_when_content_identical() {
        let summary = compute_unified_diff("main.py", "print('hi')\n", "print('hi')\n");
        assert!(!summary.has_changes);
        assert_eq!(summary.added_lines, 0);
        assert_eq!(summary.removed_lines, 0);
        assert!(summary.unified_diff.is_empty());
    }

    #[test]
    fn computes_added_and_removed_lines_cleanly() {
        let old = "fn main() {\n    let x = 1;\n}\n";
        let new = "fn main() {\n    let x = 2;\n    println!(\"{x}\");\n}\n";
        let summary = compute_unified_diff("main.rs", old, new);

        assert!(summary.has_changes);
        assert_eq!(summary.removed_lines, 1);
        assert_eq!(summary.added_lines, 2);
        assert!(summary.unified_diff.contains("-    let x = 1;"));
        assert!(summary.unified_diff.contains("+    let x = 2;"));
        assert!(summary.unified_diff.contains("+    println!(\"{x}\");"));
    }
}
