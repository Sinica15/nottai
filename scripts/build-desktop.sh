#!/usr/bin/env bash
# macOS desktop build: Tauri .app + plain DMG (hdiutil; the fancy `tauri` DMG step needs Finder automation permission).
set -euo pipefail
cd "$(dirname "$0")/.."
pnpm --filter @pos/desktop tauri build
APP="apps/desktop/src-tauri/target/release/bundle/macos/Personal OS.app"
mkdir -p dist
hdiutil create -quiet -volname "Personal OS" -srcfolder "$APP" -ov -format UDZO "dist/PersonalOS-macos-$(uname -m).dmg"
echo "→ dist/"; ls -lh dist
