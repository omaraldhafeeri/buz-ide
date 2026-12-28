// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { FileTypeIcon } from "./FileTypeIcon";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("FileTypeIcon component", () => {
  it("renders SVG icons cleanly for common source, config, and unknown file names", () => {
    const names = [
      "main.rs",
      "App.tsx",
      "Main.java",
      "script.py",
      "index.html",
      "styles.css",
      "Cargo.toml",
      "package.json",
      "README.md",
      "mystery.xyz",
    ];
    for (const fileName of names) {
      const { container, unmount } = render(<FileTypeIcon fileName={fileName} />);
      expect(container.querySelector("svg")).toBeTruthy();
      unmount();
    }
  });
});
