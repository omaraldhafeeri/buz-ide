#!/usr/bin/env bash
set -euo pipefail

# Buz IDE — Universal Terminal Installer (macOS & Linux)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/omaraldhafeeri/buz-ide/main/install.sh | bash
# Optional env vars:
#   BUZ_VERSION=v0.1.0              (default: latest)
#   BUZ_INSTALL_DIR=...             (default: $HOME/.local/bin)
#   BUZ_REPO=omaraldhafeeri/buz-ide (default: omaraldhafeeri/buz-ide)
#   BUZ_LOCAL_ARTIFACT=...          (optional local file for offline/test installs)
#   BUZ_LOCAL_SHA256=...            (optional expected SHA-256 for local artifact)
#   BUZ_DRY_RUN=1                   (print resolved plan without modifying disk)

BUZ_REPO="${BUZ_REPO:-omaraldhafeeri/buz-ide}"
BUZ_VERSION="${BUZ_VERSION:-latest}"
BUZ_INSTALL_DIR="${BUZ_INSTALL_DIR:-$HOME/.local/bin}"
BUZ_DRY_RUN="${BUZ_DRY_RUN:-0}"
TMP_DIR=""
MOUNT_DIR=""

BOLD='\033[1m'
DIM='\033[2m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
RED='\033[0;31m'
RESET='\033[0m'

info()  { printf "${BOLD}[buz]${RESET} %s\n" "$*"; }
ok()    { printf "${GREEN}[ok]${RESET}  %s\n" "$*"; }
warn()  { printf "${YELLOW}[warn]${RESET} %s\n" "$*"; }
fail()  { printf "${RED}[err]${RESET} %s\n" "$*" >&2; exit 1; }

cleanup() {
  if [[ -n "${MOUNT_DIR:-}" && -d "$MOUNT_DIR" ]]; then
    hdiutil detach -quiet "$MOUNT_DIR" 2>/dev/null || true
    rm -rf "$MOUNT_DIR"
  fi
  if [[ -n "${TMP_DIR:-}" && -d "$TMP_DIR" ]]; then
    rm -rf "$TMP_DIR"
  fi
}
trap cleanup EXIT

detect_platform() {
  local os arch
  os="$(uname -s | tr '[:upper:]' '[:lower:]')"
  arch="$(uname -m)"

  case "$os" in
    linux)  OS="linux" ;;
    darwin) OS="macos" ;;
    *)      fail "Unsupported OS: $os. On Windows, run install.ps1 in PowerShell." ;;
  esac

  case "$arch" in
    x86_64|amd64)  ARCH="x64" ;;
    arm64|aarch64) ARCH="aarch64" ;;
    *)             fail "Unsupported CPU architecture: $arch" ;;
  esac
}

compute_sha256() {
  local file="$1"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$file" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$file" | awk '{print $1}'
  else
    fail "Neither sha256sum nor shasum found; cannot verify download integrity."
  fi
}

resolve_version() {
  RELEASE_JSON=""
  if [[ "$BUZ_VERSION" != "latest" ]]; then
    TAG="$BUZ_VERSION"
    return
  fi
  if [[ -n "${BUZ_LOCAL_ARTIFACT:-}" ]]; then
    TAG="v0.1.0-local"
    return
  fi
  command -v curl >/dev/null 2>&1 || fail "curl is required."
  local api_url="https://api.github.com/repos/${BUZ_REPO}/releases/latest"
  RELEASE_JSON="$(curl -fsSL -H "Accept: application/vnd.github+json" -H "User-Agent: buz-installer" "$api_url")"
  TAG="$(printf '%s' "$RELEASE_JSON" | sed -n 's/.*"tag_name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  [[ -n "$TAG" ]] || fail "Could not resolve latest release tag from ${api_url}"
}

resolve_asset_url() {
  local ver_no_v="${TAG#v}"
  local pattern=""

  if [[ "$OS" == "macos" ]]; then
    ASSET_NAME="Buz.IDE_${ver_no_v}_${ARCH}.dmg"
    pattern="_${ARCH}\.dmg\""
  else
    if [[ "$ARCH" == "aarch64" ]]; then
      ASSET_NAME="Buz.IDE_${ver_no_v}_aarch64.AppImage"
      pattern="aarch64\.AppImage\""
    else
      ASSET_NAME="Buz.IDE_${ver_no_v}_amd64.AppImage"
      pattern="amd64\.AppImage\""
    fi
  fi

  DOWNLOAD_URL=""
  if [[ -n "${RELEASE_JSON:-}" ]]; then
    DOWNLOAD_URL="$(printf '%s' "$RELEASE_JSON" | grep -oE "https://github\.com/${BUZ_REPO}/releases/download/[^\"]+" | grep -E "${pattern%\"}$" | head -n 1 || true)"
  fi

  if [[ -n "$DOWNLOAD_URL" ]]; then
    ASSET_NAME="$(basename "$DOWNLOAD_URL")"
  else
    DOWNLOAD_URL="https://github.com/${BUZ_REPO}/releases/download/${TAG}/${ASSET_NAME}"
  fi
  CHECKSUM_URL="${DOWNLOAD_URL}.sha256"
}

remove_stale_binary() {
  local target="$1"
  if [[ -e "$target" || -L "$target" ]]; then
    info "Removing stale existing binary at ${target}..."
    rm -f "$target"
  fi
}

