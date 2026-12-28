#!/usr/bin/env bash
set -euo pipefail

# Buz IDE — Clean Uninstaller (macOS & Linux)
BUZ_INSTALL_DIR="${BUZ_INSTALL_DIR:-$HOME/.local/bin}"
PURGE_DATA="${BUZ_PURGE_DATA:-0}"

rm -f "${BUZ_INSTALL_DIR}/buz"
echo "[ok] Removed ${BUZ_INSTALL_DIR}/buz"

if [[ "$(uname -s)" == "Darwin" && -d "/Applications/Buz IDE.app" ]]; then
  rm -rf "/Applications/Buz IDE.app"
  echo "[ok] Removed /Applications/Buz IDE.app"
fi

if [[ "$PURGE_DATA" == "1" ]]; then
  rm -rf "$HOME/.buz-ide"
  echo "[ok] Purged isolated toolchains & config at ~/.buz-ide"
else
  echo "[info] Kept ~/.buz-ide (set BUZ_PURGE_DATA=1 to remove toolchains & config)."
fi
