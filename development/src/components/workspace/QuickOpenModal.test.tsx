// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QuickOpenModal } from "./QuickOpenModal";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("QuickOpenModal component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      quickOpenOpen: false,
      rootPath: "/workspace/demo",
      openTabs: [],
      fileTree: [
        {
          name: "src",
          path: "/workspace/demo/src",
          is_dir: true,
          children: [
            { name: "main.rs", path: "/workspace/demo/src/main.rs", is_dir: false },
            { name: "router.rs", path: "/workspace/demo/src/router.rs", is_dir: false },
          ],
        },
        { name: "README.md", path: "/workspace/demo/README.md", is_dir: false },
      ],
      closeQuickOpen: vi.fn(),
      openFile: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("returns null when quickOpenOpen is false", () => {
    const { container } = render(<QuickOpenModal />);
    expect(container.firstChild).toBeNull();
  });

  it("filters files fuzzily and opens selected file on Enter", () => {
    const openFileSpy = vi.fn().mockResolvedValue(undefined);
    const closeSpy = vi.fn();
    useWorkspaceStore.setState({
      quickOpenOpen: true,
      openFile: openFileSpy,
      closeQuickOpen: closeSpy,
    });

    render(<QuickOpenModal />);
    const input = screen.getByRole("textbox");
    expect(screen.getByText("main.rs")).toBeTruthy();
    expect(screen.getByText("router.rs")).toBeTruthy();

    fireEvent.change(input, { target: { value: "rtr" } });
    expect(screen.getByText("router.rs")).toBeTruthy();
    expect(screen.queryByText("README.md")).toBeNull();

    fireEvent.keyDown(input, { key: "Enter" });
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(openFileSpy).toHaveBeenCalledWith("/workspace/demo/src/router.rs");
  });

  it("closes modal on Escape key", () => {
    const closeSpy = vi.fn();
    useWorkspaceStore.setState({ quickOpenOpen: true, closeQuickOpen: closeSpy });

    render(<QuickOpenModal />);
    const input = screen.getByRole("textbox");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
