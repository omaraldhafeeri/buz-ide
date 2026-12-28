import { Blocks, BookOpen, Columns2, GraduationCap, Layers, Palette, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";

interface LanguageIconProps {
  id: string;
  size?: "xs" | "sm" | "lg";
  className?: string;
}

export function LanguageIcon({ id, size = "sm", className }: LanguageIconProps) {
  const key = id.toLowerCase();
  const boxClass =
    size === "lg"
      ? "h-14 w-14 rounded-xl border border-border/70 bg-secondary/70"
      : size === "xs"
      ? "h-6 w-6 rounded-md border border-border/60 bg-secondary/50"
      : "h-9 w-9 rounded-lg border border-border/60 bg-secondary/60";
  const svgClass = size === "lg" ? "h-8 w-8" : size === "xs" ? "h-4 w-4" : "h-5 w-5";

  const renderGlyph = () => {
    switch (key) {
      case "python":
      case "py":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <path
              d="M11.9 2.5C7.6 2.5 8 4.4 8 4.4v2h4.1v.7H6.3S3.5 6.8 3.5 11.2c0 4.4 2.4 4.2 2.4 4.2h1.5v-2.1s-.1-2.4 2.4-2.4h4.1s2.3 0 2.3-2.2V5s.3-2.5-4.3-2.5Zm-2.1 1.4a.8.8 0 1 1 0 1.6.8.8 0 0 1 0-1.6Z"
              fill="#3776AB"
            />
            <path
              d="M12.1 21.5c4.3 0 3.9-1.9 3.9-1.9v-2h-4.1v-.7h5.8s2.8.3 2.8-4.1c0-4.4-2.4-4.2-2.4-4.2h-1.5v2.1s.1 2.4-2.4 2.4h-4.1s-2.3 0-2.3 2.2V19s-.3 2.5 4.3 2.5Zm2.1-1.4a.8.8 0 1 1 0-1.6.8.8 0 0 1 0-1.6Z"
              fill="#FFD43B"
            />
          </svg>
        );
      case "go":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <text
              x="12"
              y="15.5"
              textAnchor="middle"
              fill="#00ADD8"
              fontFamily="ui-sans-serif, system-ui, sans-serif"
              fontWeight="800"
              fontSize="11.5"
              letterSpacing="-0.5"
            >
              Go
            </text>
            <path d="M3 10.5h3M2.2 13h2.5" stroke="#00ADD8" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        );
      case "java":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <path
              d="M6.5 11.5h9.5v3.2a4 4 0 0 1-4 4h-1.5a4 4 0 0 1-4-4v-3.2Z"
              stroke="#EA580C"
              strokeWidth="1.6"
            />
            <path
              d="M16 12.2h1.6a1.8 1.8 0 0 1 0 3.6H16"
              stroke="#EA580C"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
            <path
              d="M9.5 8.8c0-1.2 1.2-1.4 1.2-2.6M13 8.8c0-1.2 1.2-1.4 1.2-2.6"
              stroke="#F97316"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
            <path d="M5.5 20.5h11.5" stroke="#EA580C" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        );
      case "rust":
      case "rs":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="7.2" stroke="#F97316" strokeWidth="1.7" strokeDasharray="3 2" />
            <text
              x="12"
              y="15.5"
              textAnchor="middle"
              fill="#FAFAFA"
              fontFamily="ui-serif, Georgia, serif"
              fontWeight="800"
              fontSize="10.5"
            >
              R
            </text>
          </svg>
        );
      case "c":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <path
              d="M12 2.8 19.8 7.3v9.4L12 21.2l-7.8-4.5V7.3L12 2.8Z"
              fill="#2563EB"
              fillOpacity="0.22"
              stroke="#60A5FA"
              strokeWidth="1.6"
            />
            <text
              x="12"
              y="15.7"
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
              fillOpacity="0.28"
              stroke="#3B82F6"
              strokeWidth="1.6"
            />
            <text
              x="12"
              y="15.2"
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
      case "nodejs":
      case "node":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <path
              d="M12 2.6 20 7.2v9.6L12 21.4l-8-4.6V7.2L12 2.6Z"
              fill="#3C873A"
              fillOpacity="0.24"
              stroke="#68A063"
              strokeWidth="1.6"
            />
            <text
              x="12"
              y="15.3"
              textAnchor="middle"
              fill="#86EFAC"
              fontFamily="ui-sans-serif, system-ui, sans-serif"
              fontWeight="800"
              fontSize="8.5"
              letterSpacing="-0.3"
            >
              JS
            </text>
          </svg>
        );
      case "security-auditor":
      case "security-checker":
        return (
          <svg viewBox="0 0 32 32" className={svgClass} fill="none" aria-hidden="true">
            <rect x="2.5" y="4.5" width="22.5" height="19.5" rx="3.5" fill="#1B1924" stroke="#4B5563" strokeWidth="1.4" />
            <circle cx="6.2" cy="7.9" r="0.95" fill="#64748B" />
            <circle cx="9" cy="7.9" r="0.95" fill="#64748B" />
            <circle cx="11.8" cy="7.9" r="0.95" fill="#64748B" />
            <rect x="5.5" y="11.1" width="15.5" height="2.1" rx="1.05" fill="#F8FAFC" />
            <rect x="5.5" y="14.8" width="11.5" height="2.1" rx="1.05" fill="#F8FAFC" />
            <path d="M5.2 18.2 7 19.5 5.2 20.8Z" fill="#FB7185" />
            <rect x="8.2" y="18.45" width="9" height="2.1" rx="1.05" fill="#FB7185" />
            <path d="M23.2 13.4 29.2 15.6v4.6c0 3.7-2.4 6.5-6 8.1-3.6-1.6-6-4.4-6-8.1v-4.6l6-2.2Z" fill="#FB7185" stroke="#FFFFFF" strokeWidth="1.3" strokeLinejoin="round" />
            <path d="M21.3 20.3v-1.2a1.9 1.9 0 0 1 3.8 0v1.2" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />
            <rect x="20.3" y="20.2" width="5.8" height="4.4" rx="1.1" fill="#FFFFFF" />
            <circle cx="23.2" cy="22.1" r="0.8" fill="#FB7185" />
            <path d="M23.2 22.6v1.1" stroke="#FB7185" strokeWidth="0.9" strokeLinecap="round" />
          </svg>
        );
      case "exam-tutor":
        return <GraduationCap className={cn(svgClass, "text-amber-400")} strokeWidth={1.8} />;
      case "pr-reviewer":
      case "code-reviewer":
        return (
          <svg viewBox="0 0 32 32" className={svgClass} fill="none" aria-hidden="true">
            <rect x="2.5" y="4.5" width="23.5" height="19" rx="3.5" fill="#162032" stroke="#475569" strokeWidth="1.4" />
            <circle cx="6.2" cy="8" r="0.95" fill="#64748B" />
            <circle cx="9" cy="8" r="0.95" fill="#64748B" />
            <circle cx="11.8" cy="8" r="0.95" fill="#64748B" />
            <rect x="5.5" y="11" width="17" height="2.2" rx="1.1" fill="#F8FAFC" />
            <rect x="5.5" y="15" width="13" height="2.2" rx="1.1" fill="#10B981" />
            <rect x="5.5" y="19" width="11" height="2.2" rx="1.1" fill="#F8FAFC" />
            <circle cx="17.8" cy="17.2" r="5.6" fill="#0F172A" fillOpacity="0.35" stroke="#38BDF8" strokeWidth="2.4" />
            <path d="M22.1 21.5 27.6 27" stroke="#38BDF8" strokeWidth="3.2" strokeLinecap="round" />
          </svg>
        );
      case "docs-architect":
        return <BookOpen className={cn(svgClass, "text-emerald-400")} strokeWidth={1.8} />;
      case "refactor-planner":
        return <Layers className={cn(svgClass, "text-indigo-400")} strokeWidth={1.8} />;
      case "catppuccin-mocha":
        return (
          <svg viewBox="0 0 32 32" className={svgClass} fill="none" aria-hidden="true">
            <rect x="1.5" y="1.5" width="29" height="29" rx="7" fill="#1E1E2E" stroke="#CBA6F7" strokeWidth="1.8" />
            <path d="M12.2 13.8c1-1.6-1-3.1.2-4.8" stroke="#F5C2E7" strokeWidth="1.9" strokeLinecap="round" />
            <path d="M16 13.4c1-1.9-1-3.6.3-5.6" stroke="#A6E3A1" strokeWidth="1.9" strokeLinecap="round" />
            <path d="M19.8 13.8c1-1.6-1-3.1.2-4.8" stroke="#89B4FA" strokeWidth="1.9" strokeLinecap="round" />
            <path d="M9 16h12.2v1.2c0 3.7-2.4 6.3-6.1 6.3S9 20.9 9 17.2V16Z" fill="#CBA6F7" />
            <path d="M21.2 17.2h1.6a2.3 2.3 0 0 1 0 4.6h-2.1" stroke="#CBA6F7" strokeWidth="1.8" strokeLinecap="round" />
            <path d="M11.3 17.6c.2 2 .9 3.4 2.1 4.2" stroke="#1E1E2E" strokeWidth="1.4" strokeLinecap="round" />
            <rect x="9.5" y="25.1" width="11.2" height="1.8" rx="0.9" fill="#CBA6F7" />
          </svg>
        );
      case "one-dark-pro":
        return (
          <svg viewBox="0 0 32 32" className={svgClass} fill="none" aria-hidden="true">
            <rect x="1.5" y="1.5" width="29" height="29" rx="7" fill="#282C34" stroke="#4B5263" strokeWidth="1.6" />
            <path d="M16 5.2 21.6 10.8 18.8 13.6 16 10.8 13.2 13.6 10.4 10.8 16 5.2Z" fill="#E5C07B" />
            <path d="M26.8 16 21.2 21.6 18.4 18.8 21.2 16 18.4 13.2 21.2 10.4 26.8 16Z" fill="#98C379" />
            <path d="M16 26.8 10.4 21.2 13.2 18.4 16 21.2 18.8 18.4 21.6 21.2 16 26.8Z" fill="#E06C75" />
            <path d="M5.2 16 10.8 10.4 13.6 13.2 10.8 16 13.6 18.8 10.8 21.6 5.2 16Z" fill="#61AFEF" />
            <polygon points="16,11.8 20.2,16 16,20.2 11.8,16" fill="#21252B" />
          </svg>
        );
      case "zinc-premium":
        return (
          <svg viewBox="0 0 32 32" className={svgClass} fill="none" aria-hidden="true">
            <rect x="1.5" y="1.5" width="29" height="29" rx="7" fill="#141417" stroke="#52525B" strokeWidth="1.6" />
            <rect x="5" y="5" width="22" height="22" rx="4.5" fill="#18181B" stroke="#2E2E35" strokeWidth="1" />
            <polygon points="16,7.8 24.2,16 16,24.2 7.8,16" fill="#27272D" stroke="#A1A1AA" strokeWidth="1.4" />
            <polygon points="16,7.8 24.2,16 16,16 7.8,16" fill="#E4E4E7" fillOpacity="0.88" />
            <circle cx="16" cy="20.4" r="1.7" fill="#10B981" />
          </svg>
        );
      case "tokyo-night":
        return (
          <svg viewBox="0 0 32 32" className={svgClass} fill="none" aria-hidden="true">
            <rect x="1.5" y="1.5" width="29" height="29" rx="7" fill="#1A1B26" stroke="#7AA2F7" strokeWidth="1.8" />
            <path d="M23.5 11.4a3.7 3.7 0 1 1-4-4.1 2.9 2.9 0 0 0 4 4.1Z" fill="#7DCFFF" />
            <rect x="5.5" y="16.5" width="3.5" height="6.8" rx="0.6" fill="#7AA2F7" />
            <rect x="9" y="19.2" width="2.5" height="4.1" rx="0.5" fill="#BB9AF7" />
            <rect x="20.5" y="17.8" width="2.8" height="5.5" rx="0.5" fill="#BB9AF7" />
            <rect x="23.5" y="16.2" width="3" height="7.1" rx="0.6" fill="#7AA2F7" />
            <path d="M10.2 14.3c3.8.9 7.8.9 11.6 0l-.5 1.8c-3.5.7-7.1.7-10.6 0l-.5-1.8Z" fill="#7AA2F7" />
            <rect x="11.2" y="17.2" width="9.6" height="1.5" rx="0.4" fill="#F7768E" />
            <path d="M12.8 16h1.7l-.5 7.3h-1.8L12.8 16Zm4.7 0h1.7l.6 7.3H18l-.5-7.3Z" fill="#F7768E" />
            <path d="M7 25.5h18M10.5 27.6h11" stroke="#3B4261" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        );
      case "quick-theme-switcher":
        return <Palette className={cn(svgClass, "text-fuchsia-400")} strokeWidth={1.8} />;
      case "split-workspace-bar":
        return <Columns2 className={cn(svgClass, "text-cyan-400")} strokeWidth={1.8} />;
      case "mcp-starter-pack":
      case "mcp-tools-pack":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <path
              d="M3.49 11.96 11.49 3.96a2.83 2.83 0 0 1 4 4l-6.01 6.01"
              stroke="#A78BFA"
              strokeWidth="1.85"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M15.49 7.96a2.83 2.83 0 0 1 4 4l-6.51 6.51a.75.75 0 0 0 0 1.06l1.51 1.51"
              stroke="#A78BFA"
              strokeWidth="1.85"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M13.49 5.96 6.49 12.96a2.83 2.83 0 0 0 4 4l6-6"
              stroke="#A78BFA"
              strokeWidth="1.85"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        );
      case "buz-live-preview":
      case "live-preview":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <circle cx="12" cy="12" r="8.5" fill="#0EA5E9" fillOpacity="0.14" stroke="#38BDF8" strokeWidth="1.7" />
            <ellipse cx="12" cy="12" rx="3.9" ry="8.5" stroke="#38BDF8" strokeWidth="1.5" />
            <path d="M3.7 12h16.6" stroke="#38BDF8" strokeWidth="1.5" />
            <path d="M5.1 7.6c2 .9 4.4 1.4 6.9 1.4s4.9-.5 6.9-1.4" stroke="#38BDF8" strokeWidth="1.4" strokeLinecap="round" />
            <path d="M5.1 16.4c2-.9 4.4-1.4 6.9-1.4s4.9.5 6.9 1.4" stroke="#38BDF8" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        );
      case "js":
      case "javascript":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="3.5" fill="#F7DF1E" />
            <text
              x="13"
              y="17.5"
              textAnchor="middle"
              fill="#18181B"
              fontFamily="ui-sans-serif, system-ui, sans-serif"
              fontWeight="900"
              fontSize="10.5"
            >
              JS
            </text>
          </svg>
        );
      case "ts":
      case "typescript":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="3.5" fill="#3178C6" />
            <text
              x="13"
              y="17.5"
              textAnchor="middle"
              fill="#FFFFFF"
              fontFamily="ui-sans-serif, system-ui, sans-serif"
              fontWeight="900"
              fontSize="10.5"
            >
              TS
            </text>
          </svg>
        );
      case "md":
      case "markdown":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <rect x="2.5" y="5" width="19" height="14" rx="2.5" stroke="#A1A1AA" strokeWidth="1.5" />
            <path d="M5.8 15.5v-7l2.7 3.2 2.7-3.2v7" stroke="#E4E4E7" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M16.5 8.8v6.4m0 0-2-2m2 2 2-2" stroke="#38BDF8" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case "txt":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <path d="M6 3.5h8.5L19 8v12.5H6V3.5Z" stroke="#A1A1AA" strokeWidth="1.5" strokeLinejoin="round" />
            <path d="M9 11h6M9 14.5h6M9 18h4" stroke="#D4D4D8" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        );
      case "json":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <text
              x="12"
              y="16.2"
              textAnchor="middle"
              fill="#FBBF24"
              fontFamily="ui-monospace, SFMono-Regular, monospace"
              fontWeight="800"
              fontSize="13"
            >
              {"{}"}
            </text>
          </svg>
        );
      case "html":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <path d="M8.5 8 4 12l4.5 4M15.5 8 20 12l-4.5 4M13.5 6.5l-3 11" stroke="#F97316" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case "css":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <text
              x="12"
              y="16.5"
              textAnchor="middle"
              fill="#38BDF8"
              fontFamily="ui-sans-serif, system-ui, sans-serif"
              fontWeight="900"
              fontSize="14"
            >
              #
            </text>
          </svg>
        );
      case "sh":
        return (
          <svg viewBox="0 0 24 24" className={svgClass} fill="none" aria-hidden="true">
            <rect x="3" y="4.5" width="18" height="15" rx="2.5" stroke="#22C55E" strokeWidth="1.5" />
            <path d="m7 9.5 3 2.5-3 2.5M12 14.5h4.5" stroke="#4ADE80" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        );
      case "custom":
        return <SlidersHorizontal className={cn(svgClass, "text-violet-400")} strokeWidth={1.8} />;
      default:
        return <Blocks className={cn(svgClass, "text-muted-foreground")} strokeWidth={1.6} />;
    }
  };

  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center select-none",
        boxClass,
        className
      )}
    >
      {renderGlyph()}
    </div>
  );
}
