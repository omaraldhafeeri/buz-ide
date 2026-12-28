<div align="center">

<img src="./assets/banner.svg" alt="Buz Extensions — Official Zero-Trust Registry for Buz IDE" width="100%" />

<br />

[![Zero-Trust SHA-256](https://img.shields.io/badge/Security-Zero--Trust%20SHA--256-10B981?style=flat-square)](./schema)
[![Categories](https://img.shields.io/badge/Categories-Languages%20%7C%20Agents%20%7C%20Themes%20%7C%20Tools-38BDF8?style=flat-square)](#-extension-categories)
[![Declarative Manifests](https://img.shields.io/badge/Format-Declarative%20JSON-A78BFA?style=flat-square)](./index.json)
[![Node.js](https://img.shields.io/badge/Verify-Node%20%3E%3D18-F59E0B?style=flat-square)](#-for-contributors)

**The official, Zero-Trust extension registry for [Buz IDE](https://github.com/omaraldhafeeri/buz-ide).**
<br />
Extend Buz IDE with sandboxed language toolchains, specialized AI agents, live-preview themes, and MCP tools — all installed safely in one click.

[Browse Registry (`index.json`)](./index.json) · [Why Buz Extensions](#-why-buz-extensions) · [Categories](#-extension-categories) · [Verify Locally](#-for-contributors)

**Languages:** English · [العربية](./README.ar.md)

</div>

## What Is Buz Extensions?

**Buz IDE** is designed to stay fast, focused, and lightweight at its core. **Buz Extensions** is the modular ecosystem that adapts Buz IDE to your exact stack — whether you are writing systems code, auditing a repo with AI agents, connecting external MCP servers, or customizing your workspace look.

Everything in this repository powers the built-in **Extensions Marketplace** inside Buz IDE and the online **Extensions Directory** on the Buz website, keeping discovery, installation, and updates seamlessly in sync.

## Why Buz Extensions?

- **Deep Native Integration with Buz IDE** — Extensions plug directly into Buz IDE's core contracts (LSP intelligence, DAP debugging, AI Agent workflows, Theme engine, and MCP tool hosts) with zero manual wiring.
- **Zero-Trust by Design** — Executable install scripts (`.sh`, `.ps1`, `.bat`, `.exe`) are strictly forbidden in this repository. Every package is a declarative `manifest.json` referencing official HTTPS upstream releases verified by **SHA-256** inside Buz IDE's sandboxed Rust installer.
- **Clean, Isolated Toolchains** — Language runtimes install cleanly into `~/.buz-ide/toolchains/<id>` and integrate automatically with Buz IDE's terminal and debugger — never polluting your global system `PATH`.
- **Curated & Automated** — Weekly automated checks track official upstream language releases and enforce strict schema and hash validation before any update lands.

## Extension Categories

Buz Extensions is organized into four focused categories, each tailored to a core part of the developer workflow:

### 1. Languages
Full, isolated language packs combining official runtimes, LSP code intelligence, and DAP debugging out of the box.
- **Python** — Standalone CPython runtime with integrated language server and interactive debugging, ready in one click without touching system Python.
- **Rust** — Official `rustup` + Cargo toolchain paired with `rust-analyzer` for fast diagnostics, completions, and Cargo workflow support.

### 2. AI Agents
Purpose-built AI agents that integrate natively into Buz IDE's workspace with clear permission scopes and structured workflows.
- **Code Reviewer** — A focused read-only review agent that inspects diffs and source files for bugs, edge cases, and clean-code improvements.
- **Security Checker** — A defensive audit agent (with specialized sub-agents) that scans codebases for OWASP risks, leaked secrets, and unsafe patterns.

### 3. Themes
Hand-picked dark color schemes validated against Buz IDE's theme contract — complete with a **live IDE preview** right inside the marketplace before you install.
- **Zinc Premium** — Signature dark zinc-graphite surfaces (`#141417`) with brushed silver accents and high-contrast syntax.
- **Catppuccin Mocha** — Soothing pastel accents over warm dark surfaces for long coding sessions.
- **Tokyo Night** — Crisp electric blues and soft violet highlights inspired by Tokyo's skyline at night.

### 4. Tools
Protocol packs and developer utilities that expand what Buz IDE and its AI agents can connect to.
- **MCP Tools Pack** — A ready-to-use Model Context Protocol starter pack that connects Buz IDE's AI workspace to external tools and local workflows.

> Looking for the full list of published extensions and versions? Open [`index.json`](./index.json) or browse directly inside **Buz IDE → Extensions**.

## How It Connects to Buz IDE

1. **Discover** — Open the **Extensions** panel in Buz IDE to search by category, inspect permissions, and preview themes live.
2. **Verify** — Buz IDE downloads only from official HTTPS upstream URLs declared in `manifest.json` and checks every SHA-256 digest before extraction.
3. **Activate** — Runtimes, LSP/DAP servers, AI agents, themes, and MCP tools wire themselves into your workspace automatically.

## For Contributors

This registry runs with zero external npm dependencies (Node.js `>= 18`). Before opening a pull request, run the full schema, Zero-Trust policy, and index verification suite:

```bash
npm run verify
```

## Languages

- **English** (Current)
- **[العربية (Arabic)](./README.ar.md)**
