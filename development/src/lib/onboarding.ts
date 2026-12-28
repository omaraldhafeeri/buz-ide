import { invoke } from "@tauri-apps/api/core";
import { isTauriRuntime } from "@/lib/config";

export type LearningTrackId = "cpp" | "python" | "java" | "web";

export interface ToolchainStatus {
  id: string;
  name: string;
  category: string;
  tracks: LearningTrackId[];
  available: boolean;
  version: string | null;
  installHint: string;
}

const PREVIEW_TOOLCHAINS: ToolchainStatus[] = [
  {
    id: "gcc",
    name: "GCC / G++ Compiler",
    category: "C / C++",
    tracks: ["cpp"],
    available: true,
    version: "gcc (WinLibs MinGW-w64) 14.2.0",
    installHint: "winget install BrechtSanders.WinLibs.POSIX.UCRT",
  },
  {
    id: "gdb",
    name: "GDB Debugger (14+ DAP)",
    category: "C / C++",
    tracks: ["cpp"],
    available: true,
    version: "GNU gdb 15.2",
    installHint: "Included with WinLibs MinGW-w64 (GCC + GDB)",
  },
  {
    id: "python",
    name: "Python 3 Runtime",
    category: "Python",
    tracks: ["python"],
    available: true,
    version: "Python 3.12.7",
    installHint: "winget install Python.Python.3.12",
  },
  {
    id: "debugpy",
    name: "Python Debugger (debugpy)",
    category: "Python",
    tracks: ["python"],
    available: false,
    version: null,
    installHint: "pip install debugpy",
  },
  {
    id: "jdk",
    name: "Java JDK (javac + jdb)",
    category: "Java",
    tracks: ["java"],
    available: true,
    version: "javac 21.0.5",
    installHint: "winget install EclipseAdoptium.Temurin.21.JDK",
  },
  {
    id: "node",
    name: "Node.js & npm",
    category: "Web / JS / TS",
    tracks: ["web"],
    available: true,
    version: "v20.18.0",
    installHint: "winget install OpenJS.NodeJS.LTS",
  },
  {
    id: "git",
    name: "Git Version Control",
    category: "Core",
    tracks: ["cpp", "python", "java", "web"],
    available: true,
    version: "git version 2.47.0",
    installHint: "winget install Git.Git",
  },
];

export async function detectToolchains(): Promise<ToolchainStatus[]> {
  if (!isTauriRuntime()) {
    return PREVIEW_TOOLCHAINS;
  }
  return invoke<ToolchainStatus[]>("detect_toolchains");
}
