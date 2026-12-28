import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import { writeWorkspaceFile } from "@/lib/workspace";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export interface DapAdapterInfo {
  id: string;
  label: string;
  languages: string[];
  command: string;
  args: string[];
  available: boolean;
  version: string | null;
  installHint: string;
}

export interface DapLaunchConfig {
  name: string;
  type: string;
  request: string;
  program: string;
  args: string[];
  cwd: string | null;
  env: Record<string, string>;
  console: string | null;
  stopOnEntry: boolean;
  preLaunchTask: string | null;
  host?: string | null;
  port?: number | null;
  processId?: number | null;
}

export interface DapDisassembledInstruction {
  address: string;
  instruction: string;
  symbol: string | null;
  line: number | null;
}

export interface DapMemoryReadResult {
  address: string;
  hexRows: string[];
  asciiRows: string[];
}

export interface DapLaunchConfigState {
  exists: boolean;
  path: string;
  configurations: DapLaunchConfig[];
}

export interface DapInstallResult {
  adapterId: string;
  success: boolean;
  message: string;
  adapters: DapAdapterInfo[];
}

export interface DapBreakpointInput {
  line: number;
  condition?: string | null;
  hitCondition?: string | null;
  logMessage?: string | null;
}

export interface DapBreakpointResult {
  line: number;
  verified: boolean;
  message: string | null;
}

export interface DapFileBreakpoints {
  path: string;
  breakpoints: DapBreakpointInput[];
}

export interface DapStartResponse {
  sessionId: string;
  adapterId: string;
  adapterLabel: string;
  capabilities: Record<string, unknown>;
}

export interface DapStackFrame {
  id: number;
  name: string;
  sourcePath: string | null;
  sourceName: string | null;
  line: number;
  column: number;
}

export interface DapVariable {
  name: string;
  value: string;
  varType: string | null;
  variablesReference: number;
}

export interface DapScope {
  name: string;
  variablesReference: number;
  expensive: boolean;
  variables: DapVariable[];
}

export interface DapThread {
  id: number;
  name: string;
}

export interface DapStateSnapshot {
  threadId: number;
  threads: DapThread[];
  frames: DapStackFrame[];
  scopes: DapScope[];
}

export interface DapEvaluateResult {
  result: string;
  varType: string | null;
  variablesReference: number;
}

export interface DapFrontendEvent {
  sessionId: string;
  event: string;
  body: Record<string, unknown>;
}

export type DapControlAction =
  | "continue"
  | "next"
  | "stepIn"
  | "stepOut"
  | "pause"
  | "stop";

export function defaultLaunchConfigurations(): DapLaunchConfig[] {
  return [
    {
      name: "Python: Current File (Integrated Terminal)",
      type: "python",
      request: "launch",
      program: "${file}",
      args: [],
      cwd: "${workspaceFolder}",
      env: {},
      console: "integratedTerminal",
      stopOnEntry: false,
      preLaunchTask: null,
    },
    {
      name: "Python: Current File (Internal Console)",
      type: "python",
      request: "launch",
      program: "${file}",
      args: [],
      cwd: "${workspaceFolder}",
      env: {},
      console: "internalConsole",
      stopOnEntry: false,
      preLaunchTask: null,
    },
    {
      name: "Python: Attach to Port (127.0.0.1:5678)",
      type: "python",
      request: "attach",
      program: "",
      args: [],
      cwd: "${workspaceFolder}",
      env: {},
      console: null,
      stopOnEntry: false,
      preLaunchTask: null,
      host: "127.0.0.1",
      port: 5678,
      processId: null,
    },
    {
      name: "Node.js / TypeScript: Current File",
      type: "node",
      request: "launch",
      program: "${file}",
      args: [],
      cwd: "${workspaceFolder}",
      env: {},
      console: "integratedTerminal",
      stopOnEntry: false,
      preLaunchTask: null,
    },
    {
      name: "C / C++ / Rust: Debug Binary (GDB/LLDB)",
      type: "cpp",
      request: "launch",
      program: "${file}",
      args: [],
      cwd: "${workspaceFolder}",
      env: {},
      console: "integratedTerminal",
      stopOnEntry: false,
      preLaunchTask: null,
    },
    {
      name: "Java: Current File (JDWP / JDB)",
      type: "java",
      request: "launch",
      program: "${file}",
      args: [],
      cwd: "${workspaceFolder}",
      env: {},
      console: "integratedTerminal",
      stopOnEntry: false,
      preLaunchTask: null,
    },
  ];
}

export const SUPPORTED_DAP_LANGUAGES = new Set([
  "python",
  "javascript",
  "typescript",
  "c",
  "cpp",
  "rust",
  "java",
]);

export function detectDapLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".py") || lower.endsWith(".pyw")) return "python";
  if (lower.endsWith(".rs")) return "rust";
  if (lower.endsWith(".c") || lower.endsWith(".h")) return "c";
  if (
    lower.endsWith(".cpp") ||
    lower.endsWith(".cc") ||
    lower.endsWith(".cxx") ||
    lower.endsWith(".hpp")
  ) {
    return "cpp";
  }
  if (lower.endsWith(".ts") || lower.endsWith(".tsx")) return "typescript";
  if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs")) {
    return "javascript";
  }
  if (lower.endsWith(".java")) return "java";
  if (lower.endsWith(".go")) return "go";
  if (lower.endsWith(".cs")) return "csharp";
  if (lower.endsWith(".php")) return "php";
  if (lower.endsWith(".rb")) return "ruby";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  if (lower.endsWith(".css")) return "css";
  if (lower.endsWith(".json")) return "json";
  if (lower.endsWith(".md")) return "markdown";
  return "unknown";
}

