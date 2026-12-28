# Security Policy

## Supported Versions

Buz IDE is currently in **Early Beta (`0.1.x`)**. Security fixes are applied to the latest `0.1.x` release on the `main` branch.

| Version | Supported |
| ------- | --------- |
| `0.1.x` | Yes |
| `< 0.1.0` | No |

## Reporting a Vulnerability

If you discover a security vulnerability in Buz IDE (for example, workspace path traversal, command-execution bypass, keychain handling issue, or extension verification bypass), **please do not open a public GitHub issue**.

Instead, report it privately through GitHub Security Advisories:

- **Private Report:** [Open a Security Advisory](https://github.com/omaraldhafeeri/buz-ide/security/advisories/new)

Please include:
1. A clear description of the issue and affected component (Rust backend, frontend, extension installer, or agent tool).
2. Minimal steps to reproduce or a proof-of-concept.
3. Your operating system and Buz IDE version.

We aim to acknowledge reports within **72 hours** and coordinate a fix before public disclosure.

## Security Architecture

- **OS Keychain Secret Storage:** Cloud LLM API keys are stored in the operating system's native credential manager (Windows Credential Manager / macOS Keychain / Linux Secret Service) — never in plaintext `config.json`.
- **Workspace-Confined Agent Tools:** Built-in AI agent file and terminal tools enforce canonicalized path containment inside the active workspace root, with explicit permission tiers (`Read-Only`, `Read-Write`, `Full Access`).
- **Zero-Trust Extensions Registry:** Official packages from [`buz-extensions`](https://github.com/omaraldhafeeri/buz-extensions) use declarative JSON manifests with HTTPS upstream URLs verified by **SHA-256** inside the Rust installer — executable install scripts are forbidden.
- **Reproducible CI Builds:** Official release installers are compiled automatically on GitHub Actions directly from public source code.
