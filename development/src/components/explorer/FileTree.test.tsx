// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FileTree } from "./FileTree";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

function renderTree() {
  return render(
    <TooltipProvider>
      <FileTree />
    </TooltipProvider>
  );
}

describe("FileTree component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      rootPath: "/workspace/demo",
      rootName: "demo-app",
      fileTree: [
        {
          name: "src",
          path: "/workspace/demo/src",
          is_dir: true,
          children: [
            { name: "main.rs", path: "/workspace/demo/src/main.rs", is_dir: false },
          ],
        },
        { name: "Cargo.toml", path: "/workspace/demo/Cargo.toml", is_dir: false },
      ],
      activeTabId: null,
      openFile: vi.fn().mockResolvedValue(undefined),
      openFileToSide: vi.fn().mockResolvedValue(undefined),
      refreshTree: vi.fn().mockResolvedValue(undefined),
      openNewFilePalette: vi.fn(),
      createFileInDir: vi.fn().mockResolvedValue(undefined),
      createFolderInDir: vi.fn().mockResolvedValue(undefined),
      renameWorkspacePath: vi.fn().mockResolvedValue(undefined),
      deleteWorkspacePath: vi.fn().mockResolvedValue(undefined),
      copyWorkspacePath: vi.fn().mockResolvedValue(undefined),
      moveWorkspacePath: vi.fn().mockResolvedValue(undefined),
      revealWorkspacePath: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders responsive explorer header classes, root name, toggles folder, and opens clicked file", () => {
    const openFileSpy = vi.fn().mockResolvedValue(undefined);
    const refreshTree = vi.fn().mockResolvedValue(undefined);
    useWorkspaceStore.setState({ openFile: openFileSpy, refreshTree });

    const { container } = renderTree();
    expect(container.querySelector(".buz-explorer-header")).toBeTruthy();
    expect(container.querySelectorAll(".buz-explorer-secondary").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("demo-app")).toBeTruthy();
    expect(screen.getByText("Cargo.toml")).toBeTruthy();
    expect(screen.getByText("main.rs")).toBeTruthy();

    // Collapse & expand src folder by clicking it
    fireEvent.click(screen.getByText("src"));
    expect(screen.queryByText("main.rs")).toBeNull();
    fireEvent.click(screen.getByText("src"));
    expect(screen.getByText("main.rs")).toBeTruthy();

    // Header Refresh & Collapse All buttons
    fireEvent.click(screen.getByLabelText("Refresh Explorer"));
    expect(refreshTree).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("explorer-collapse-all-btn"));
    expect(screen.queryByText("main.rs")).toBeNull();

    // Open file on click
    fireEvent.click(screen.getByText("Cargo.toml"));
    expect(openFileSpy).toHaveBeenCalledWith("/workspace/demo/Cargo.toml");
  });

  it("creates new file and new folder inline via header buttons and cancels on Escape", async () => {
    const createFileInDir = vi.fn().mockResolvedValue(undefined);
    const createFolderInDir = vi.fn().mockResolvedValue(undefined);
    useWorkspaceStore.setState({ createFileInDir, createFolderInDir });

    renderTree();

    // Cancel new file on Escape
    fireEvent.click(screen.getByTestId("explorer-new-file-btn"));
    const cancelInput = screen.getByPlaceholderText("New file name...");
    fireEvent.keyDown(cancelInput, { key: "Escape" });
    expect(screen.queryByPlaceholderText("New file name...")).toBeNull();

    // Create new file on Enter
    fireEvent.click(screen.getByTestId("explorer-new-file-btn"));
    const fileInput = screen.getByPlaceholderText("New file name...");
    fireEvent.change(fileInput, { target: { value: "notes.md" } });
    fireEvent.keyDown(fileInput, { key: "Enter" });
    await waitFor(() => {
      expect(createFileInDir).toHaveBeenCalledWith("/workspace/demo", "notes.md");
    });

    // Create new folder on Enter
    fireEvent.click(screen.getByTestId("explorer-new-folder-btn"));
    const folderInput = screen.getByPlaceholderText("New folder name...");
    fireEvent.change(folderInput, { target: { value: "docs" } });
    fireEvent.keyDown(folderInput, { key: "Enter" });
    await waitFor(() => {
      expect(createFolderInDir).toHaveBeenCalledWith("/workspace/demo", "docs");
    });
  });

  it("supports keyboard shortcuts (F2 rename, Ctrl+C/V copy, Ctrl+X/V move, Delete confirmation) and surfaces errors", async () => {
    const renameWorkspacePath = vi.fn().mockResolvedValue(undefined);
    const copyWorkspacePath = vi.fn().mockResolvedValue(undefined);
    const moveWorkspacePath = vi.fn().mockResolvedValue(undefined);
    const deleteWorkspacePath = vi.fn().mockRejectedValueOnce(new Error("permission denied")).mockResolvedValueOnce(undefined);
    useWorkspaceStore.setState({
      renameWorkspacePath,
      copyWorkspacePath,
      moveWorkspacePath,
      deleteWorkspacePath,
    });

    const { container } = renderTree();
    const treeRoot = container.firstElementChild as HTMLElement;

    // Select Cargo.toml then press F2 to rename
    fireEvent.click(screen.getByText("Cargo.toml"));
    fireEvent.keyDown(treeRoot, { key: "F2" });
    const renameInput = screen.getByDisplayValue("Cargo.toml");
    fireEvent.change(renameInput, { target: { value: "Cargo.lock.bak" } });
    fireEvent.keyDown(renameInput, { key: "Enter" });
    await waitFor(() => {
      expect(renameWorkspacePath).toHaveBeenCalledWith("/workspace/demo/Cargo.toml", "Cargo.lock.bak");
    });

    // Copy Cargo.toml (Ctrl+C), select src folder, Paste (Ctrl+V)
    fireEvent.click(screen.getByText("Cargo.toml"));
    fireEvent.keyDown(treeRoot, { key: "c", ctrlKey: true });
    fireEvent.click(screen.getByText("src"));
    fireEvent.keyDown(treeRoot, { key: "v", ctrlKey: true });
    await waitFor(() => {
      expect(copyWorkspacePath).toHaveBeenCalledWith("/workspace/demo/Cargo.toml", "/workspace/demo/src");
    });

    // Cut Cargo.toml (Ctrl+X), select src folder, Paste (Ctrl+V)
    fireEvent.click(screen.getByText("Cargo.toml"));
    fireEvent.keyDown(treeRoot, { key: "x", ctrlKey: true });
    fireEvent.click(screen.getByText("src"));
    fireEvent.keyDown(treeRoot, { key: "v", ctrlKey: true });
    await waitFor(() => {
      expect(moveWorkspacePath).toHaveBeenCalledWith("/workspace/demo/Cargo.toml", "/workspace/demo/src");
    });

    // Press Delete -> Cancel -> Press Delete -> Confirm (error banner -> dismiss) -> Confirm again
    fireEvent.click(screen.getByText("Cargo.toml"));
    fireEvent.keyDown(treeRoot, { key: "Delete" });
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(deleteWorkspacePath).not.toHaveBeenCalled();

    fireEvent.keyDown(treeRoot, { key: "Delete" });
    fireEvent.click(screen.getByRole("button", { name: /^Delete$/i }));
    await waitFor(() => {
      expect(screen.getByText(/permission denied/i)).toBeTruthy();
    });
    // Dismiss error banner
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/permission denied/i)).toBeNull();
  });

  it("renders empty state when workspace has no files", () => {
    useWorkspaceStore.setState({ fileTree: [] });
    renderTree();
    expect(screen.getByText("No files found")).toBeTruthy();
    const collapseBtn = screen.getByTestId("explorer-collapse-all-btn") as HTMLButtonElement;
    expect(collapseBtn.disabled).toBe(true);
  });
});
