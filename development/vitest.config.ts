import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      setupFiles: ["src/test/vitestSetup.ts"],
      coverage: {
        provider: "v8",
        include: ["src/**/*.{ts,tsx}"],
        exclude: [
          "src/**/*.test.{ts,tsx}",
          "src/components/ui/**",
          "src/main.tsx",
          "src/vite-env.d.ts",
        ],
        reporter: ["text-summary", "json-summary"],
        thresholds: {
          lines: 82,
          statements: 82,
          branches: 77,
          functions: 78,
          "src/store/**/*.ts": {
            lines: 89,
            statements: 89,
            branches: 88,
            functions: 96,
          },
          "src/lib/**/*.ts": {
            lines: 87,
            statements: 87,
            branches: 77,
            functions: 97,
          },
          "src/components/**/*.tsx": {
            lines: 80,
            statements: 80,
            branches: 70,
            functions: 62,
          },
        },
      },
    },
  })
);
