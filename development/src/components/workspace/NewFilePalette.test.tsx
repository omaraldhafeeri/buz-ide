// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { NewFilePalette } from "./NewFilePalette";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("NewFilePalette DOM component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      newFilePaletteOpen: false,
      rootPath: "/workspace/demo",
      closeNewFilePalette: vi.fn(),
      createUntitledFile: vi.fn(),
      createNamedFile: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders nothing when closed and opens language/file picker when open", () => {
    const closeSpy = vi.fn();
    useWorkspaceStore.setState({ closeNewFilePalette: closeSpy });

    const { container, rerender } = render(<NewFilePalette />);
    expect(container.firstChild).toBeNull();

    useWorkspaceStore.setState({ newFilePaletteOpen: true, closeNewFilePalette: closeSpy });
    rerender(<NewFilePalette />);

    const input = screen.getByRole("textbox");
    expect(input).toBeTruthy();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