export function isSupportedDapLanguage(lang: string): boolean {
  return SUPPORTED_DAP_LANGUAGES.has(lang.toLowerCase());
}

export function dapLanguageToAdapterType(lang: string): string | null {
  switch (lang.toLowerCase()) {
    case "python":
      return "python";
    case "javascript":
    case "typescript":
      return "node";
    case "c":
    case "cpp":
    case "rust":
      return "cpp";
    case "java":
      return "java";
    default:
      return null;
  }
}

export function findMatchingLaunchConfig(
  configs: DapLaunchConfig[],
  language: string
): DapLaunchConfig | null {
  const targetType = dapLanguageToAdapterType(language);
  if (!targetType) return null;
  return (
    configs.find((c) => c.request === "launch" && c.type.toLowerCase() === targetType) ??
    null
  );
}

// ---------------------------------------------------------------------------
// Deterministic In-Browser DAP Stepping Engine (Browser Preview & Unit Tests)
// Supports: Conditional Breakpoints, Logpoints, Exception Breakpoints,
// Expandable Nested Objects/Lists, Hover Evaluation, Watch, Debug Console REPL,
// and Live Variable Editing.
// ---------------------------------------------------------------------------

interface ExecutableLine {
  lineNumber: number;
  raw: string;
  trimmed: string;
  enclosingFn: string;
}

class LocalDapSession {
  readonly sessionId: string;
  readonly filePath: string;
  readonly fileName: string;
  readonly language: string;
  readonly lines: ExecutableLine[];
  breakpoints: Map<number, DapBreakpointInput>;
  hitCounts: Map<number, number>;
  exceptionFilters: Set<string>;
  currentIdx: number;
  locals: Map<string, { value: unknown; typeName: string }>;
  refTable: Map<number, DapVariable[]>;
  nextRefId = 100;
  terminated = false;
  private pendingEvalException: string | null = null;

  constructor(
    sessionId: string,
    filePath: string,
    sourceContent: string,
    language: string,
    initialBreakpoints: DapBreakpointInput[],
    exceptionFilters: string[] = []
  ) {
    this.sessionId = sessionId;
    this.filePath = filePath;
    this.fileName = filePath.split(/[\\/]/).pop() || filePath;
    this.language = language;
    this.breakpoints = new Map(initialBreakpoints.map((b) => [b.line, b]));
    this.hitCounts = new Map();
    this.exceptionFilters = new Set(exceptionFilters);
    this.locals = new Map();
    this.refTable = new Map();
    this.lines = parseExecutableLines(sourceContent);
    this.currentIdx = 0;
  }

  get currentLine(): ExecutableLine | null {
    if (this.terminated || this.currentIdx < 0 || this.currentIdx >= this.lines.length) {
      return null;
    }
    return this.lines[this.currentIdx];
  }

  private get shouldBreakOnException(): boolean {
    return this.exceptionFilters.has("raised") || this.exceptionFilters.has("uncaught");
  }

  private isTruthy(val: unknown): boolean {
    if (val === false || val === null || val === undefined || val === 0 || val === "") {
      return false;
    }
    if (Array.isArray(val)) return val.length > 0;
    if (typeof val === "object") return Object.keys(val as Record<string, unknown>).length > 0;
    return true;
  }

