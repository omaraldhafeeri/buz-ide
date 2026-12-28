// @vitest-environment jsdom
import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { WelcomeTab } from "./WelcomeTab";
import { useWorkspaceStore } from "@/store/workspaceStore";
import { installDomPolyfills } from "@/test/domSetup";

installDomPolyfills();

describe("WelcomeTab component", () => {
  beforeEach(() => {
    useWorkspaceStore.setState({
      recentFolders: [],
      openFolderPicker: vi.fn().mockResolvedValue(undefined),
      openFilePicker: vi.fn().mockResolvedValue(undefined),
      openFolder: vi.fn().mockResolvedValue(undefined),
    });
  });

  it("renders Buz IDE branding and triggers Open Folder / Open File pickers", () => {
    const openFolderPicker = vi.fn().mockResolvedValue(undefined);
    const openFilePicker = vi.fn().mockResolvedValue(undefined);
    useWorkspaceStore.setState({ openFolderPicker, openFilePicker });

    render(<WelcomeTab />);
    expect(screen.getByRole("heading", { name: "Buz IDE" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Open Folder/i }));
    expect(openFolderPicker).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Open File/i }));
    expect(openFilePicker).toHaveBeenCalledTimes(1);
  });

  it("hides Recent section when empty and renders clickable recent folders when populated", () => {
    const openFolder = vi.fn().mockResolvedValue(undefined);
    useWorkspaceStore.setState({ recentFolders: [], openFolder });

    const { rerender } = render(<WelcomeTab />);
    expect(screen.queryByText("Recent")).toBeNull();

    useWorkspaceStore.setState({
      recentFolders: [
        { name: "buz-ide", path: "D:\\projects\\buz-ide" },
        { name: "rust-api", path: "D:\\projects\\rust-api" },
      ] as never,
      openFolder,
    });
    rerender(<WelcomeTab />);

    expect(screen.getByText("Recent")).toBeTruthy();
    expect(screen.getByText("buz-ide")).toBeTruthy();
    expect(screen.getByText("rust-api")).toBeTruthy();

    fireEvent.click(screen.getByText("rust-api"));
    expect(openFolder).toHaveBeenCalledWith("D:\\projects\\rust-api");
  });
});
