<div align="center">

<img src="./docs/assets/banner.jpg" alt="Buz IDE — Native Rust Speed. Local-First AI. Zero Electron Bloat." width="100%" />

<br />

[![Release](https://img.shields.io/badge/Version-v0.1.0%20Beta-2563EB?style=flat-square)](https://github.com/omaraldhafeeri/buz-ide/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-10B981?style=flat-square)](./LICENSE)
[![Stack](https://img.shields.io/badge/Core-Tauri%20v2%20%2B%20Rust%20%2B%20CodeMirror%206-F59E0B?style=flat-square)](#-architecture--tech-stack)
[![Platforms](https://img.shields.io/badge/OS-Windows%20%7C%20Linux%20%7C%20macOS-71717A?style=flat-square)](#-platform-support)
[![Security](https://img.shields.io/badge/Security-Policy-6366F1?style=flat-square)](./SECURITY.md)

**A fast, lightweight, AI-native desktop IDE built with Rust, Tauri v2, and CodeMirror 6.**
<br />
Designed for developers who want native performance, local-first AI privacy, exact context telemetry, and clean modular tooling — without Electron's memory overhead.

[Official Website](https://buz.omaraldhafeeri.workers.dev/) · [Download Latest Release](https://github.com/omaraldhafeeri/buz-ide/releases) · [Why Buz IDE](#-why-buz-ide) · [Platform Support](#-platform-support) · [Windows SmartScreen Guide](#-windows-smartscreen-notice) · [X (@justiosa)](https://x.com/justiosa)

**Languages:** English · [العربية](./README.ar.md)

</div>

## Why Buz IDE?

Most modern AI code editors fork Electron and Chromium, consuming hundreds of megabytes of RAM before you even open a file. **Buz IDE** takes a different path:

- **Native Rust Speed, Zero Electron Bloat** — Powered by **Tauri v2 + Rust** on the backend (104 native IPC commands) and **React + CodeMirror 6 + xterm.js** on the frontend for instant startup and a light memory footprint.
- **Local-First & Multi-Provider AI** — Native **Ollama** integration (with live `/api/ps` VRAM context-window detection and exact `prompt_eval_count` telemetry) alongside **OpenRouter, OpenAI, Anthropic, Gemini, Groq, DeepSeek, and Custom OpenAI-compatible** endpoints. API keys stay strictly inside your **OS Keychain**.
- **Exact Context Telemetry & 2-Tier Session Compaction** — Live speedometer context meter anchored to exact provider token counts (with cache-hit tracking), plus one-click structured compaction with optional focus notes and 1-click Undo.
- **Full Developer Workflow Built In** — Integrated **LSP** code intelligence, **DAP** debugging (including C/C++ GDB terminal attach), **MCP** tool client, split editor, integrated terminal, Git diff & staging panel, and live preview.
- **Zero-Trust Modular Extensions** — Install sandboxed language toolchains (Python, Rust, Go, Java, Node.js, C/C++), themes, AI agents, and MCP tool packs from [`buz-extensions`](https://github.com/omaraldhafeeri/buz-extensions) — every download is verified by **SHA-256** with zero install scripts.
- **First-Class English & Arabic Support** — Bilingual AI chat, context meter, and task panels alongside a dedicated **RTL Terminal Overlay** so Arabic text renders cleanly in the integrated terminal.

<div align="center">
<img src="./docs/assets/buz-ide-preview.png" alt="Buz IDE Workspace Preview" width="100%" />
</div>

## Platform Support

We are transparent about what has been hands-on tested on real hardware versus compiled via CI:

| Platform | Architecture | Installer Formats | Status | Notes |
| --- | --- | --- | --- | --- |
| **Windows 11 / 10** | `x64` | `.exe` (NSIS), `.msi` | **Verified & Daily-Tested** | Primary development and testing target (WebView2). |
| **Linux** | `x64` | `.AppImage`, `.deb`, `.rpm` | **Verified & CI-Tested** | Tested on Ubuntu (`ubuntu-22.04`) and Chromium E2E suites. |
| **macOS** | Apple Silicon (`arm64`) & Intel (`x64`) | `.dmg`, `.app` | **CI-Built (Community Testing Needed)** | Native binaries are compiled automatically on GitHub Actions (`macos-latest`), but have not yet been hands-on tested on a physical Mac. Feedback and bug reports from macOS users are very welcome! |

## Installation

### Option 1: Terminal One-Liner (Quickest)

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/omaraldhafeeri/buz-ide/main/install.ps1 | iex
```

**macOS & Linux (cURL):**
```bash
curl -fsSL https://raw.githubusercontent.com/omaraldhafeeri/buz-ide/main/install.sh | bash
```

### Option 2: Download Prebuilt Installer

1. Go to the **[GitHub Releases](https://github.com/omaraldhafeeri/buz-ide/releases)** page.
2. Expand the **Assets** section under the latest release and download the installer for your OS:
   - **Windows:** `Buz.IDE_0.1.0_x64-setup.exe` (recommended) or `Buz.IDE_0.1.0_x64_en-US.msi`
   - **macOS:** `Buz.IDE_0.1.0_aarch64.dmg` (Apple Silicon) or `Buz.IDE_0.1.0_x64.dmg` (Intel)
   - **Linux:** `Buz.IDE_0.1.0_amd64.AppImage`, `.deb`, or `.rpm`
3. Run the installer and launch **Buz IDE**.

### Windows SmartScreen Notice

Because Buz IDE is an independent open-source Beta (`v0.1.0`) and does not yet have a paid Windows Authenticode EV certificate, **Microsoft Defender SmartScreen** will display a *"Windows protected your PC"* prompt the first time you run the installer.

#### Windows 11
| Step 1 — Click **`More info`** | Step 2 — Click **`Run anyway`** |
| :---: | :---: |
| <img src="./docs/assets/smartscreen-win11-step1.png" alt="Windows 11 SmartScreen Step 1: Click More info" width="380" /> | <img src="./docs/assets/smartscreen-win11-step2.png" alt="Windows 11 SmartScreen Step 2: Click Run anyway" width="380" /> |

#### Windows 10
| Step 1 — Click **`More info`** | Step 2 — Click **`Run anyway`** |
| :---: | :---: |
| <img src="./docs/assets/smartscreen-win10-step1.png" alt="Windows 10 SmartScreen Step 1: Click More info" width="380" /> | <img src="./docs/assets/smartscreen-win10-step2.png" alt="Windows 10 SmartScreen Step 2: Click Run anyway" width="380" /> |

**Verify before you run:** Every official release installer is compiled automatically on **GitHub Actions** directly from this public repository. You can verify the file's SHA-256 hash in PowerShell before running it:

```powershell
Get-FileHash .\Buz.IDE_0.1.0_x64-setup.exe -Algorithm SHA256
```

You can also inspect the entire codebase or build the binary yourself locally in minutes using the steps below.

## Develop & Build from Source

### Prerequisites

- **Node.js** `>= 20` and `npm`
- **Rust** stable toolchain (`rustup`, `cargo`)
- **Platform WebView dependencies:**
  - **Windows:** Microsoft Edge WebView2 (pre-installed on Windows 11) + Visual Studio C++ Build Tools
  - **Linux (Ubuntu/Debian):** `sudo apt-get install -y libwebkit2gtk-4.1-dev libgtk-3-dev libappindicator3-dev librsvg2-dev patchelf`
  - **macOS:** Xcode Command Line Tools (`xcode-select --install`)

### 1. Clone & Install Dependencies

```bash
git clone https://github.com/omaraldhafeeri/buz-ide.git
cd buz-ide/development
npm install
```

### 2. Run in Development Mode

```bash
# Launch the full native desktop app (Tauri + Vite HMR)
npm run tauri dev

# Or run the frontend UI standalone in browser preview
npm run dev
```

### 3. Run Tests & Type Checks

```bash
# TypeScript typecheck
npm run typecheck

# Full frontend unit & component test suite (Vitest)
npm test

# Rust backend unit tests (without mutating Cargo.lock)
cd src-tauri
cargo test --locked
```

### 4. Build Production Installer

```bash
# From buz-ide/development:

# Windows NSIS installer (.exe)
npm run tauri build -- --bundles nsis

# Default platform bundles (Windows .exe/.msi, Linux .AppImage/.deb, macOS .dmg/.app)
npm run tauri build
```

Compiled installers are output under `development/src-tauri/target/release/bundle/`.

## Architecture & Tech Stack

| Layer | Technology |
| --- | --- |
| **Desktop Shell & Backend** | Rust · Tauri v2 (`26` modules, `104` IPC commands) |
| **Editor & Terminal** | CodeMirror 6 · xterm.js (`portable-pty`) |
| **Frontend UI & State** | React 18 · TypeScript · Tailwind CSS · Radix UI · Zustand |
| **Protocols** | LSP (Language Server) · DAP (Debug Adapter) · MCP (Model Context Protocol) |
| **AI Providers** | Ollama (Native) · OpenRouter · OpenAI · Anthropic · Gemini · Groq · DeepSeek · Custom |

## Buz Ecosystem

| Repository | Purpose |
| --- | --- |
| **[`buz-ide`](https://github.com/omaraldhafeeri/buz-ide)** | Core desktop IDE & terminal install scripts (this repository) |
| **[`buz-extensions`](https://github.com/omaraldhafeeri/buz-extensions)** | Official Zero-Trust SHA-256 registry for language packs, themes, agents, and MCP tools |
| **[Official Website](https://buz.omaraldhafeeri.workers.dev/)** | Live GitHub Releases downloads, interactive theme previews, docs, and Zero-Trust extensions directory |

## Community, Security & License

- **Updates on X:** Follow [@justiosa](https://x.com/justiosa) for release notes and progress updates.
- **Security:** Found a vulnerability? Please report it privately via [SECURITY.md](./SECURITY.md).
- **License:** Released under the **[MIT License](./LICENSE)**.

## Languages

- **English** (Current)
- **[العربية (Arabic)](./README.ar.md)**