  private interpolateLogMessage(template: string): string {
    return template.replace(/\{([^}]+)\}/g, (_, expr: string) =>
      formatValueForDisplay(this.evalExpr(expr))
    );
  }

  checkBreakpointAt(lineNumber: number): { shouldStop: boolean; logOutput?: string } {
    const bp = this.breakpoints.get(lineNumber);
    if (!bp) return { shouldStop: false };

    if (bp.condition && bp.condition.trim()) {
      const condVal = this.evalExpr(bp.condition.trim());
      if (!this.isTruthy(condVal)) {
        return { shouldStop: false };
      }
    }

    const hits = (this.hitCounts.get(lineNumber) ?? 0) + 1;
    this.hitCounts.set(lineNumber, hits);
    if (bp.hitCondition && bp.hitCondition.trim()) {
      if (!matchesHitCondition(hits, bp.hitCondition.trim())) {
        return { shouldStop: false };
      }
    }

    if (bp.logMessage && bp.logMessage.trim()) {
      return {
        shouldStop: false,
        logOutput: `[Logpoint L${lineNumber}] ${this.interpolateLogMessage(bp.logMessage)}`,
      };
    }

    return { shouldStop: true };
  }

  private executeLine(line: ExecutableLine): { outputs: string[]; exception?: string } {
    const outputs: string[] = [];
    const t = line.trimmed;
    this.pendingEvalException = null;

    // Explicit raise / throw statements
    const raiseMatch = t.match(/^(?:raise|throw)\s+(.+?);?$/);
    if (raiseMatch) {
      return { outputs, exception: raiseMatch[1].trim() };
    }

    const printMatch = t.match(/^(?:print|console\.log|System\.out\.println|System\.out\.print)\s*\((.*)\)\s*;?$/);
    if (printMatch) {
      const expr = printMatch[1].trim();
      const val = this.evalExpr(expr);
      if (this.pendingEvalException) {
        return { outputs, exception: this.pendingEvalException };
      }
      outputs.push(formatValueForDisplay(val));
      return { outputs };
    }

    const retMatch = t.match(/^return\s+(.+?);?$/);
    if (retMatch) {
      const val = this.evalExpr(retMatch[1].trim());
      if (this.pendingEvalException) {
        return { outputs, exception: this.pendingEvalException };
      }
      this.locals.set("__return__", {
        value: val,
        typeName: inferTypeName(val),
      });
      return { outputs };
    }

    const assignMatch = t.match(
      /^(?:(?:const|let|var|int|double|float|long|short|byte|boolean|char|String|final\s+[a-zA-Z_][a-zA-Z0-9_]*)\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*(?::[^=]+)?=\s*(.+?);?$/
    );
    if (assignMatch && !t.includes("==")) {
      const varName = assignMatch[1];
      const rhs = assignMatch[2].trim();
      const val = this.evalExpr(rhs);
      if (this.pendingEvalException) {
        return { outputs, exception: this.pendingEvalException };
      }
      this.locals.set(varName, {
        value: val,
        typeName: inferTypeName(val),
      });
    }

    const pyDef = t.match(/^def\s+[a-zA-Z_][a-zA-Z0-9_]*\s*\(([^)]*)\)/);
    if (pyDef && pyDef[1].trim()) {
      for (const paramRaw of pyDef[1].split(",")) {
        const clean = paramRaw.split(":")[0].split("=")[0].trim();
        if (clean && clean !== "self" && !this.locals.has(clean)) {
          this.locals.set(clean, { value: 0, typeName: "int" });
        }
      }
    }

    return { outputs };
  }

  step(action: DapControlAction, checkNextBp = true): {
    stopped: boolean;
    terminated: boolean;
    reason: string;
    description?: string;
    outputs: string[];
    errors: string[];
  } {
    if (this.terminated || this.lines.length === 0) {
      this.terminated = true;
      return {
        stopped: false,
        terminated: true,
        reason: "terminated",
        outputs: [],
        errors: [],
      };
    }

    if (action === "stop") {
      this.terminated = true;
      return {
        stopped: false,
        terminated: true,
        reason: "terminated",
        outputs: [],
        errors: [],
      };
    }

    const outputs: string[] = [];
    const errors: string[] = [];

    if (action === "next" || action === "stepIn" || action === "stepOut") {
      const cur = this.lines[this.currentIdx];
      if (cur) {
        const exec = this.executeLine(cur);
        outputs.push(...exec.outputs);
        if (exec.exception) {
          errors.push(`Exception on line ${cur.lineNumber}: ${exec.exception}`);
          if (this.shouldBreakOnException) {
            return {
              stopped: true,
              terminated: false,
              reason: "exception",
              description: exec.exception,
              outputs,
              errors,
            };
          }
          this.terminated = true;
          return {
            stopped: false,
            terminated: true,
            reason: "exited",
            outputs,
            errors,
          };
        }
      }
      this.currentIdx += 1;
      if (this.currentIdx >= this.lines.length) {
        this.terminated = true;
        return { stopped: false, terminated: true, reason: "exited", outputs, errors };
      }
      if (checkNextBp) {
        const nextLine = this.lines[this.currentIdx];
        const bpCheck = this.checkBreakpointAt(nextLine.lineNumber);
        if (bpCheck.logOutput) outputs.push(bpCheck.logOutput);
      }
      return { stopped: true, terminated: false, reason: "step", outputs, errors };
    }

    // Continue: run until next matching breakpoint, exception, or end of file
    while (this.currentIdx < this.lines.length) {
      const cur = this.lines[this.currentIdx];
      const exec = this.executeLine(cur);
      outputs.push(...exec.outputs);
      if (exec.exception) {
        errors.push(`Exception on line ${cur.lineNumber}: ${exec.exception}`);
        if (this.shouldBreakOnException) {
          return {
            stopped: true,
            terminated: false,
            reason: "exception",
            description: exec.exception,
            outputs,
            errors,
          };
        }
        this.terminated = true;
        return { stopped: false, terminated: true, reason: "exited", outputs, errors };
      }
      this.currentIdx += 1;
      if (this.currentIdx < this.lines.length) {
        const nextLine = this.lines[this.currentIdx];
        const bpCheck = this.checkBreakpointAt(nextLine.lineNumber);
        if (bpCheck.logOutput) {
          outputs.push(bpCheck.logOutput);
        }
        if (bpCheck.shouldStop) {
          return {
            stopped: true,
            terminated: false,
            reason: "breakpoint",
            outputs,
            errors,
          };
        }
      }
    }

    this.terminated = true;
    return { stopped: false, terminated: true, reason: "exited", outputs, errors };
  }

  evalExpr(expression: string): unknown {
    const trimmed = expression.trim();
    if (!trimmed) return "";

    if (this.locals.has(trimmed)) {
      return this.locals.get(trimmed)!.value;
    }

    const dotMatch = trimmed.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\.([a-zA-Z_][a-zA-Z0-9_]*)$/);
    if (dotMatch && this.locals.has(dotMatch[1])) {
      const base = this.locals.get(dotMatch[1])!.value;
      if (base && typeof base === "object" && !Array.isArray(base)) {
        return (base as Record<string, unknown>)[dotMatch[2]];
      }
    }
    const idxMatch = trimmed.match(/^([a-zA-Z_][a-zA-Z0-9_]*)\[(.+)\]$/);
    if (idxMatch && this.locals.has(idxMatch[1])) {
      const base = this.locals.get(idxMatch[1])!.value;
      const key = this.evalExpr(idxMatch[2]);
      if (Array.isArray(base) && typeof key === "number") {
        return base[key];
      }
      if (base && typeof base === "object" && !Array.isArray(base)) {
        return (base as Record<string, unknown>)[String(key)];
      }
    }

    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      const inner = trimmed.slice(1, -1).trim();
      if (!inner) return [];
      return splitTopLevelComma(inner).map((item) => this.evalExpr(item));
    }

    if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
      const inner = trimmed.slice(1, -1).trim();
      const obj: Record<string, unknown> = {};
      if (!inner) return obj;
      for (const pair of splitTopLevelComma(inner)) {
        const colonIdx = pair.indexOf(":");
        if (colonIdx === -1) continue;
        const k = String(this.evalExpr(pair.slice(0, colonIdx).trim()));
        const v = this.evalExpr(pair.slice(colonIdx + 1).trim());
        obj[k] = v;
      }
      return obj;
    }

    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      return trimmed.slice(1, -1);
    }

    if (
      (trimmed.startsWith('f"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("f'") && trimmed.endsWith("'"))
    ) {
      const inner = trimmed.slice(2, -1);
      return inner.replace(/\{([^}]+)\}/g, (_, expr: string) =>
        formatValueForDisplay(this.evalExpr(expr))
      );
    }

    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      return Number(trimmed);
    }

    if (trimmed === "True" || trimmed === "true") return true;
    if (trimmed === "False" || trimmed === "false") return false;
    if (trimmed === "None" || trimmed === "null") return null;

    const binMatch = trimmed.match(/^(.+?)\s*(==|!=|>=|<=|>|<|\+|-|\*|\/|%)\s*(.+)$/);
    if (binMatch) {
      const left = this.evalExpr(binMatch[1]);
      const op = binMatch[2];
      const right = this.evalExpr(binMatch[3]);
      if (op === "+") {
        if (typeof left === "string" || typeof right === "string") {
          return String(left) + String(right);
        }
        return Number(left) + Number(right);
      }
      const ln = Number(left);
      const rn = Number(right);
      if (Number.isNaN(ln) || Number.isNaN(rn)) {
        return "<not defined>";
      }
      if (op === "-") return ln - rn;
      if (op === "*") return ln * rn;
      if (op === "/") {
        if (rn === 0) {
          this.pendingEvalException = "ZeroDivisionError: division by zero";
          return "ZeroDivisionError";
        }
        return ln / rn;
      }
      if (op === "%") {
        if (rn === 0) {
          this.pendingEvalException = "ZeroDivisionError: modulo by zero";
          return "ZeroDivisionError";
        }
        return ln % rn;
      }
      if (op === "==") return left === right;
      if (op === "!=") return left !== right;
      if (op === ">") return Number(left) > Number(right);
      if (op === "<") return Number(left) < Number(right);
      if (op === ">=") return Number(left) >= Number(right);
      if (op === "<=") return Number(left) <= Number(right);
    }

    const lenMatch = trimmed.match(/^len\((.+)\)$/);
    if (lenMatch) {
      const inner = this.evalExpr(lenMatch[1]);
      if (typeof inner === "string" || Array.isArray(inner)) return inner.length;
      if (inner && typeof inner === "object") return Object.keys(inner).length;
    }

    // Detect unbalanced brackets/parentheses/braces on malformed user expressions
    let depth = 0;
    for (const ch of trimmed) {
      if (ch === "(" || ch === "[" || ch === "{") depth++;
      else if (ch === ")" || ch === "]" || ch === "}") {
        depth--;
        if (depth < 0) return "<syntax error>";
      }
    }
    if (depth !== 0) return "<syntax error>";

    return trimmed;
  }

  private registerVariable(name: string, val: unknown, typeName?: string): DapVariable {
    const resolvedType = typeName ?? inferTypeName(val);
    let variablesReference = 0;

    if (Array.isArray(val) && val.length > 0) {
      variablesReference = this.nextRefId++;
      const children = val.map((item, idx) =>
        this.registerVariable(`[${idx}]`, item)
      );
      this.refTable.set(variablesReference, children);
    } else if (val && typeof val === "object" && !Array.isArray(val)) {
      const entries = Object.entries(val as Record<string, unknown>);
      if (entries.length > 0) {
        variablesReference = this.nextRefId++;
        const children = entries.map(([k, v]) => this.registerVariable(k, v));
        this.refTable.set(variablesReference, children);
      }
    }

    return {
      name,
      value: formatValueForDisplay(val),
      varType: resolvedType,
      variablesReference,
    };
  }

  getVariablesByRef(variablesReference: number): DapVariable[] {
    return this.refTable.get(variablesReference) ?? [];
  }

  setLocalVariable(name: string, rawValue: string): DapEvaluateResult {
    const val = this.evalExpr(rawValue);
    const typeName = inferTypeName(val);
    this.locals.set(name, { value: val, typeName });
    return {
      result: formatValueForDisplay(val),
      varType: typeName,
      variablesReference: 0,
    };
  }

  getSnapshot(): DapStateSnapshot {
    this.refTable.clear();
    this.nextRefId = 100;

    const cur = this.currentLine;
    const frames: DapStackFrame[] = [];
    if (cur) {
      frames.push({
        id: 1,
        name: cur.enclosingFn,
        sourcePath: this.filePath,
        sourceName: this.fileName,
        line: cur.lineNumber,
        column: 1,
      });
      if (cur.enclosingFn !== "<module>") {
        frames.push({
          id: 2,
          name: "<module>",
          sourcePath: this.filePath,
          sourceName: this.fileName,
          line: Math.max(1, cur.lineNumber - 1),
          column: 1,
        });
      }
    }

    const localVars: DapVariable[] = Array.from(this.locals.entries()).map(
      ([name, entry]) => this.registerVariable(name, entry.value, entry.typeName)
    );

    const scopes: DapScope[] = [
      {
        name: "Locals",
        variablesReference: 1,
        expensive: false,
        variables: localVars,
      },
      {
        name: "Globals",
        variablesReference: 2,
        expensive: false,
        variables: [
          {
            name: "__file__",
            value: `"${this.fileName}"`,
            varType: "str",
            variablesReference: 0,
          },
          {
            name: "__name__",
            value: '"__main__"',
            varType: "str",
            variablesReference: 0,
          },
        ],
      },
    ];

    return {
      threadId: 1,
      threads: [{ id: 1, name: "MainThread" }],
      frames,
      scopes,
    };
  }

  getDisassembly(count = 12): DapDisassembledInstruction[] {
    const start = Math.max(0, this.currentIdx - 2);
    const slice = this.lines.slice(start, start + count);
    return slice.map((ln, idx) => {
      const addrNum = 0x00401000 + (start + idx) * 4;
      const addr = `0x${addrNum.toString(16).padStart(8, "0")}`;
      const op = ln.trimmed.includes("=")
        ? "STORE_FAST"
        : ln.trimmed.startsWith("print")
          ? "CALL_FUNCTION"
          : ln.trimmed.startsWith("return")
            ? "RETURN_VALUE"
            : ln.trimmed.startsWith("def")
              ? "MAKE_FUNCTION"
              : "LOAD_FAST";
      return {
        address: addr,
        instruction: `${op.padEnd(14, " ")} ; ${ln.trimmed.slice(0, 34)}`,
        symbol: idx === 0 ? ln.enclosingFn : null,
        line: ln.lineNumber,
      };
    });
  }

  getMemoryDump(count = 48): DapMemoryReadResult {
    const text = Array.from(this.locals.entries())
      .map(([k, v]) => `${k}=${formatValueForDisplay(v.value)}`)
      .join(";") || `${this.fileName}:frame0`;
    const encoder = new TextEncoder();
    const raw = encoder.encode(text);
    const bytes = new Uint8Array(Math.min(count, Math.max(16, Math.ceil(raw.length / 8) * 8)));
    bytes.set(raw.slice(0, bytes.length));
    const hexRows: string[] = [];
    const asciiRows: string[] = [];
    for (let i = 0; i < bytes.length; i += 8) {
      const chunk = bytes.slice(i, i + 8);
      hexRows.push(Array.from(chunk).map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join(" "));
      asciiRows.push(Array.from(chunk).map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".")).join(""));
    }
    return {
      address: "0x7FFDF000",
      hexRows,
      asciiRows,
    };
  }
}

