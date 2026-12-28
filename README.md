# Personal OS

AI-native second brain / agent workspace. **Current state: Phase 0 vertical slice** — shared AI chat across
desktop and mobile with streaming, persisted history, and a pluggable agent runner. Read `docs/implementation/progress.md`
for exactly what is and isn't verified.

## Run it
```bash
pnpm install
cp .env.example .env            # set API_TOKEN and RUNNER_TOKEN (e.g. openssl rand -hex 24)
pnpm docker:up                  # backend in Docker (http://localhost:8787/health)
pnpm dev:runner                 # on the host: runs agents (mock always; Claude Code once logged in)
pnpm dev:desktop                # Tauri window  (or `pnpm dev:desktop:web` for just the web UI on :1420)
pnpm dev:mobile                 # Expo; open in Expo Go / simulator. Real phone: server URL = http://<Mac LAN IP>:8787
```
Real AI: `claude auth login` once (your subscription; the runner never uses `ANTHROPIC_API_KEY`).
Without it only the explicit **Mock** agent works. Check: `pnpm test && pnpm typecheck && pnpm lint`,
then with server+runner up: `cd scripts && node --env-file=../.env --import tsx e2e.ts`.

## Builds (artifacts land in `dist/`, git-ignored)
```bash
pnpm build:desktop   # Tauri → Personal OS.app + PersonalOS-macos-<arch>.dmg (unsigned, not notarized)
pnpm build:android   # PersonalOS-android.apk (release, debug-keystore signed → sideload only)
```
First launch: enter the server URL and `API_TOKEN` (Android emulator: `http://10.0.2.2:8787`; real phone: your computer's LAN IP). The Android build allows cleartext HTTP so LAN use works; put the server behind HTTPS (`docker-compose.vps.yml`) for anything beyond your own network.
macOS: right-click → Open the first time (Gatekeeper, app is unsigned).

## Dev builds
```bash
# Phone (USB debugging): debug APK with expo-dev-client, JS served by Metro
cd apps/mobile/android && ./gradlew assembleDebug && adb install -r app/build/outputs/apk/debug/app-debug.apk
adb reverse tcp:8081 tcp:8081 && pnpm --filter @pos/mobile exec expo start --dev-client
pnpm dev:desktop    # Tauri dev window (hot reload)
```

## More commands
```bash
pnpm docker:runner            # Linux runner with Claude Code in Docker; login once: docker compose run --rm -it runner claude auth login
pnpm dev:worker               # host worker: OCR (Apple Vision) + Whisper (needs `brew install whisper-cpp` + a ggml model, see .env.example)
pnpm import:telegram ../../fixtures/telegram-export --dry-run     # Telegram Desktop JSON export (path relative to apps/telegram-bot)
pnpm dev:telegram             # Telegram bot (needs TELEGRAM_BOT_TOKEN + TELEGRAM_ALLOWED_IDS)
pnpm check:mcp                # drives the MCP server over stdio against the running backend
```
Agents get Personal OS tools through MCP when `MCP_TOKEN` is set (read-only unless `MCP_WRITE=1`). Anything the agent
wants to do beyond read-only tools appears as an Approve/Deny card in the chat panel.

Files/git/terminal for a workspace: bind a folder under `WORKSPACES_ROOT` (Docker: `/workspaces`, shared volume with the runner) in the workspace view.

VPS/HTTPS, runner tokens and backups: `docs/architecture/deployment-vps.md` (prepared, not deployed).

Roadmap with exact status per phase: `docs/implementation/roadmap.md`.

Docs: `docs/architecture/*`, `docs/decisions/*`, `docs/implementation/*`.
