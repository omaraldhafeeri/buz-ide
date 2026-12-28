// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  basename,
  copyWorkspaceEntry,
  createWorkspaceFolder,
  deleteWorkspaceEntry,
  isProtectedWorkspacePath,
  listWorkspaceFiles,
  pickFileDialog,
  pickFolderDialog,
  pickSaveFileDialog,
  readWorkspaceFile,
  renameWorkspaceEntry,
  revealInFileExplorer,
  searchWorkspaceFiles,
  toSafeRelativeWorkspacePath,
  writeWorkspaceFile,
} from "./workspace";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
}));

const mockedInvoke = vi.mocked(invoke);
const mockedOpen = vi.mocked(open);
const mockedSave = vi.mocked(save);

function setTauri(enabled: boolean) {
  const win = window as unknown as Record<string, unknown>;
  if (enabled) {
    win.__TAURI_INTERNALS__ = {};
  } else {
    delete win.__TAURI_INTERNALS__;
  }
}

describe("workspace security scope helpers", () => {
  it("allows normal files inside Windows and POSIX workspaces and returns relative path", () => {
    expect(
      toSafeRelativeWorkspacePath("D:\\test code\\src\\Main.java", "D:\\test code")
    ).toBe("src/Main.java");
    expect(
      toSafeRelativeWorkspacePath("/home/dev/proj/app.py", "/home/dev/proj")
    ).toBe("app.py");
  });

  it("blocks files outside the workspace, sibling prefix tricks, and path traversal", () => {
    expect(
      toSafeRelativeWorkspacePath("C:\\Users\\dev\\AppData\\Roaming\\buz-ide\\config.json", "D:\\test code")
    ).toBeNull();
    expect(
      toSafeRelativeWorkspacePath("D:\\test code-other\\secret.txt", "D:\\test code")
    ).toBeNull();
    expect(
      toSafeRelativeWorkspacePath("D:\\test code\\..\\outside.txt", "D:\\test code")
    ).toBeNull();
    expect(toSafeRelativeWorkspacePath("D:\\test code\\Main.java", null)).toBeNull();
    expect(toSafeRelativeWorkspacePath("   ", "/proj")).toBeNull();
    expect(toSafeRelativeWorkspacePath("/proj", "/proj")).toBeNull();
  });

  it("blocks protected secret and git internal paths even inside the workspace", () => {
    expect(isProtectedWorkspacePath(".env")).toBe(true);
    expect(isProtectedWorkspacePath("backend/.env.local")).toBe(true);
    expect(isProtectedWorkspacePath(".git/config")).toBe(true);
    expect(isProtectedWorkspacePath("certs/server.key")).toBe(true);
    expect(
      toSafeRelativeWorkspacePath("D:\\test code\\.env", "D:\\test code")
    ).toBeNull();
    expect(
      toSafeRelativeWorkspacePath("D:\\test code\\.git\\HEAD", "D:\\test code")
    ).toBeNull();
  });

  it("extracts basename cleanly across Windows and POSIX paths", () => {
    expect(basename("D:\\proj\\src\\main.ts")).toBe("main.ts");
    expect(basename("/proj/src/")).toBe("src");
    expect(basename("")).toBe("");
  });
});

