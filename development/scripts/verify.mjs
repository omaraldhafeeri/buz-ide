import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const devDir = path.resolve(__dirname, "..");
const rootDir = path.resolve(devDir, "..");

const env = {
  ...process.env,
  PATH: `${process.env.HOME || ""}/.cargo/bin:${process.env.PATH || ""}`,
};

function run(cmd, cwd, label) {
  console.log(`\n=== ${label} ===`);
  execSync(cmd, { cwd, env, stdio: "inherit" });
}

run("npm run build", devDir, "[1/5] Frontend Typecheck & Build");
run("npm run test:coverage", devDir, "[2/5] Frontend Tests & V8 Coverage Gate");
run("npm run test:ui", devDir, "[3/5] Real Chromium/Edge UI & Responsiveness E2E");
run(
  "cargo test && cargo clippy --all-targets -- -D warnings",
  path.join(devDir, "src-tauri"),
  "[4/5] Rust Unit Tests & Strict Clippy (-D warnings)"
);

console.log("\n=== [5/5] Git Hygiene Check ===");
try {
  execSync("git ls-files --error-unmatch development/config.json", {
    cwd: rootDir,
    stdio: "ignore",
  });
  console.error("ERROR: development/config.json must NOT be tracked in Git!");
  process.exit(1);
} catch {
  // Expected: config.json is not tracked
}

console.log("OK: All frontend, E2E, Rust tests, strict Clippy, and Git hygiene checks passed.");