function matchesHitCondition(hits: number, expr: string): boolean {
  const clean = expr.replace(/\s+/g, "");
  if (/^\d+$/.test(clean)) return hits >= Number(clean);
  const modMatch = clean.match(/^%(\d+)==0$/);
  if (modMatch) {
    const m = Number(modMatch[1]);
    return m > 0 && hits % m === 0;
  }
  const cmpMatch = clean.match(/^(>=|<=|==|>|<)(\d+)$/);
  if (cmpMatch) {
    const op = cmpMatch[1];
    const target = Number(cmpMatch[2]);
    if (op === ">=") return hits >= target;
    if (op === "<=") return hits <= target;
    if (op === "==") return hits === target;
    if (op === ">") return hits > target;
    if (op === "<") return hits < target;
  }
  return true;
}

function splitTopLevelComma(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuote: string | null = null;
  let cur = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuote) {
      cur += ch;
      if (ch === inQuote && input[i - 1] !== "\\") inQuote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      cur += ch;
    } else if (ch === "[" || ch === "{" || ch === "(") {
      depth++;
      cur += ch;
    } else if (ch === "]" || ch === "}" || ch === ")") {
      depth = Math.max(0, depth - 1);
      cur += ch;
    } else if (ch === "," && depth === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

export function parseExecutableLines(source: string): ExecutableLine[] {
  const rawLines = source.split(/\r?\n/);
  const result: ExecutableLine[] = [];
  let currentFn = "<module>";

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (
      trimmed.startsWith("#") ||
      trimmed.startsWith("//") ||
      trimmed.startsWith("/*") ||
      trimmed.startsWith("*") ||
      trimmed === "{" ||
      trimmed === "}"
    ) {
      continue;
    }

    const pyFn = trimmed.match(/^def\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/);
    const jsFn = trimmed.match(
      /^(?:export\s+)?(?:async\s+)?function\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/
    );
    if (pyFn) {
      currentFn = pyFn[1];
    } else if (jsFn) {
      currentFn = jsFn[1];
    } else if (!raw.startsWith(" ") && !raw.startsWith("\t") && !trimmed.startsWith("}")) {
      currentFn = "<module>";
    }

    result.push({
      lineNumber: i + 1,
      raw,
      trimmed,
      enclosingFn: currentFn,
    });
  }
  return result;
}

