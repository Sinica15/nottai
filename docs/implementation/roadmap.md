# Roadmap

Legend: ✅ implemented **and run/tested** · 🟡 implemented, partly verified or simplified · ⬜ not started

## Phase 0 — feasibility ✅
Docker backend, Tauri shell compiles, Expo app in simulator, real Claude Code via subscription CLI (streaming, resume, tool calls, cancel, approvals), shared history.

## Phase 1 — core
✅ monorepo, Docker, SQLite+Drizzle migrations, zod contracts, bearer auth (client/runner/scoped-MCP tokens), local content-addressed file storage, runner protocol, desktop shell (resizable chat panel, collapsible sidebar, command palette ⌘K, shortcuts, light/dark, persisted layout), mobile shell (tabs).
🟡 desktop "tabs" and TanStack Router are not used (state-based navigation) · ⬜ S3 storage, backup/restore command.

## Phase 2 — inbox & knowledge
✅ inbox (text/url/files/photos/voice), convert-without-destroying-original, notes/ideas/references (+revisions, tags, relations, sensitive flag), FTS5 search (Cyrillic ok), Telegram export importer (dry-run, idempotent, original dates, media) · 🟡 Telegram bot (mapping unit-tested; **never run against live Telegram**) · ⬜ AI-assisted classification suggestions, markdown import/export, Telegram bot long media (>20 MB).

## Phase 3 — agent workspace
✅ workspaces (no directory needed), conversations ↔ workspace, context builder with preview + sensitive/secret exclusion, 4 context modes (selected/workspace/related FTS/global FTS), MCP server (21 tools), approval workflow via `--permission-prompt-tool`, audit log, artifacts, decisions, tool-call rendering.
🟡 only Claude Code adapter (+mock) · ⬜ ACP/Codex/OpenCode adapters, conversation branching, model selection, usage tracking, artifact viewer UI.

## Phase 4 — canvas
✅ XYFlow canvas, cards, edges, multi-select, quote cards from AI replies (selection → button or drag) with message id/conversation id/range/snapshot + "open source", "discuss selected" → context, MCP can add cards/edges.
🟡 AI "propose cards" is possible via MCP but there is no dedicated suggestion UI · ⬜ groups, images/code/file nodes, mobile canvas view (mobile can add a quote by long-press).

## Phase 5 — local processing
✅ job queue with leases/heartbeat/retries/idempotent completion, worker, **OCR via Apple Vision verified on real RU+EN image**, results feed FTS · 🟡 Whisper pipeline (ffmpeg→whisper-cli) verified with a stub binary only: **whisper.cpp not installed here** · ⬜ embeddings/semantic search, CLIP, video-note handling beyond audio extraction.

## Phase 6 — organizer
✅ tasks (due/scheduled/priority/subtasks field/estimate/recurrence/dependencies/milestone/backlog), Today, week/month calendar, recurring events, time-blocking by drag, external-id dedupe, quest planning (scope vs backlog, week budget) · ⬜ Google Calendar/Tasks OAuth sync, reminders delivery, day view, subtasks UI, actual-duration tracking UI.

## Phase 7 — materialized workspaces
✅ file tree + text preview, git status/diff (incl. untracked)/log/init/commit, one-shot terminal, all confined to `WORKSPACES_ROOT` (realpath-checked), client token only; `materialize_workspace` (MCP, approval-gated) · verified in tests and in the desktop UI against Docker.
🟡 terminal is a one-shot command runner (30 s, 100 KB cap), **not** an interactive PTY/xterm · ⬜ git clone from `repositoryUrl`, branch/push/pull, file editing, side-by-side diff, binary/image preview, per-file stage/discard.

## Phase 8 — remote execution
✅ per-runner tokens (hashed, revocable, named in audit), HTTPS via Caddy overlay (`docker-compose.vps.yml`, verified locally: https ok, http→308, API loopback-only), backup/verify/restore with manifest (verified in tests and inside the Docker container), runner reconnect after server restart (verified with the Docker runner), deployment guide `docs/architecture/deployment-vps.md`.
🟡 shared `RUNNER_TOKEN` still accepted as fallback · ⬜ actual VPS deployment (deliberately not done), off-site/scheduled backups, rate limiting, mTLS/Tailscale option, runner health alerts.
