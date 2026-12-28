import React, { useMemo, useState } from "react";
import { Check, Copy } from "lucide-react";
import { detectTextDirection, normalizeArabicDisplay } from "@/lib/llm";
import { formatLanguageLabel, highlightCodeTokens } from "@/lib/codeHighlight";
import { stripAndExtractMentorActions } from "@/lib/mentorActions";

interface MarkdownMessageProps {
  content: string;
  isStreaming?: boolean;
  defaultDir?: "ltr" | "rtl";
}

type Block =
  | { type: "code"; language: string; code: string }
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: { num: string; text: string }[] }
  | { type: "quote"; lines: string[] }
  | { type: "paragraph"; lines: string[] };

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // 1. Fenced code block (supports unclosed fence while streaming)
    const fenceMatch = line.match(/^\s*```([a-zA-Z0-9_+#.-]*)\s*$/);
    if (fenceMatch) {
      const language = fenceMatch[1] || "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && /^\s*```\s*$/.test(lines[i])) {
        i++;
      }
      blocks.push({ type: "code", language, code: codeLines.join("\n") });
      continue;
    }

    // Skip blank lines
    if (!line.trim()) {
      i++;
      continue;
    }

    // 2. Headings (#, ##, ###)
    const headingMatch = line.match(/^\s*(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1].length) as 1 | 2 | 3;
      blocks.push({ type: "heading", level, text: headingMatch[2].trim() });
      i++;
      continue;
    }

    // 3. Blockquote
    if (/^\s*>\s?/.test(line)) {
      const qLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        qLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      blocks.push({ type: "quote", lines: qLines });
      continue;
    }

    // 4. Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
        i++;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    // 5. Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: { num: string; text: string }[] = [];
      while (i < lines.length) {
        const m = lines[i].match(/^\s*(\d+)[.)]\s+(.+)$/);
        if (!m) break;
        items.push({ num: m[1], text: m[2] });
        i++;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    // 6. Paragraph
    const pLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*```/.test(lines[i]) &&
      !/^\s*#{1,3}\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i])
    ) {
      pLines.push(lines[i]);
      i++;
    }
    if (pLines.length > 0) {
      blocks.push({ type: "paragraph", lines: pLines });
    }
  }

  return blocks;
}

/**
 * Renders inline Markdown: `code`, **bold**, *italic*, ~~strike~~, and safe https links.
 */
export function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern =
    /(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))/g;

  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIdx) {
      nodes.push(normalizeArabicDisplay(text.slice(lastIdx, match.index)));
    }

    const token = match[0];
    if (token.startsWith("`") && token.endsWith("`")) {
      const codeText = token.slice(1, -1);
      nodes.push(
        <code
          key={key++}
          dir="ltr"
          style={{ unicodeBidi: "isolate" }}
          className="inline-block rounded bg-background/90 border border-border/70 px-1.5 py-0.5 font-mono text-[11.5px] text-[#79c0ff] align-baseline"
        >
          {codeText}
        </code>
      );
    } else if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      nodes.push(
        <strong key={key++} className="font-semibold text-foreground">
          {renderInline(token.slice(2, -2))}
        </strong>
      );
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(
        <del key={key++} className="text-muted-foreground line-through">
          {renderInline(token.slice(2, -2))}
        </del>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={key++} className="italic text-foreground/95">
          {renderInline(token.slice(1, -1))}
        </em>
      );
    } else if (match[2] && match[3]) {
      nodes.push(
        <a
          key={key++}
          href={match[3]}
          target="_blank"
          rel="noreferrer"
          className="text-[#a5d6ff] underline underline-offset-2 hover:text-primary"
        >
          {match[2]}
        </a>
      );
    }

    lastIdx = pattern.lastIndex;
  }

  if (lastIdx < text.length) {
    nodes.push(normalizeArabicDisplay(text.slice(lastIdx)));
  }

  return nodes;
}

function CodeBlockCard({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);
  const tokens = useMemo(() => highlightCodeTokens(code, language), [code, language]);
  const label = formatLanguageLabel(language);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard may be restricted in headless preview
    }
  };

  return (
    <div
      dir="ltr"
      lang="en"
      className="my-2 overflow-hidden rounded-lg border border-border/80 bg-background text-left shadow-sm"
      data-testid="chat-code-block"
    >
      <div className="flex items-center justify-between border-b border-border/60 bg-secondary/80 px-2.5 py-1">
        <span className="font-mono text-[10.5px] font-medium text-muted-foreground">
          {label}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:bg-secondary/70 hover:text-foreground transition-colors"
          title="Copy code"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto px-3 py-2.5 font-mono text-[12px] leading-[1.55] m-0">
        <code>
          {tokens.map((tok, idx) => (
            <span key={idx} style={tok.style}>
              {tok.text}
            </span>
          ))}
        </code>
      </pre>
    </div>
  );
}

export function MarkdownMessage({
  content,
  isStreaming = false,
  defaultDir = "ltr",
}: MarkdownMessageProps) {
  const cleaned = useMemo(
    () => stripAndExtractMentorActions(content, isStreaming).cleanText,
    [content, isStreaming]
  );

  const blocks = useMemo(() => parseBlocks(cleaned), [cleaned]);

  if (!cleaned && isStreaming) {
    return (
      <span className="inline-flex items-center gap-1 text-muted-foreground">
        <span>...</span>
        <span className="inline-block w-1.5 h-3.5 align-middle bg-primary/80 animate-pulse rounded-sm" />
      </span>
    );
  }

  return (
    <div className="space-y-2 text-[13px] leading-relaxed break-words">
      {blocks.map((block, idx) => {
        if (block.type === "code") {
          return (
            <CodeBlockCard
              key={idx}
              language={block.language}
              code={block.code}
            />
          );
        }

        if (block.type === "heading") {
          const dir = block.text.trim() ? detectTextDirection(block.text) : defaultDir;
          const sizeClass =
            block.level === 1
              ? "text-[14.5px] font-semibold text-foreground"
              : block.level === 2
              ? "text-[13.5px] font-semibold text-foreground"
              : "text-[13px] font-semibold text-foreground/95";
          return (
            <div key={idx} dir={dir} lang={dir === "rtl" ? "ar" : "en"} className={sizeClass}>
              {renderInline(block.text)}
            </div>
          );
        }

        if (block.type === "quote") {
          const joined = block.lines.join("\n");
          const dir = joined.trim() ? detectTextDirection(joined) : defaultDir;
          return (
            <blockquote
              key={idx}
              dir={dir}
              lang={dir === "rtl" ? "ar" : "en"}
              className="border-s-2 border-primary/50 ps-2.5 py-0.5 text-muted-foreground space-y-1"
            >
              {block.lines.map((l, li) => (
                <p key={li} className="m-0">
                  {renderInline(l)}
                </p>
              ))}
            </blockquote>
          );
        }

        if (block.type === "ul") {
          const joined = block.items.join(" ");
          const dir = joined.trim() ? detectTextDirection(joined) : defaultDir;
          return (
            <ul
              key={idx}
              dir={dir}
              lang={dir === "rtl" ? "ar" : "en"}
              className="list-disc ps-5 space-y-1 my-1"
            >
              {block.items.map((item, ii) => (
                <li key={ii}>{renderInline(item)}</li>
              ))}
            </ul>
          );
        }

        if (block.type === "ol") {
          const joined = block.items.map((it) => it.text).join(" ");
          const dir = joined.trim() ? detectTextDirection(joined) : defaultDir;
          return (
            <ol
              key={idx}
              dir={dir}
              lang={dir === "rtl" ? "ar" : "en"}
              className="list-decimal ps-5 space-y-1 my-1"
            >
              {block.items.map((item, ii) => (
                <li key={ii} value={Number(item.num) || undefined}>
                  {renderInline(item.text)}
                </li>
              ))}
            </ol>
          );
        }

        const joined = block.lines.join("\n");
        const dir = joined.trim() ? detectTextDirection(joined) : defaultDir;
        return (
          <p key={idx} dir={dir} lang={dir === "rtl" ? "ar" : "en"} className="m-0 whitespace-pre-wrap">
            {block.lines.map((line, li) => (
              <React.Fragment key={li}>
                {li > 0 && "\n"}
                {renderInline(line)}
              </React.Fragment>
            ))}
          </p>
        );
      })}
      {isStreaming && (
        <span className="inline-block w-1.5 h-3.5 align-middle ms-1 bg-primary/80 animate-pulse rounded-sm" />
      )}
    </div>
  );
}