install_linux_artifact() {
  local src="$1"
  mkdir -p "$BUZ_INSTALL_DIR"
  local dest="${BUZ_INSTALL_DIR}/buz"
  remove_stale_binary "$dest"
  cp "$src" "$dest"
  chmod +x "$dest"
  ok "Installed Buz IDE CLI/AppImage to ${dest}"

  local data_home="${XDG_DATA_HOME:-$HOME/.local/share}"
  local apps_dir="${data_home}/applications"
  local icons_dir="${data_home}/icons/hicolor/256x256/apps"
  local icon_path="${icons_dir}/buz-ide.png"
  mkdir -p "$apps_dir" "$icons_dir"

  if command -v curl >/dev/null 2>&1; then
    local icon_url="https://raw.githubusercontent.com/${BUZ_REPO}/main/development/src-tauri/icons/icon.png"
    curl -fsSL "$icon_url" -o "$icon_path" 2>/dev/null || true
  fi

  local icon_entry="buz-ide"
  if [[ -s "$icon_path" ]]; then
    icon_entry="$icon_path"
  fi

  cat > "${apps_dir}/buz-ide.desktop" <<DESKTOP_EOF
[Desktop Entry]
Name=Buz IDE
Comment=Fast, lightweight AI-native desktop IDE built with Rust and Tauri v2
Exec=${dest} %F
TryExec=${dest}
Icon=${icon_entry}
Terminal=false
Type=Application
Categories=Development;IDE;
StartupNotify=true
StartupWMClass=buz-ide
DESKTOP_EOF

  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "$apps_dir" 2>/dev/null || true
  fi
  if command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -f -t "${data_home}/icons/hicolor" 2>/dev/null || true
  fi
  ok "Created desktop launcher with icon at ${apps_dir}/buz-ide.desktop"
}

install_macos_dmg() {
  local dmg="$1"
  MOUNT_DIR="$(mktemp -d)"
  info "Mounting ${dmg}..."
  hdiutil attach -nobrowse -quiet -mountpoint "$MOUNT_DIR" "$dmg"

  local app_dest="/Applications/Buz IDE.app"
  if [[ -d "$app_dest" ]]; then
    info "Removing older Buz IDE.app..."
    rm -rf "$app_dest"
  fi
  cp -R "${MOUNT_DIR}/Buz IDE.app" "$app_dest"
  hdiutil detach -quiet "$MOUNT_DIR" || true
  rm -rf "$MOUNT_DIR"
  MOUNT_DIR=""

  mkdir -p "$BUZ_INSTALL_DIR"
  local cli_link="${BUZ_INSTALL_DIR}/buz"
  remove_stale_binary "$cli_link"
  ln -s "${app_dest}/Contents/MacOS/buz-ide" "$cli_link"
  ok "Installed Buz IDE.app and linked 'buz' CLI at ${cli_link}"
}

ensure_path_hint() {
  case ":${PATH}:" in
    *":${BUZ_INSTALL_DIR}:"*) ;;
    *)
      warn "${BUZ_INSTALL_DIR} is not in your PATH yet."
      printf "  ${DIM}Add this line to ~/.bashrc or ~/.zshrc:${RESET}\n"
      printf "  export PATH=\"%s:\$PATH\"\n" "$BUZ_INSTALL_DIR"
      ;;
  esac
}

main() {
  detect_platform
  resolve_version
  resolve_asset_url

  info "Platform: ${OS}/${ARCH} · Release: ${TAG}"

  if [[ "$BUZ_DRY_RUN" == "1" ]]; then
    info "[dry-run] Would download: ${DOWNLOAD_URL}"
    info "[dry-run] Would verify SHA-256 from: ${CHECKSUM_URL}"
    info "[dry-run] Would remove stale binary and install to: ${BUZ_INSTALL_DIR}/buz"
    exit 0
  fi

  local artifact expected_sha actual_sha
  TMP_DIR="$(mktemp -d)"

  if [[ -n "${BUZ_LOCAL_ARTIFACT:-}" ]]; then
    [[ -f "$BUZ_LOCAL_ARTIFACT" ]] || fail "Local artifact not found: ${BUZ_LOCAL_ARTIFACT}"
    artifact="$BUZ_LOCAL_ARTIFACT"
    expected_sha="${BUZ_LOCAL_SHA256:-}"
    info "Using local artifact: ${artifact}"
  else
    artifact="${TMP_DIR}/${ASSET_NAME}"
    info "Downloading ${ASSET_NAME}..."
    curl -fL --progress-bar "$DOWNLOAD_URL" -o "$artifact"
    if curl -fsSL "$CHECKSUM_URL" -o "${TMP_DIR}/checksum.sha256" 2>/dev/null; then
      expected_sha="$(awk '{print $1}' "${TMP_DIR}/checksum.sha256" | head -n 1)"
    else
      expected_sha=""
    fi
  fi

  actual_sha="$(compute_sha256 "$artifact")"
  if [[ -n "$expected_sha" ]]; then
    if [[ "$actual_sha" != "$expected_sha" ]]; then
      fail "SHA-256 mismatch! Expected ${expected_sha}, got ${actual_sha}"
    fi
    ok "SHA-256 verified (${actual_sha:0:16}...)"
  fi

  if [[ "$OS" == "macos" && "$artifact" == *.dmg ]]; then
    install_macos_dmg "$artifact"
  else
    install_linux_artifact "$artifact"
  fi

  ensure_path_hint
  ok "Done! Run 'buz .' inside any project folder to launch Buz IDE."
}

main "$@"
