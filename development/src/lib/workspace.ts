import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { isTauriRuntime } from "@/lib/config";

export interface FileNode {
  name: string;
  path: string;
  is_dir: boolean;
  children?: FileNode[];
}

const mockFiles = new Map<string, string>();

export async function listWorkspaceFiles(rootPath: string): Promise<FileNode[]> {
  if (!isTauriRuntime()) {
    const base: FileNode[] = [
      {
        name: "src",
        path: `${rootPath}/src`,
        is_dir: true,
        children: [
          { name: "main.py", path: `${rootPath}/src/main.py`, is_dir: false },
          { name: "utils.py", path: `${rootPath}/src/utils.py`, is_dir: false },
        ],
      },
      { name: "PLAN.md", path: `${rootPath}/PLAN.md`, is_dir: false },
    ];
    for (const fullPath of mockFiles.keys()) {
      if (fullPath.startsWith(`${rootPath}/`)) {
        const rel = fullPath.slice(rootPath.length + 1);
        if (!rel.includes("/") && !base.some((n) => n.path === fullPath)) {
          base.push({ name: rel, path: fullPath, is_dir: false });
        }
      }
    }
    return base;
  }
  return invoke<FileNode[]>("list_workspace_files", { rootPath });
}

export async function readWorkspaceFile(path: string): Promise<string> {
  if (!isTauriRuntime()) {
    if (mockFiles.has(path)) {
      return mockFiles.get(path) ?? "";
    }
    return `# Preview file: ${path}\n`;
  }
  return invoke<string>("read_file", { path });
}

export async function writeWorkspaceFile(path: string, content: string): Promise<void> {
  if (!isTauriRuntime()) {
    mockFiles.set(path, content);
    return;
  }
  await invoke("write_file", { path, content });
}

export async function createWorkspaceFolder(path: string): Promise<string> {
  if (!isTauriRuntime()) {
    return path;
  }
  return invoke<string>("create_folder", { path });
}

export async function renameWorkspaceEntry(
  oldPath: string,
  newPath: string
): Promise<string> {
  if (!isTauriRuntime()) {
    const val = mockFiles.get(oldPath);
    if (val !== undefined) {
      mockFiles.delete(oldPath);
      mockFiles.set(newPath, val);
    }
    return newPath;
  }
  return invoke<string>("rename_entry", { oldPath, newPath });
}

export async function deleteWorkspaceEntry(path: string): Promise<void> {
  if (!isTauriRuntime()) {
    mockFiles.delete(path);
    return;
  }
  await invoke("delete_entry", { path });
}

export async function copyWorkspaceEntry(
  srcPath: string,
  destDir: string
): Promise<string> {
  if (!isTauriRuntime()) {
    const name = basename(srcPath);
    const target = `${destDir.replace(/[\/]+$/, "")}/${name}`;
    const val = mockFiles.get(srcPath);
    if (val !== undefined) mockFiles.set(target, val);
    return target;
  }
  return invoke<string>("copy_entry", { srcPath, destDir });
}

export async function revealInFileExplorer(path: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("reveal_in_explorer", { path });
}

export async function pickFolderDialog(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return "/demo-project";
  }
  const selected = await open({ directory: true, multiple: false, title: "Open Project Folder" });
  return typeof selected === "string" ? selected : null;
}

export async function pickFileDialog(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return "/demo-project/src/main.py";
  }
  const selected = await open({ directory: false, multiple: false, title: "Open File" });
  return typeof selected === "string" ? selected : null;
}

export async function pickSaveFileDialog(defaultPath?: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    return defaultPath || "/demo-project/untitled.txt";
  }
  const selected = await save({
    title: "Save File As",
    defaultPath,
  });
  return typeof selected === "string" ? selected : null;
}

export function basename(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/").replace(/\/+$/, "");
  const parts = normalized.split("/");
  return parts[parts.length - 1] || filePath;
}

function normalizeSlashes(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

/**
 * Returns true if a project-relative path points to sensitive internals/secrets
 * (`.git`, `.env*`, private keys) that AI agents must not read automatically.
 */
export function isProtectedWorkspacePath(relPath: string): boolean {
  const segments = normalizeSlashes(relPath)
    .split("/")
    .filter(Boolean)
    .map((seg) => seg.toLowerCase());
  return segments.some(
    (seg) =>
      seg === ".git" ||
      seg === ".env" ||
      seg.startsWith(".env.") ||
      seg.endsWith(".pem") ||
      seg.endsWith(".key") ||
      seg === "id_rsa" ||
      seg === "id_ed25519"
  );
}

/**
 * Resolves `filePath` to a safe project-relative path when it is strictly inside `rootPath`
 * (case-insensitive for Windows drive letters, rejecting `..` traversal and protected files).
 * Returns `null` if no workspace is open or the file is outside/protected.
 */
export function toSafeRelativeWorkspacePath(
  filePath: string | null | undefined,
  rootPath: string | null | undefined
): string | null {
  if (!filePath || !rootPath) return null;
  const normFile = normalizeSlashes(filePath.trim());
  const normRoot = normalizeSlashes(rootPath.trim());
  if (!normFile || !normRoot) return null;

  const isWin = /^[a-zA-Z]:\//.test(normRoot) || /^[a-zA-Z]:\//.test(normFile);
  const cmpFile = isWin ? normFile.toLowerCase() : normFile;
  const cmpRoot = isWin ? normRoot.toLowerCase() : normRoot;

  if (cmpFile !== cmpRoot && !cmpFile.startsWith(`${cmpRoot}/`)) {
    return null;
  }

  const rel = normFile.slice(normRoot.length).replace(/^\/+/, "");
  if (!rel) return null;

  const parts = rel.split("/");
  if (parts.some((seg) => seg === ".." || seg === ".")) {
    return null;
  }
  if (isProtectedWorkspacePath(rel)) {
    return null;
  }
  return rel;
}

export interface SearchMatch {
  line: number;
  column: number;
  matchLen: number;
  preview: string;
}

export interface SearchFileResult {
  path: string;
  relativePath: string;
  matches: SearchMatch[];
}

export interface WorkspaceSearchResult {
  files: SearchFileResult[];
  totalMatches: number;
  truncated: boolean;
}

export async function searchWorkspaceFiles(
  query: string,
  caseSensitive = false,
  wholeWord = false
): Promise<WorkspaceSearchResult> {
  return invoke<WorkspaceSearchResult>("search_workspace", {
    query,
    caseSensitive,
    wholeWord,
  });
}
