import ollamaSvg from "@lobehub/icons-static-svg/icons/ollama.svg?raw";
import openaiSvg from "@lobehub/icons-static-svg/icons/openai.svg?raw";
import claudeColorSvg from "@lobehub/icons-static-svg/icons/claude-color.svg?raw";
import geminiColorSvg from "@lobehub/icons-static-svg/icons/gemini-color.svg?raw";
import groqSvg from "@lobehub/icons-static-svg/icons/groq.svg?raw";
import openrouterSvg from "@lobehub/icons-static-svg/icons/openrouter.svg?raw";
import deepseekColorSvg from "@lobehub/icons-static-svg/icons/deepseek-color.svg?raw";
import { cn } from "@/lib/utils";

interface ProviderIconProps {
  preset: string;
  className?: string;
}

const RAW_SVG_BY_PRESET: Record<string, { svg: string; tintClass: string }> = {
  ollama: { svg: ollamaSvg, tintClass: "text-foreground" },
  openai: { svg: openaiSvg, tintClass: "text-foreground" },
  anthropic: { svg: claudeColorSvg, tintClass: "" },
  gemini: { svg: geminiColorSvg, tintClass: "" },
  groq: { svg: groqSvg, tintClass: "text-[#f55036]" },
  openrouter: { svg: openrouterSvg, tintClass: "text-foreground" },
  deepseek: { svg: deepseekColorSvg, tintClass: "" },
};

/**
 * Official bundled SVG logos for LLM providers (100% offline via @lobehub/icons-static-svg),
 * plus a crisp On-Device Local Desktop icon (with green status dot) for generic/custom local servers.
 */
export function ProviderIcon({ preset, className }: ProviderIconProps) {
  const norm = preset.trim().toLowerCase();
  const match = RAW_SVG_BY_PRESET[norm];

  if (match) {
    return (
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex h-4 w-4 shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full",
          match.tintClass,
          className
        )}
        dangerouslySetInnerHTML={{ __html: match.svg }}
      />
    );
  }

  // Generic Local / Custom On-Device Desktop icon with green live indicator dot
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={cn("h-4 w-4 shrink-0 text-foreground", className)}
    >
      <rect
        x="2.5"
        y="3.5"
        width="19"
        height="13.5"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <path
        d="M8.5 20.5h7M12 17v3.5"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
      <circle cx="17.5" cy="7.5" r="2.2" fill="#34d399" />
    </svg>
  );
}
