import { create } from "zustand";
import { UnlistenFn } from "@tauri-apps/api/event";
import {
  DapAdapterInfo,
  DapControlAction,
  DapDisassembledInstruction,
  DapFileBreakpoints,
  DapMemoryReadResult,
  DapLaunchConfig,
  DapScope,
  DapStackFrame,
  DapThread,
  DapVariable,
  dapControl,
  dapDisassemble,
  dapEvaluate,
  dapGetState,
  dapGetVariables,
  dapInitLaunchJson,
  dapInstallAdapter,
  dapListAdapters,
  dapLoadLaunchConfigs,
  dapReadMemory,
  dapSetBreakpoints,
  dapSetExceptionBreakpoints,
  dapSetVariable,
  dapStartSession,
  dapLanguageToAdapterType,
  detectDapLanguage,
  findMatchingLaunchConfig,
  isSupportedDapLanguage,
  listenDapEvents,
} from "@/lib/dap";
import { ptyWrite } from "@/lib/terminal";
import { useWorkspaceStore } from "@/store/workspaceStore";

export type DebugSessionStatus =
  | "idle"
  | "launching"
  | "running"
  | "paused"
  | "terminated";

export interface BreakpointEntry {
  id: string;
  path: string;
  line: number;
  enabled: boolean;
  verified: boolean;
  condition?: string;
  hitCondition?: string;
  logMessage?: string;
}

export interface WatchEntry {
  id: string;
  expression: string;
  value: string | null;
  varType: string | null;
  error?: string | null;
}

export interface DebugConsoleEntry {
  id: string;
  kind: "stdout" | "stderr" | "system" | "input" | "result" | "error";
  text: string;
  timestamp: number;
}

export interface ExceptionFilterState {
  raised: boolean;
  uncaught: boolean;
}

const BP_STORAGE_KEY = "buz.dap.breakpoints.v1";
const EX_STORAGE_KEY = "buz.dap.exception_filters.v1";