describe("workspace browser-preview filesystem & dialogs", () => {
  beforeEach(() => {
    mockedInvoke.mockReset();
    mockedOpen.mockReset();
    mockedSave.mockReset();
    setTauri(false);
  });

  afterEach(() => {
    setTauri(false);
  });

  it("supports in-memory CRUD, listing, copying, renaming, deleting, and default dialogs outside Tauri", async () => {
    expect(await readWorkspaceFile("/demo/missing.py")).toBe("# Preview file: /demo/missing.py\n");

    await writeWorkspaceFile("/demo/notes.md", "# Hello");
    expect(await readWorkspaceFile("/demo/notes.md")).toBe("# Hello");

    const listed = await listWorkspaceFiles("/demo");
    expect(listed.some((n) => n.name === "notes.md")).toBe(true);

    expect(await createWorkspaceFolder("/demo/sub")).toBe("/demo/sub");

    const copied = await copyWorkspaceEntry("/demo/notes.md", "/demo/copy/");
    expect(copied).toBe("/demo/copy/notes.md");
    expect(await readWorkspaceFile(copied)).toBe("# Hello");

    const renamed = await renameWorkspaceEntry("/demo/notes.md", "/demo/renamed.md");
    expect(renamed).toBe("/demo/renamed.md");
    expect(await readWorkspaceFile("/demo/renamed.md")).toBe("# Hello");

    await deleteWorkspaceEntry("/demo/renamed.md");
    expect(await readWorkspaceFile("/demo/renamed.md")).toBe("# Preview file: /demo/renamed.md\n");

    await expect(revealInFileExplorer("/demo")).resolves.toBeUndefined();
    expect(await pickFolderDialog()).toBe("/demo-project");
    expect(await pickFileDialog()).toBe("/demo-project/src/main.py");
    expect(await pickSaveFileDialog()).toBe("/demo-project/untitled.txt");
    expect(await pickSaveFileDialog("/demo/out.txt")).toBe("/demo/out.txt");
    expect(mockedInvoke).not.toHaveBeenCalled();
  });

  it("forwards all workspace operations, dialogs, and search to Tauri IPC when in desktop runtime", async () => {
    setTauri(true);
    mockedInvoke
      .mockResolvedValueOnce([{ name: "src", path: "/p/src", is_dir: true }])
      .mockResolvedValueOnce("file body")
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce("/p/newdir")
      .mockResolvedValueOnce("/p/b.ts")
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce("/p/dst/a.ts")
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ files: [], totalMatches: 0, truncated: false });

    mockedOpen
      .mockResolvedValueOnce("D:\\workspace")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("D:\\workspace\\a.ts")
      .mockResolvedValueOnce(["multi-ignored"]);
    mockedSave
      .mockResolvedValueOnce("D:\\workspace\\save.ts")
      .mockResolvedValueOnce(null);

    expect(await listWorkspaceFiles("/p")).toHaveLength(1);
    expect(mockedInvoke).toHaveBeenCalledWith("list_workspace_files", { rootPath: "/p" });

    expect(await readWorkspaceFile("/p/a.ts")).toBe("file body");
    expect(mockedInvoke).toHaveBeenCalledWith("read_file", { path: "/p/a.ts" });

    await writeWorkspaceFile("/p/a.ts", "updated");
    expect(mockedInvoke).toHaveBeenCalledWith("write_file", { path: "/p/a.ts", content: "updated" });

    expect(await createWorkspaceFolder("/p/newdir")).toBe("/p/newdir");
    expect(mockedInvoke).toHaveBeenCalledWith("create_folder", { path: "/p/newdir" });

    expect(await renameWorkspaceEntry("/p/a.ts", "/p/b.ts")).toBe("/p/b.ts");
    expect(mockedInvoke).toHaveBeenCalledWith("rename_entry", { oldPath: "/p/a.ts", newPath: "/p/b.ts" });

    await deleteWorkspaceEntry("/p/b.ts");
    expect(mockedInvoke).toHaveBeenCalledWith("delete_entry", { path: "/p/b.ts" });

    expect(await copyWorkspaceEntry("/p/a.ts", "/p/dst")).toBe("/p/dst/a.ts");
    expect(mockedInvoke).toHaveBeenCalledWith("copy_entry", { srcPath: "/p/a.ts", destDir: "/p/dst" });

    await revealInFileExplorer("/p/dst");
    expect(mockedInvoke).toHaveBeenCalledWith("reveal_in_explorer", { path: "/p/dst" });

    const search = await searchWorkspaceFiles("TODO", true, true);
    expect(search.totalMatches).toBe(0);
    expect(mockedInvoke).toHaveBeenCalledWith("search_workspace", {
      query: "TODO",
      caseSensitive: true,
      wholeWord: true,
    });

    expect(await pickFolderDialog()).toBe("D:\\workspace");
    expect(await pickFolderDialog()).toBeNull();
    expect(await pickFileDialog()).toBe("D:\\workspace\\a.ts");
    expect(await pickFileDialog()).toBeNull();
    expect(await pickSaveFileDialog("/p/x.ts")).toBe("D:\\workspace\\save.ts");
    expect(await pickSaveFileDialog()).toBeNull();
  });
});