function inferTypeName(val: unknown): string {
  if (val === null) return "NoneType";
  if (typeof val === "boolean") return "bool";
  if (typeof val === "number") return Number.isInteger(val) ? "int" : "float";
  if (typeof val === "string") return "str";
  if (Array.isArray(val)) return `list[${val.length}]`;
  if (typeof val === "object") return `dict{${Object.keys(val as object).length}}`;
  return typeof val;
}

function formatValueForDisplay(val: unknown): string {
  if (val === null) return "None";
  if (typeof val === "string") return `"${val}"`;
  if (Array.isArray(val)) {
    const preview = val.slice(0, 4).map(formatValueForDisplay).join(", ");
    return `[${preview}${val.length > 4 ? ", ..." : ""}]`;
  }
  if (typeof val === "object") {
    const entries = Object.entries(val as Record<string, unknown>);
    const preview = entries
      .slice(0, 3)
      .map(([k, v]) => `${k}: ${formatValueForDisplay(v)}`)
      .join(", ");
    return `{${preview}${entries.length > 3 ? ", ..." : ""}}`;
  }
  return String(val);
}

const localSessions = new Map<string, LocalDapSession>();
const localListeners = new Set<(ev: DapFrontendEvent) => void>();
let localSeq = 1;
let browserDebugpyInstalled = false;
const LAUNCH_JSON_STORAGE_KEY = "buz.dap.launch_json.v1";