function loadPersistedBreakpoints(): Record<string, BreakpointEntry[]> {
  try {
    const raw = localStorage.getItem(BP_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") return parsed;
  } catch {
    // ignore storage errors
  }
  return {};
}

function persistBreakpoints(map: Record<string, BreakpointEntry[]>) {
  try {
    localStorage.setItem(BP_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function loadPersistedExceptionFilters(): ExceptionFilterState {
  try {
    const raw = localStorage.getItem(EX_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return {
          raised: Boolean(parsed.raised),
          uncaught: parsed.uncaught !== false,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { raised: false, uncaught: true };
}

function persistExceptionFilters(state: ExceptionFilterState) {
  try {
    localStorage.setItem(EX_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

function activeExceptionFilterIds(state: ExceptionFilterState): string[] {
  const filters: string[] = [];
  if (state.raised) filters.push("raised");
  if (state.uncaught) filters.push("uncaught");
  return filters;
}

export function stripWindowsVerbatimPrefix(raw: string): string {
  if (raw.startsWith("\\\\?\\UNC\\")) {
    return "\\\\" + raw.slice(8);
  }
  if (raw.startsWith("\\\\?\\")) {
    return raw.slice(4);
  }
  return raw;
}

function isWindowsPathOrHost(cwd: string, rawArgs: string[]): boolean {
  const sample = cwd || rawArgs[0] || "";
  if (/^[a-zA-Z]:[\\/]/.test(sample) || sample.startsWith("\\\\")) return true;
  if (typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent)) {
    return true;
  }
  return false;
}

function psQuote(arg: string): string {
  return `'${arg.replace(/'/g, "''")}'`;
}

function posixQuote(arg: string): string {
  if (!arg) return "''";
  if (/^[a-zA-Z0-9_./:\=-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

export function buildRunInTerminalCommand(
  cwd: string,
  rawArgs: string[],
  env?: Record<string, string>
): string {
  const cleanCwd = stripWindowsVerbatimPrefix(cwd.trim());
  const cleanArgs = rawArgs.map((a) => stripWindowsVerbatimPrefix(a));
  if (cleanArgs.length === 0) return "";

  const envEntries = Object.entries(env ?? {}).filter(
    ([k, v]) => k.trim().length > 0 && v !== undefined && v !== null
  );

  if (isWindowsPathOrHost(cleanCwd, cleanArgs)) {
    const [exe, ...rest] = cleanArgs;
    const cmdLine = `& ${psQuote(exe)}${rest.length > 0 ? " " + rest.map(psQuote).join(" ") : ""}`;
    const parts: string[] = [];
    if (cleanCwd) parts.push(`Set-Location -LiteralPath ${psQuote(cleanCwd)}`);
    for (const [k, v] of envEntries) {
      parts.push(`$env:${k}=${psQuote(String(v))}`);
    }
    parts.push(cmdLine);
    for (const [k] of envEntries) {
      parts.push(`Remove-Item -Path Env:${k} -ErrorAction SilentlyContinue`);
    }
    return parts.join("; ");
  }

  const envPrefix = envEntries
    .map(([k, v]) => `${k}=${posixQuote(String(v))}`)
    .join(" ");
  const cmdLine = `${envPrefix ? `${envPrefix} ` : ""}${cleanArgs.map(posixQuote).join(" ")}`;
  return cleanCwd ? `cd ${posixQuote(cleanCwd)} && ${cmdLine}` : cmdLine;
}

let eventUnlisten: UnlistenFn | null = null;
let activeRunInTerminal = false;
let consoleSeq = 1;
let watchSeq = 1;

interface DapStoreState {
  status: DebugSessionStatus;
  sessionId: string | null;
  adapterId: string | null;
  adapterLabel: string | null;
  programPath: string | null;
  activeThreadId: number;
  activeFrameId: number | null;
  activeFilePath: string | null;
  activeLine: number | null;
  stopReason: string | null;
  stopDescription: string | null;
  lastError: string | null;

  adapters: DapAdapterInfo[];
  launchConfigs: DapLaunchConfig[];
  launchConfigPath: string | null;
  launchConfigExists: boolean;
  selectedLaunchConfigName: string | null;
  exceptionFilters: ExceptionFilterState;
  installingAdapterId: string | null;
  installMessage: string | null;
  installSuccess: boolean | null;

  breakpointsByPath: Record<string, BreakpointEntry[]>;
  threads: DapThread[];
  stackFrames: DapStackFrame[];
  scopes: DapScope[];
  childrenByRef: Record<number, DapVariable[]>;
  watches: WatchEntry[];
  consoleEntries: DebugConsoleEntry[];
  disassembly: DapDisassembledInstruction[];
  memoryDump: DapMemoryReadResult | null;

  loadAdapters: () => Promise<void>;
  loadLaunchConfigs: () => Promise<void>;
  initLaunchJson: () => Promise<string | null>;
  setSelectedLaunchConfig: (name: string) => void;
  toggleExceptionFilter: (filter: keyof ExceptionFilterState) => Promise<void>;
  installAdapter: (adapterId: string) => Promise<void>;

  toggleBreakpoint: (path: string, line: number) => Promise<void>;
  toggleBreakpointEnabled: (path: string, line: number) => Promise<void>;
  updateBreakpointConfig: (
    path: string,
    line: number,
    config: { condition?: string; hitCondition?: string; logMessage?: string }
  ) => Promise<void>;
  removeBreakpoint: (path: string, line: number) => Promise<void>;
  clearAllBreakpoints: () => Promise<void>;

  startDebugging: (params: {
    programPath: string;
    sourceContent?: string;
  }) => Promise<void>;
  sendControl: (action: DapControlAction) => Promise<void>;
  selectThread: (threadId: number) => Promise<void>;
  selectFrame: (frameId: number) => void;
  expandVariable: (variablesReference: number) => Promise<DapVariable[]>;
  setVariableValue: (
    scopeRef: number,
    name: string,
    newValue: string
  ) => Promise<void>;

  addWatch: (expression: string) => Promise<void>;
  removeWatch: (id: string) => void;
  refreshWatches: () => Promise<void>;

  evalConsole: (expression: string) => Promise<void>;
  clearConsole: () => void;
  loadMemoryAndDisassembly: () => Promise<void>;
  buildAskBuzPrompt: (sourceSnippet?: string) => string;
}

export const useDapStore = create<DapStoreState>((set, get) => ({
  status: "idle",
  sessionId: null,
  adapterId: null,
  adapterLabel: null,
  programPath: null,
  activeThreadId: 1,
  activeFrameId: null,
  activeFilePath: null,
  activeLine: null,
  stopReason: null,
  stopDescription: null,
  lastError: null,

  adapters: [],
  launchConfigs: [],
  launchConfigPath: null,
  launchConfigExists: false,
  selectedLaunchConfigName: null,
  exceptionFilters: loadPersistedExceptionFilters(),
  installingAdapterId: null,
  installMessage: null,
  installSuccess: null,

  breakpointsByPath: loadPersistedBreakpoints(),
  threads: [],
  stackFrames: [],
  scopes: [],
  childrenByRef: {},
  watches: [],
  consoleEntries: [],
  disassembly: [],
  memoryDump: null,

  loadAdapters: async () => {
    try {
      const adapters = await dapListAdapters();
      set({ adapters });
    } catch {
      // keep existing
    }
  },

  loadLaunchConfigs: async () => {
    try {
      const res = await dapLoadLaunchConfigs();
      const prevSelected = get().selectedLaunchConfigName;
      const stillValid = res.configurations.some((c) => c.name === prevSelected);
      let nextSelected = stillValid ? prevSelected : null;
      if (!nextSelected) {
        const ws = useWorkspaceStore.getState();
        const activeTab = ws.openTabs.find((t) => t.id === ws.activeTabId && t.kind === "file");
        const targetPath = get().programPath ?? activeTab?.path ?? null;
        if (targetPath) {
          const matched = findMatchingLaunchConfig(
            res.configurations,
            detectDapLanguage(targetPath)
          );
          if (matched) nextSelected = matched.name;
        }
      }
      set({
        launchConfigs: res.configurations,
        launchConfigPath: res.path,
        launchConfigExists: res.exists,
        selectedLaunchConfigName: nextSelected ?? res.configurations[0]?.name ?? null,
      });
    } catch {
      // keep existing
    }
  },

  initLaunchJson: async () => {
    try {
      const res = await dapInitLaunchJson();
      set({
        launchConfigs: res.configurations,
        launchConfigPath: res.path,
        launchConfigExists: res.exists,
        selectedLaunchConfigName:
          get().selectedLaunchConfigName ?? res.configurations[0]?.name ?? null,
      });
      return res.path;
    } catch (err) {
      set({ lastError: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  setSelectedLaunchConfig: (name) => {
    set({ selectedLaunchConfigName: name });
  },

  toggleExceptionFilter: async (filter) => {
    const prev = get().exceptionFilters;
    const next: ExceptionFilterState = {
      ...prev,
      [filter]: !prev[filter],
    };
    persistExceptionFilters(next);
    set({ exceptionFilters: next });

    const { sessionId, status } = get();
    if (sessionId && (status === "running" || status === "paused")) {
      try {
        await dapSetExceptionBreakpoints(sessionId, activeExceptionFilterIds(next));
      } catch {
        // ignore live sync error
      }
    }
  },

  installAdapter: async (adapterId) => {
    set({
      installingAdapterId: adapterId,
      installMessage: null,
      installSuccess: null,
    });
    try {
      const res = await dapInstallAdapter(adapterId);
      set({
        installingAdapterId: null,
        installMessage: res.message,
        installSuccess: res.success,
        adapters: res.adapters,
      });
    } catch (err) {
      set({
        installingAdapterId: null,
        installMessage: err instanceof Error ? err.message : String(err),
        installSuccess: false,
      });
    }
  },

  toggleBreakpoint: async (path, line) => {
    const prev = get().breakpointsByPath;
    const list = prev[path] ?? [];
    const exists = list.some((b) => b.line === line);
    const nextList = exists
      ? list.filter((b) => b.line !== line)
      : [
          ...list,
          {
            id: `${path}:${line}`,
            path,
            line,
            enabled: true,
            verified: true,
          },
        ].sort((a, b) => a.line - b.line);

    const nextMap = { ...prev };
    if (nextList.length === 0) {
      delete nextMap[path];
    } else {
      nextMap[path] = nextList;
    }
    persistBreakpoints(nextMap);
    set({ breakpointsByPath: nextMap });

    const { sessionId, status } = get();
    if (sessionId && (status === "running" || status === "paused")) {
      try {
        const res = await dapSetBreakpoints(
          sessionId,
          path,
          nextList
            .filter((b) => b.enabled)
            .map((b) => ({
              line: b.line,
              condition: b.condition ?? null,
              hitCondition: b.hitCondition ?? null,
              logMessage: b.logMessage ?? null,
            }))
        );
        const verifiedMap = new Map(res.map((r) => [r.line, r.verified]));
        const synced = nextList.map((b) => ({
          ...b,
          verified: verifiedMap.get(b.line) ?? b.verified,
        }));
        const updated = { ...get().breakpointsByPath, [path]: synced };
        persistBreakpoints(updated);
        set({ breakpointsByPath: updated });
      } catch {
        // ignore live sync error
      }
    }
  },

  toggleBreakpointEnabled: async (path, line) => {
    const prev = get().breakpointsByPath;
    const list = (prev[path] ?? []).map((b) =>
      b.line === line ? { ...b, enabled: !b.enabled } : b
    );
    const nextMap = { ...prev, [path]: list };
    persistBreakpoints(nextMap);
    set({ breakpointsByPath: nextMap });

    const { sessionId, status } = get();
    if (sessionId && (status === "running" || status === "paused")) {
      try {
        await dapSetBreakpoints(
          sessionId,
          path,
          list
            .filter((b) => b.enabled)
            .map((b) => ({
              line: b.line,
              condition: b.condition ?? null,
              hitCondition: b.hitCondition ?? null,
              logMessage: b.logMessage ?? null,
            }))
        );
      } catch {
        // ignore
      }
    }
  },

  updateBreakpointConfig: async (path, line, config) => {
    const prev = get().breakpointsByPath;
    const list = (prev[path] ?? []).map((b) =>
      b.line === line
        ? {
            ...b,
            condition: config.condition?.trim() || undefined,
            hitCondition: config.hitCondition?.trim() || undefined,
            logMessage: config.logMessage?.trim() || undefined,
          }
        : b
    );
    const nextMap = { ...prev, [path]: list };
    persistBreakpoints(nextMap);
    set({ breakpointsByPath: nextMap });

    const { sessionId, status } = get();
    if (sessionId && (status === "running" || status === "paused")) {
      try {
        await dapSetBreakpoints(
          sessionId,
          path,
          list
            .filter((b) => b.enabled)
            .map((b) => ({
              line: b.line,
              condition: b.condition ?? null,
              hitCondition: b.hitCondition ?? null,
              logMessage: b.logMessage ?? null,
            }))
        );
      } catch {
        // ignore
      }
    }
  },

  removeBreakpoint: async (path, line) => {
    const prev = get().breakpointsByPath;
    const list = (prev[path] ?? []).filter((b) => b.line !== line);
    const nextMap = { ...prev };
    if (list.length === 0) delete nextMap[path];
    else nextMap[path] = list;
    persistBreakpoints(nextMap);
    set({ breakpointsByPath: nextMap });

    const { sessionId, status } = get();
    if (sessionId && (status === "running" || status === "paused")) {
      try {
        await dapSetBreakpoints(
          sessionId,
          path,
          list
            .filter((b) => b.enabled)
            .map((b) => ({
              line: b.line,
              condition: b.condition ?? null,
              hitCondition: b.hitCondition ?? null,
              logMessage: b.logMessage ?? null,
            }))
        );
      } catch {
        // ignore
      }
    }
  },

  clearAllBreakpoints: async () => {
    const prevPaths = Object.keys(get().breakpointsByPath);
    persistBreakpoints({});
    set({ breakpointsByPath: {} });

    const { sessionId, status } = get();
    if (sessionId && (status === "running" || status === "paused")) {
      for (const path of prevPaths) {
        try {
          await dapSetBreakpoints(sessionId, path, []);
        } catch {
          // ignore
        }
      }
    }
  },

  startDebugging: async ({ programPath, sourceContent }) => {
    const existing = get().sessionId;
    if (existing) {
      try {
        await dapControl(existing, "stop");
      } catch {
        // ignore
      }
      if (activeRunInTerminal) {
        activeRunInTerminal = false;
        try {
          await ptyWrite("\x03");
          await new Promise((resolve) => setTimeout(resolve, 200));
        } catch {
          // ignore
        }
      }
    }

    const pushLog = (kind: DebugConsoleEntry["kind"], text: string) => {
      set((s) => ({
        consoleEntries: [
          ...s.consoleEntries.slice(-200),
          { id: `dbg-${consoleSeq++}`, kind, text, timestamp: Date.now() },
        ],
      }));
    };

    if (get().launchConfigs.length === 0) {
      await get().loadLaunchConfigs();
    }
    const allConfigs = get().launchConfigs;
    let selectedCfg =
      allConfigs.find((c) => c.name === get().selectedLaunchConfigName) ?? null;
    const isAttach = selectedCfg?.request === "attach";
    const language = isAttach
      ? (selectedCfg?.type?.toLowerCase() === "node" ? "javascript" : "python")
      : detectDapLanguage(programPath);

    if (!isAttach && !isSupportedDapLanguage(language)) {
      const fileName = programPath.split(/[\\/]/).pop() ?? programPath;
      const langLabel =
        language === "unknown"
          ? "this file type"
          : language.charAt(0).toUpperCase() + language.slice(1);
      set({
        status: "idle",
        lastError: `Interactive DAP debugging is not yet available for ${langLabel} (${fileName}). Supported DAP languages: Python (debugpy), Java (JDWP/JDB), C/C++/Rust (GDB/LLDB), and JS/TS (js-debug). Use Run to execute ${fileName}.`,
      });
      return;
    }

    // Auto-match launch config to the active file's language so the dropdown always reflects the active debugger
    if (!isAttach) {
      const expectedType = dapLanguageToAdapterType(language);
      if (expectedType && (!selectedCfg || selectedCfg.type.toLowerCase() !== expectedType)) {
        const matched = findMatchingLaunchConfig(allConfigs, language);
        if (matched) {
          selectedCfg = matched;
          set({ selectedLaunchConfigName: matched.name });
        }
      }
    }
    set({
      status: "launching",
      sessionId: null,
      lastError: null,
      programPath,
      activeThreadId: 1,
      activeFrameId: null,
      activeFilePath: null,
      activeLine: null,
      stopReason: null,
      stopDescription: null,
      threads: [],
      stackFrames: [],
      scopes: [],
      childrenByRef: {},
      consoleEntries: [],
      disassembly: [],
      memoryDump: null,
    });
    pushLog(
      "system",
      `Starting DAP debug session for ${programPath.split(/[\\/]/).pop() ?? programPath} (${language})${selectedCfg ? ` [${selectedCfg.name}]` : ""}...`
    );

    if (!eventUnlisten) {
      eventUnlisten = await listenDapEvents(async (ev) => {
        const curSession = get().sessionId;
        if (curSession && ev.sessionId !== curSession) return;

        if (ev.event === "runInTerminal") {
          const rawArgs = Array.isArray(ev.body.args)
            ? (ev.body.args as unknown[]).map(String)
            : [];
          const cwd = typeof ev.body.cwd === "string" ? ev.body.cwd : "";
          const envObj =
            ev.body.env && typeof ev.body.env === "object" && !Array.isArray(ev.body.env)
              ? Object.fromEntries(
                  Object.entries(ev.body.env as Record<string, unknown>).map(([k, v]) => [
                    k,
                    String(v ?? ""),
                  ])
                )
              : undefined;
          if (rawArgs.length > 0) {
            const ws = useWorkspaceStore.getState();
            const wasClosed = !ws.showTerminal;
            if (wasClosed) {
              ws.toggleTerminal();
            }
            const fullCmd = buildRunInTerminalCommand(cwd, rawArgs, envObj);
            activeRunInTerminal = true;
            pushLog("system", `[Integrated Terminal] ${fullCmd}`);
            const writeWhenReady = async () => {
              for (let attempt = 0; attempt < 25; attempt++) {
                try {
                  // Interrupt any prior process still waiting on stdin (e.g. Scanner/scanf/input)
                  if (!wasClosed) {
                    await ptyWrite("\x03");
                    await new Promise((resolve) => setTimeout(resolve, 180));
                  }
                  await ptyWrite(`${fullCmd}\r`);
                  return;
                } catch {
                  await new Promise((resolve) => setTimeout(resolve, 150));
                }
              }
            };
            if (wasClosed) {
              setTimeout(() => {
                void writeWhenReady();
              }, 600);
            } else {
              void writeWhenReady();
            }
          }
          return;
        }

        if (ev.event === "output") {
          const category = String(ev.body.category ?? "stdout");
          const outText = String(ev.body.output ?? "").replace(/\r?\n$/, "");
          if (outText) {
            pushLog(category === "stderr" ? "stderr" : "stdout", outText);
          }
          return;
        }

        if (ev.event === "stopped") {
          const reason = String(ev.body.reason ?? "step");
          const description =
            typeof ev.body.description === "string" ? ev.body.description : null;
          const threadId = Number(ev.body.threadId ?? 1);
          try {
            const snap = await dapGetState(ev.sessionId, threadId);
            const top = snap.frames[0] ?? null;
            set({
              status: "paused",
              sessionId: ev.sessionId,
              lastError: null,
              activeThreadId: snap.threadId,
              threads: snap.threads ?? [{ id: snap.threadId, name: 'MainThread' }],
              activeFrameId: top?.id ?? null,
              activeFilePath: top?.sourcePath ?? get().programPath,
              activeLine: top?.line ?? null,
              stopReason: reason,
              stopDescription: description,
              stackFrames: snap.frames,
              scopes: snap.scopes,
              childrenByRef: {},
            });
            await get().refreshWatches();
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            // Ignore transient 'notStopped' race right after attach -> auto-continue
            if (/notStopped/i.test(msg)) {
              return;
            }
            set({
              status: "paused",
              stopReason: reason,
              stopDescription: description,
              lastError: msg,
            });
          }
          return;
        }

        if (ev.event === "continued") {
          set({
            status: "running",
            lastError: null,
            activeLine: null,
            stopReason: null,
            stopDescription: null,
          });
          return;
        }

        if (ev.event === "terminated" || ev.event === "exited") {
          pushLog("system", "Debug session ended.");
          set({
            status: "idle",
            sessionId: null,
            activeLine: null,
            activeFilePath: null,
            activeFrameId: null,
            stopReason: null,
            stopDescription: null,
            threads: [],
            stackFrames: [],
            scopes: [],
            childrenByRef: {},
            disassembly: [],
            memoryDump: null,
          });
        }
      });
    }

    const bpMap = get().breakpointsByPath;
    const fileBreakpoints: DapFileBreakpoints[] = Object.entries(bpMap)
      .map(([path, items]) => ({
        path,
        breakpoints: items
          .filter((b) => b.enabled)
          .map((b) => ({
            line: b.line,
            condition: b.condition ?? null,
            hitCondition: b.hitCondition ?? null,
            logMessage: b.logMessage ?? null,
          })),
      }))
      .filter((fb) => fb.breakpoints.length > 0);

    const activeExFilters = activeExceptionFilterIds(get().exceptionFilters);

    try {
      const started = await dapStartSession({
        program: programPath,
        language,
        breakpoints: fileBreakpoints,
        exceptionFilters: activeExFilters,
        launchConfig: selectedCfg,
        sourceContent,
      });

      set((s) => ({
        sessionId: started.sessionId,
        adapterId: started.adapterId,
        adapterLabel: started.adapterLabel,
        status: s.status === "launching" ? "running" : s.status,
      }));
      pushLog("system", `Attached via ${started.adapterLabel}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushLog("error", msg);
      set({
        status: "idle",
        sessionId: null,
        lastError: msg,
      });
    }
  },

  sendControl: async (action) => {
    const { sessionId, activeThreadId } = get();
    if (!sessionId) return;
    if (action !== "stop" && action !== "pause") {
      set({ status: "running", stopReason: null, stopDescription: null });
    }
    try {
      await dapControl(sessionId, action, activeThreadId);
      if (action === "stop") {
        if (activeRunInTerminal) {
          activeRunInTerminal = false;
          try {
            await ptyWrite("\x03");
          } catch {
            // ignore
          }
        }
        set({
          status: "idle",
          sessionId: null,
          activeLine: null,
          activeFilePath: null,
          activeFrameId: null,
          stopReason: null,
          stopDescription: null,
          stackFrames: [],
          scopes: [],
          childrenByRef: {},
        });
      }
    } catch (err) {
      set({ lastError: err instanceof Error ? err.message : String(err) });
    }
  },

  selectThread: async (threadId) => {
    const { sessionId, status } = get();
    if (!sessionId || status !== "paused") return;
    try {
      const snap = await dapGetState(sessionId, threadId);
      const top = snap.frames[0] ?? null;
      set({
        activeThreadId: snap.threadId,
        threads: snap.threads ?? get().threads,
        activeFrameId: top?.id ?? null,
        activeFilePath: top?.sourcePath ?? get().activeFilePath,
        activeLine: top?.line ?? get().activeLine,
        stackFrames: snap.frames,
        scopes: snap.scopes,
        childrenByRef: {},
      });
      await get().refreshWatches();
    } catch (err) {
      set({ lastError: err instanceof Error ? err.message : String(err) });
    }
  },

  selectFrame: (frameId) => {
    const frame = get().stackFrames.find((f) => f.id === frameId);
    if (!frame) return;
    set({
      activeFrameId: frame.id,
      activeFilePath: frame.sourcePath ?? get().activeFilePath,
      activeLine: frame.line,
    });
    void get().refreshWatches();
  },

  expandVariable: async (variablesReference) => {
    const { sessionId, childrenByRef } = get();
    if (!sessionId || variablesReference <= 0) return [];
    if (childrenByRef[variablesReference]) {
      return childrenByRef[variablesReference];
    }
    try {
      const children = await dapGetVariables(sessionId, variablesReference);
      set((s) => ({
        childrenByRef: { ...s.childrenByRef, [variablesReference]: children },
      }));
      return children;
    } catch {
      return [];
    }
  },

  setVariableValue: async (scopeRef, name, newValue) => {
    const { sessionId, activeThreadId } = get();
    if (!sessionId) return;
    try {
      await dapSetVariable(sessionId, scopeRef, name, newValue);
      const snap = await dapGetState(sessionId, activeThreadId);
      set({ scopes: snap.scopes, childrenByRef: {} });
      await get().refreshWatches();
    } catch (err) {
      set({ lastError: err instanceof Error ? err.message : String(err) });
    }
  },

  addWatch: async (expression) => {
    const expr = expression.trim();
    if (!expr) return;
    const id = `watch-${watchSeq++}`;
    set((s) => ({
      watches: [...s.watches, { id, expression: expr, value: null, varType: null }],
    }));
    await get().refreshWatches();
  },

  removeWatch: (id) => {
    set((s) => ({ watches: s.watches.filter((w) => w.id !== id) }));
  },

  refreshWatches: async () => {
    const { sessionId, activeFrameId, watches, status } = get();
    if (!sessionId || status !== "paused" || watches.length === 0) return;

    const updated = await Promise.all(
      watches.map(async (w) => {
        try {
          const res = await dapEvaluate(
            sessionId,
            w.expression,
            activeFrameId ?? undefined,
            "watch"
          );
          return { ...w, value: res.result, varType: res.varType, error: null };
        } catch (err) {
          return {
            ...w,
            value: null,
            varType: null,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      })
    );
    set({ watches: updated });
  },

  evalConsole: async (expression) => {
    const expr = expression.trim();
    if (!expr) return;
    const push = (kind: DebugConsoleEntry["kind"], text: string) => {
      set((s) => ({
        consoleEntries: [
          ...s.consoleEntries.slice(-200),
          { id: `dbg-${consoleSeq++}`, kind, text, timestamp: Date.now() },
        ],
      }));
    };
    push("input", `> ${expr}`);
    const { sessionId, activeFrameId } = get();
    if (!sessionId) {
      push("error", "Start a debug session first to evaluate expressions.");
      return;
    }
    try {
      const res = await dapEvaluate(
        sessionId,
        expr,
        activeFrameId ?? undefined,
        "repl"
      );
      push("result", res.varType ? `${res.result} (${res.varType})` : res.result);
    } catch (err) {
      push("error", err instanceof Error ? err.message : String(err));
    }
  },

  clearConsole: () => set({ consoleEntries: [] }),

  loadMemoryAndDisassembly: async () => {
    const { sessionId, status } = get();
    if (!sessionId || status !== "paused") return;
    try {
      const [disassembly, memoryDump] = await Promise.all([
        dapDisassemble(sessionId, "0x00401000", 12),
        dapReadMemory(sessionId, "0x7FFDF000", 48),
      ]);
      set({ disassembly, memoryDump });
    } catch {
      // adapter may not support disassemble/readMemory
    }
  },

  buildAskBuzPrompt: (sourceSnippet) => {
    const {
      activeFilePath,
      programPath,
      activeLine,
      stopReason,
      stopDescription,
      stackFrames,
      scopes,
      consoleEntries,
    } = get();

    const fileName =
      (activeFilePath ?? programPath)?.split(/[\\/]/).pop() ?? "current file";
    const locals = scopes[0]?.variables ?? [];
    const localsText =
      locals.length > 0
        ? locals
            .slice(0, 20)
            .map((v) => `- ${v.name}${v.varType ? ` (${v.varType})` : ""} = ${v.value}`)
            .join("\n")
        : "(no local variables in scope)";
    const stackText =
      stackFrames.length > 0
        ? stackFrames
            .slice(0, 8)
            .map((f, i) => `${i + 1}. ${f.name} at ${f.sourceName ?? fileName}:${f.line}`)
            .join("\n")
        : "(no stack frames)";
    const recentLogs = consoleEntries
      .slice(-6)
      .map((e) => `[${e.kind}] ${e.text}`)
      .join("\n");

    const reasonText = stopDescription
      ? `${stopReason ?? "exception"}: ${stopDescription}`
      : (stopReason ?? "pause");

    return [
      `I'm paused in the DAP debugger at **${fileName}:${activeLine ?? "?"}** (reason: \`${reasonText}\`).`,
      `Explain what is happening right now, check if any variable state looks buggy or unexpected, and guide me on the next step.`,
      "",
      "### Live Local Variables",
      localsText,
      "",
      "### Call Stack",
      stackText,
      recentLogs ? `\n### Recent Debug Console\n\`\`\`\n${recentLogs}\n\`\`\`` : "",
      sourceSnippet ? `\n### Active Code Context\n\`\`\`\n${sourceSnippet}\n\`\`\`` : "",
    ]
      .filter(Boolean)
      .join("\n");
  },
}));
