import { FileText, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";

export function detectFileIconKey(fileNameOrExt: string): string {
  const raw = fileNameOrExt.trim().toLowerCase();
  if (!raw) return "default";
  if (raw === "custom" || raw === "__custom__") return "custom";

  // Match special dotfiles / basenames first
  const base = raw.split(/[\\/]/).pop() ?? raw;
  if (base === ".gitignore" || base === ".gitattributes" || base === ".gitmodules") return "git";
  if (base === ".env" || base.startsWith(".env.")) return "env";
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "docker";
  if (base === "cargo.toml" || base === "cargo.lock") return "rust";

  // Direct id match (e.g. "java", "python", "cpp")
  if (!base.includes(".")) {
    return base;
  }

  const ext = base.slice(base.lastIndexOf(".") + 1);
  switch (ext) {
    case "java":
    case "jar":
      return "java";
    case "c":
    case "h":
      return "c";
    case "cpp":
    case "cc":
    case "cxx":
    case "hpp":
    case "hh":
      return "cpp";
    case "py":
    case "pyw":
    case "pyi":
      return "python";
    case "go":
      return "go";
    case "rs":
      return "rust";
    case "js":
    case "mjs":
    case "cjs":
    case "jsx":
      return "js";
    case "ts":
    case "mts":
    case "cts":
    case "tsx":
      return "ts";
    case "md":
    case "mdx":
    case "markdown":
      return "md";
    case "txt":
    case "log":
      return "txt";
    case "json":
    case "jsonc":
      return "json";
    case "html":
    case "htm":
      return "html";
    case "css":
    case "scss":
    case "less":
      return "css";
    case "sh":
    case "bash":
    case "zsh":
      return "sh";
    case "sql":
      return "sql";
    case "yml":
    case "yaml":
      return "yaml";
    case "toml":
    case "ini":
    case "conf":
      return "config";
    case "env":
      return "env";
    default:
      return "default";
  }
}

interface FileTypeIconProps {
  fileName: string;
  className?: string;
}

/**
 * Ultra-lightweight 16px VS Code-style colored SVG file icon.
 * Shared across File Explorer, Editor Tabs, and the New File Quick-Pick palette.
 */
export function FileTypeIcon({ fileName, className }: FileTypeIconProps) {
  const key = detectFileIconKey(fileName);
  const svgClass = cn("h-4 w-4 shrink-0 select-none", className);

  switch (key) {
    case "python":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path
            d="M11.9 2.5C7.6 2.5 8 4.4 8 4.4v2h4.1v.7H6.3S3.5 6.8 3.5 11.2c0 4.4 2.4 4.2 2.4 4.2h1.5v-2.1s-.1-2.4 2.4-2.4h4.1s2.3 0 2.3-2.2V5s.3-2.5-4.3-2.5Zm-2.1 1.4a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Z"
            fill="#3776AB"
          />
          <path
            d="M12.1 21.5c4.3 0 3.9-1.9 3.9-1.9v-2h-4.1v-.7h5.8s2.8.3 2.8-4.1c0-4.4-2.4-4.2-2.4-4.2h-1.5v2.1s.1 2.4-2.4 2.4h-4.1s-2.3 0-2.3 2.2V19s-.3 2.5 4.3 2.5Zm2.1-1.4a.8.8 0 1 1 0-1.6.8.8 0 0 1 0 1.6Z"
            fill="#FFD43B"
          />
        </svg>
      );
    case "java":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path d="M6.5 11.5h9.5v3.2a4 4 0 0 1-4 4h-1.5a4 4 0 0 1-4-4v-3.2Z" stroke="#EA580C" strokeWidth="1.8" />
          <path d="M16 12.2h1.6a1.8 1.8 0 0 1 0 3.6H16" stroke="#EA580C" strokeWidth="1.8" strokeLinecap="round" />
          <path d="M9.5 8.8c0-1.2 1.2-1.4 1.2-2.6M13 8.8c0-1.2 1.2-1.4 1.2-2.6" stroke="#F97316" strokeWidth="1.7" strokeLinecap="round" />
          <path d="M5.5 20.5h11.5" stroke="#EA580C" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    case "c":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path
            d="M12 2.8 19.8 7.3v9.4L12 21.2l-7.8-4.5V7.3L12 2.8Z"
            fill="#2563EB"
            fillOpacity="0.24"
            stroke="#60A5FA"
            strokeWidth="1.7"
          />
          <text
            x="12"
            y="15.8"
            textAnchor="middle"
            fill="#93C5FD"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            fontWeight="800"
            fontSize="11.5"
          >
            C
          </text>
        </svg>
      );
    case "cpp":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path
            d="M12 2.8 19.8 7.3v9.4L12 21.2l-7.8-4.5V7.3L12 2.8Z"
            fill="#1D4ED8"
            fillOpacity="0.3"
            stroke="#3B82F6"
            strokeWidth="1.7"
          />
          <text
            x="12"
            y="15.3"
            textAnchor="middle"
            fill="#BFDBFE"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            fontWeight="800"
            fontSize="8.6"
            letterSpacing="-0.3"
          >
            C++
          </text>
        </svg>
      );
    case "go":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <text
            x="12.5"
            y="15.8"
            textAnchor="middle"
            fill="#00ADD8"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            fontWeight="900"
            fontSize="12"
            letterSpacing="-0.5"
          >
            Go
          </text>
          <path d="M2.5 10.5h3M1.8 13h2.5" stroke="#00ADD8" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    case "rust":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="7.5" stroke="#F97316" strokeWidth="1.8" strokeDasharray="3 2" />
          <text
            x="12"
            y="15.6"
            textAnchor="middle"
            fill="#FAFAFA"
            fontFamily="ui-serif, Georgia, serif"
            fontWeight="800"
            fontSize="10.8"
          >
            R
          </text>
        </svg>
      );
    case "js":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="19" height="19" rx="3.5" fill="#F7DF1E" />
          <text
            x="13"
            y="17.8"
            textAnchor="middle"
            fill="#18181B"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            fontWeight="900"
            fontSize="11"
          >
            JS
          </text>
        </svg>
      );
    case "ts":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <rect x="2.5" y="2.5" width="19" height="19" rx="3.5" fill="#3178C6" />
          <text
            x="13"
            y="17.8"
            textAnchor="middle"
            fill="#FFFFFF"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            fontWeight="900"
            fontSize="11"
          >
            TS
          </text>
        </svg>
      );
    case "md":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <rect x="2" y="4.5" width="20" height="15" rx="2.5" stroke="#94A3B8" strokeWidth="1.6" />
          <path d="M5.5 15.5v-7l2.7 3.2 2.7-3.2v7" stroke="#E2E8F0" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M16.5 8.8v6.4m0 0-2-2m2 2 2-2" stroke="#38BDF8" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "txt":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path d="M5.5 3h9L19 7.5V21H5.5V3Z" stroke="#A1A1AA" strokeWidth="1.6" strokeLinejoin="round" />
          <path d="M9 11h6M9 14.5h6M9 18h4" stroke="#D4D4D8" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case "json":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <text
            x="12"
            y="16.5"
            textAnchor="middle"
            fill="#FBBF24"
            fontFamily="ui-monospace, SFMono-Regular, monospace"
            fontWeight="800"
            fontSize="13.5"
          >
            {"{}"}
          </text>
        </svg>
      );
    case "html":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <path d="M8.5 7.5 3.5 12l5 4.5M15.5 7.5l5 4.5-5 4.5M13.5 6l-3 12" stroke="#F97316" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "css":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <text
            x="12"
            y="17"
            textAnchor="middle"
            fill="#38BDF8"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
            fontWeight="900"
            fontSize="15.5"
          >
            #
          </text>
        </svg>
      );
    case "sh":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <rect x="2.5" y="4" width="19" height="16" rx="2.5" stroke="#22C55E" strokeWidth="1.6" />
          <path d="m7 9.5 3 2.5-3 2.5M12 14.5h4.5" stroke="#4ADE80" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "sql":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <ellipse cx="12" cy="6.5" rx="7" ry="2.8" stroke="#38BDF8" strokeWidth="1.7" />
          <path d="M5 6.5v11c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8v-11" stroke="#38BDF8" strokeWidth="1.7" />
          <path d="M5 12c0 1.55 3.13 2.8 7 2.8s7-1.25 7-2.8" stroke="#38BDF8" strokeWidth="1.5" />
        </svg>
      );
    case "yaml":
    case "config":
    case "env":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="3" stroke="#C084FC" strokeWidth="1.8" />
          <path d="M12 3.5v2.5M12 18v2.5M3.5 12H6M18 12h2.5M6 6l1.8 1.8M16.2 16.2 18 18M18 6l-1.8 1.8M7.8 16.2 6 18" stroke="#C084FC" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    case "git":
      return (
        <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
          <circle cx="7" cy="6" r="2.2" stroke="#F97316" strokeWidth="1.7" />
          <circle cx="17" cy="18" r="2.2" stroke="#F97316" strokeWidth="1.7" />
          <circle cx="7" cy="18" r="2.2" stroke="#F97316" strokeWidth="1.7" />
          <path d="M7 8.2v7.6M9.2 6h3.3a4.5 4.5 0 0 1 4.5 4.5v5.3" stroke="#F97316" strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      );
    case "custom":
      return <SlidersHorizontal className={cn(svgClass, "text-violet-400")} strokeWidth={1.8} />;
    default:
      return <FileText className={cn(svgClass, "text-muted-foreground")} strokeWidth={1.7} />;
  }
}