function emitLocalEvent(ev: DapFrontendEvent) {
  for (const fn of localListeners) {
    try {
      fn(ev);
    } catch {
      // ignore listener errors
    }
  }
}

function getBrowserAdapters(): DapAdapterInfo[] {
  return [
    {
      id: "buz-sim",
      label: "Buz Interactive DAP Engine (Browser Preview)",
      languages: ["python", "javascript", "typescript", "java"],
      command: "internal",
      args: [],
      available: true,
      version: "1.2.0",
      installHint: "Native debugpy / gdb-dap activate automatically in Desktop build",
    },
    {
      id: "debugpy",
      label: "Python (debugpy)",
      languages: ["python"],
      command: "python",
      args: ["-m", "debugpy.adapter"],
      available: browserDebugpyInstalled,
      version: browserDebugpyInstalled ? "1.8.12" : null,
      installHint: "pip install debugpy",
    },
    {
      id: "js-debug",
      label: "JavaScript / TypeScript (js-debug)",
      languages: ["javascript", "typescript"],
      command: "js-debug-adapter",
      args: [],
      available: false,
      version: null,
      installHint: "npm install -g @vscode/js-debug",
    },
    {
      id: "gdb-dap",
      label: "C / C++ / Rust (GDB DAP)",
      languages: ["c", "cpp", "rust"],
      command: "gdb",
      args: ["--interpreter=dap"],
      available: false,
      version: null,
      installHint: "Install GDB 14+ (or MinGW-w64 gdb on Windows)",
    },
    {
      id: "java-dap",
      label: "Java (JDWP / JDB DAP)",
      languages: ["java"],
      command: "jdb",
      args: [],
      available: false,
      version: null,
      installHint: "Install JDK 17+ (winget install EclipseAdoptium.Temurin.21.JDK)",
    },
  ];
}

// ---------------------------------------------------------------------------
// Public API (Bridges Tauri Native Rust DAP <-> Browser Interactive Simulator)
// ---------------------------------------------------------------------------

export async function dapListAdapters(): Promise<DapAdapterInfo[]> {
  if (isTauriRuntime()) {
    return invoke<DapAdapterInfo[]>("dap_list_adapters");
  }
  return getBrowserAdapters();
}

export async function dapLoadLaunchConfigs(): Promise<DapLaunchConfigState> {
  if (isTauriRuntime()) {
    return invoke<DapLaunchConfigState>("dap_load_launch_configs");
  }
  try {
    const raw = localStorage.getItem(LAUNCH_JSON_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DapLaunchConfigState;
      if (parsed && Array.isArray(parsed.configurations) && parsed.configurations.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore storage errors
  }
  return {
    exists: false,
    path: "/demo/.buz/launch.json",
    configurations: defaultLaunchConfigurations(),
  };
}

export async function dapInitLaunchJson(): Promise<DapLaunchConfigState> {
  if (isTauriRuntime()) {
    return invoke<DapLaunchConfigState>("dap_init_launch_json");
  }
  const state: DapLaunchConfigState = {
    exists: true,
    path: "/demo/.buz/launch.json",
    configurations: defaultLaunchConfigurations(),
  };
  try {
    localStorage.setItem(LAUNCH_JSON_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
  await writeWorkspaceFile(
    state.path,
    JSON.stringify({ version: "1.0.0", configurations: state.configurations }, null, 2)
  );
  return state;
}

export async function dapInstallAdapter(adapterId: string): Promise<DapInstallResult> {
  if (isTauriRuntime()) {
    return invoke<DapInstallResult>("dap_install_adapter", { adapterId });
  }
  if (adapterId === "debugpy") {
    browserDebugpyInstalled = true;
    return {
      adapterId,
      success: true,
      message: "debugpy installed successfully (Browser Preview mode).",
      adapters: getBrowserAdapters(),
    };
  }
  return {
    adapterId,
    success: false,
    message: `Automatic installation is supported for debugpy. Install '${adapterId}' via your system package manager.`,
    adapters: getBrowserAdapters(),
  };
}

export async function dapSetExceptionBreakpoints(
  sessionId: string,
  filters: string[]
): Promise<void> {
  if (isTauriRuntime() && !sessionId.startsWith("local-dap-")) {
    return invoke<void>("dap_set_exception_breakpoints", {
      sessionId,
      filters,
    });
  }
  const session = localSessions.get(sessionId);
  if (session) {
    session.exceptionFilters = new Set(filters);
  }
}

export async function dapStartSession(params: {
  program: string;
  language: string;
  breakpoints: DapFileBreakpoints[];
  exceptionFilters?: string[];
  launchConfig?: DapLaunchConfig | null;
  sourceContent?: string;
}): Promise<DapStartResponse> {
  if (isTauriRuntime()) {
    return invoke<DapStartResponse>("dap_start_session", {
      program: params.program,
      language: params.language,
      breakpoints: params.breakpoints,
      exceptionFilters: params.exceptionFilters ?? [],
      launchConfig: params.launchConfig ?? null,
    });
  }

  const sid = `local-dap-${localSeq++}`;
  const matchingFileBps =
    params.breakpoints.find((b) => b.path === params.program)?.breakpoints ?? [];
  const session = new LocalDapSession(
    sid,
    params.program,
    params.sourceContent ?? "",
    params.language,
    matchingFileBps,
    params.exceptionFilters ?? []
  );
  localSessions.set(sid, session);

  // Emit initial stopped/terminated event on next microtask so caller stores sessionId first
  queueMicrotask(() => {
    if (params.launchConfig?.preLaunchTask?.trim()) {
      emitLocalEvent({
        sessionId: sid,
        event: "output",
        body: {
          category: "stdout",
          output: `[preLaunchTask] Ran "${params.launchConfig.preLaunchTask}" (exit 0)\n`,
        },
      });
    }
    if (params.launchConfig?.request === "attach") {
      const host = params.launchConfig.host ?? "127.0.0.1";
      const port = params.launchConfig.port ?? 5678;
      emitLocalEvent({
        sessionId: sid,
        event: "output",
        body: {
          category: "stdout",
          output: `[Attach] Connected to ${host}:${port}\n`,
        },
      });
    }
    if (session.lines.length === 0) {
      session.terminated = true;
      emitLocalEvent({ sessionId: sid, event: "terminated", body: {} });
      return;
    }

    if (params.launchConfig?.stopOnEntry) {
      emitLocalEvent({
        sessionId: sid,
        event: "stopped",
        body: { reason: "entry", threadId: 1 },
      });
      return;
    }

    if (matchingFileBps.length > 0) {
      while (session.currentIdx < session.lines.length) {
        const curLine = session.lines[session.currentIdx];
        const bpCheck = session.checkBreakpointAt(curLine.lineNumber);
        if (bpCheck.logOutput) {
          emitLocalEvent({
            sessionId: sid,
            event: "output",
            body: { category: "stdout", output: bpCheck.logOutput + "\n" },
          });
        }
        if (bpCheck.shouldStop) {
          emitLocalEvent({
            sessionId: sid,
            event: "stopped",
            body: { reason: "breakpoint", threadId: 1 },
          });
          return;
        }
        const stepRes = session.step("next", false);
        for (const out of stepRes.outputs) {
          emitLocalEvent({
            sessionId: sid,
            event: "output",
            body: { category: "stdout", output: out + "\n" },
          });
        }
        for (const err of stepRes.errors) {
          emitLocalEvent({
            sessionId: sid,
            event: "output",
            body: { category: "stderr", output: err + "\n" },
          });
        }
        if (stepRes.stopped && stepRes.reason === "exception") {
          emitLocalEvent({
            sessionId: sid,
            event: "stopped",
            body: {
              reason: "exception",
              description: stepRes.description ?? "Exception raised",
              threadId: 1,
            },
          });
          return;
        }
        if (stepRes.terminated) {
          localSessions.delete(sid);
          emitLocalEvent({ sessionId: sid, event: "terminated", body: {} });
          return;
        }
      }
      localSessions.delete(sid);
      emitLocalEvent({ sessionId: sid, event: "terminated", body: {} });
      return;
    }

    // No breakpoints set: stop on entry at first executable line
    emitLocalEvent({
      sessionId: sid,
      event: "stopped",
      body: { reason: "entry", threadId: 1 },
    });
  });

  return {
    sessionId: sid,
    adapterId: "buz-sim",
    adapterLabel: "Buz Interactive DAP",
    capabilities: {
      supportsEvaluateForHovers: true,
      supportsConditionalBreakpoints: true,
      supportsLogPoints: true,
      supportsSetVariable: true,
      supportsExceptionOptions: true,
      supportsRunInTerminalRequest: true,
    },
  };
}

export async function dapSetBreakpoints(
  sessionId: string,
  filePath: string,
  breakpoints: DapBreakpointInput[]
): Promise<DapBreakpointResult[]> {
  if (isTauriRuntime() && !sessionId.startsWith("local-dap-")) {
    return invoke<DapBreakpointResult[]>("dap_set_breakpoints", {
      sessionId,
      filePath,
      breakpoints,
    });
  }
  const session = localSessions.get(sessionId);
  if (session && session.filePath === filePath) {
    session.breakpoints = new Map(breakpoints.map((b) => [b.line, b]));
  }
  return breakpoints.map((b) => ({
    line: b.line,
    verified: true,
    message: null,
  }));
}

export async function dapControl(
  sessionId: string,
  action: DapControlAction,
  threadId = 1
): Promise<void> {
  if (isTauriRuntime() && !sessionId.startsWith("local-dap-")) {
    return invoke<void>("dap_control", { sessionId, action, threadId });
  }
  const session = localSessions.get(sessionId);
  if (!session) return;
  const res = session.step(action);
  for (const out of res.outputs) {
    emitLocalEvent({
      sessionId,
      event: "output",
      body: { category: "stdout", output: out + "\n" },
    });
  }
  for (const err of res.errors) {
    emitLocalEvent({
      sessionId,
      event: "output",
      body: { category: "stderr", output: err + "\n" },
    });
  }
  if (res.terminated) {
    localSessions.delete(sessionId);
    emitLocalEvent({
      sessionId,
      event: "terminated",
      body: {},
    });
  } else if (res.stopped) {
    emitLocalEvent({
      sessionId,
      event: "stopped",
      body: {
        reason: res.reason,
        ...(res.description ? { description: res.description } : {}),
        threadId: 1,
      },
    });
  }
}

export async function dapGetState(
  sessionId: string,
  threadId?: number
): Promise<DapStateSnapshot> {
  if (isTauriRuntime() && !sessionId.startsWith("local-dap-")) {
    return invoke<DapStateSnapshot>("dap_get_state", {
      sessionId,
      threadId: threadId ?? null,
    });
  }
  const session = localSessions.get(sessionId);
  if (!session) {
    return { threadId: 1, threads: [], frames: [], scopes: [] };
  }
  return session.getSnapshot();
}

export async function dapGetVariables(
  sessionId: string,
  variablesReference: number
): Promise<DapVariable[]> {
  if (isTauriRuntime() && !sessionId.startsWith("local-dap-")) {
    return invoke<DapVariable[]>("dap_get_variables", {
      sessionId,
      variablesReference,
    });
  }
  const session = localSessions.get(sessionId);
  if (!session) return [];
  return session.getVariablesByRef(variablesReference);
}

export async function dapSetVariable(
  sessionId: string,
  variablesReference: number,
  name: string,
  value: string
): Promise<DapEvaluateResult> {
  if (isTauriRuntime() && !sessionId.startsWith("local-dap-")) {
    return invoke<DapEvaluateResult>("dap_set_variable", {
      sessionId,
      variablesReference,
      name,
      value,
    });
  }
  const session = localSessions.get(sessionId);
  if (!session) {
    return { result: value, varType: null, variablesReference: 0 };
  }
  return session.setLocalVariable(name, value);
}

export async function dapEvaluate(
  sessionId: string,
  expression: string,
  frameId?: number,
  context: "watch" | "hover" | "repl" = "watch"
): Promise<DapEvaluateResult> {
  if (isTauriRuntime() && !sessionId.startsWith("local-dap-")) {
    return invoke<DapEvaluateResult>("dap_evaluate", {
      sessionId,
      expression,
      frameId: frameId ?? null,
      context,
    });
  }
  const session = localSessions.get(sessionId);
  if (!session) {
    return {
      result: "<no active debug session>",
      varType: null,
      variablesReference: 0,
    };
  }
  if (context === "hover") {
    const rootIdent = expression.trim().split(/[.[]/)[0];
    if (!session.locals.has(rootIdent)) {
      throw new Error("Not in local scope");
    }
  }
  const val = session.evalExpr(expression);
  return {
    result: formatValueForDisplay(val),
    varType: inferTypeName(val),
    variablesReference: 0,
  };
}

export async function listenDapEvents(
  handler: (ev: DapFrontendEvent) => void
): Promise<UnlistenFn> {
  if (isTauriRuntime()) {
    return listen<DapFrontendEvent>("dap:event", (event) => {
      handler(event.payload);
    });
  }
  localListeners.add(handler);
  return () => {
    localListeners.delete(handler);
  };
}

export async function dapDisassemble(
  sessionId: string,
  memoryReference = "0x00401000",
  instructionCount = 12
): Promise<DapDisassembledInstruction[]> {
  if (isTauriRuntime() && !sessionId.startsWith("local-dap-")) {
    return invoke<DapDisassembledInstruction[]>("dap_disassemble", {
      sessionId,
      memoryReference,
      instructionCount,
    });
  }
  const session = localSessions.get(sessionId);
  if (!session) return [];
  return session.getDisassembly(instructionCount);
}

export async function dapReadMemory(
  sessionId: string,
  memoryReference = "0x7FFDF000",
  count = 48
): Promise<DapMemoryReadResult> {
  if (isTauriRuntime() && !sessionId.startsWith("local-dap-")) {
    return invoke<DapMemoryReadResult>("dap_read_memory", {
      sessionId,
      memoryReference,
      count,
    });
  }
  const session = localSessions.get(sessionId);
  if (!session) {
    return { address: memoryReference, hexRows: [], asciiRows: [] };
  }
  return session.getMemoryDump(count);
}
