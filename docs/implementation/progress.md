# Progress (2026-12-06)

## Verified by running
| Check | Result |
|---|---|
| `pnpm typecheck` / `pnpm lint` (tsc) across all workspaces | turbo: 7/7 tasks successful (typecheck, lint, test each) |
| Server tests (auth, full turn, idempotent events, resume, agent switch, cancel) | 4 pass |
| Adapter + api-client unit tests | 6 pass |
| Backend in Docker (`docker compose up --build`), healthcheck healthy, data survives `restart` | yes |
| Host runner → Dockerised server, mock agent, streaming | yes |
| `scripts/e2e.ts`: two clients, A sends, B sees 74 live deltas, B continues same chat; 4 messages persisted | yes |
| Desktop React UI (Vite, in browser pane): connects, lists chats, sends, streams, shows tool call | yes |
| Tauri shell: `tauri build --debug --no-bundle` compiles | yes (window not interactively inspected; UI verified via Vite in browser) |
| Expo app in iOS Simulator (Expo Go): connects to Docker backend, shows history written from desktop | yes |

## Real Claude Code (Linux runner in Docker, subscription login) — verified 2026-12-06
Create session, streaming, resume (model recalled a word from turn 1), tool call (Glob completed and shown), cancel (stops, status `cancelled`) all work.
Bug found and fixed by this test: client sent `content-type: json` with empty body on cancel -> 400, so Stop never worked.

## Phase 2–6 slice (2026-12-06, second session) — verified by running
| Check | Result |
|---|---|
| `pnpm typecheck` / `lint` / `test` (turbo, 10 packages) | all green; 29 unit/integration tests |
| Server tests (15): auth, inbox→convert keeps original, FTS (Cyrillic), upload dedupe + job lease/idempotent complete, recurrence/dependency/today/week-plan, recurring events + external-id dedupe + time-block, canvas quote provenance, context exclusions, scoped MCP token, approval timeout, audit | pass |
| MCP server over real stdio (`pnpm check:mcp`): 21 tools, create+search, approval_prompt blocks until the *user* decides | pass |
| **Real Claude Code** asked to write a file → approval requested → approved by client → file written | pass (1 short turn) |
| Apple Vision OCR on a generated RU+EN image → worker → text searchable | pass |
| Telegram importer on synthetic export: dry-run, import (5 created), re-run (0 created), original dates kept | pass |
| Desktop UI in browser: Today, Inbox convert, Canvas render, quote card from AI reply with "open source" | pass |
| Mobile (simulator): tabs render; note typed **while server was stopped** was queued on the phone and arrived after restart (idempotent `mobile:` id) | pass |

### Phase 7 (2026-12-06) — verified by running
| Check | Result |
|---|---|
| Server tests (now 20): tree/read, `../` and symlink escape refused, dir outside root refused, git init→status→commit→diff→log, exec (cwd, exit code, timeout), MCP token 403, CORS preflight | pass |
| Docker server rebuilt with git; desktop UI: bind `/workspaces/demo`, tree, git init, command run, diff highlighting, commit shows in log | pass |
| Bug found by the UI check: CORS allowed only GET/HEAD/POST so every browser PATCH failed — fixed | fixed |

### Phase 8 (2026-12-06) — verified by running
| Check | Result |
|---|---|
| Server tests (now 22): per-runner token issue/auth/revoke, hash-only storage, 401 on `/api`, audit actor `worker:<name>`, backup round-trip, tamper detection, restore moves old data aside | pass |
| Docker: server rebuilt with migration 0002; runner re-registered by itself after server restart | pass |
| Docker: live token mint → accepted on runner route (400=authenticated), 401 on `/api`, 401 after revoke | pass |
| Docker: `pnpm backup` + `backup:verify` inside container (3 files) | pass |
| Caddy overlay locally: `https://localhost/health` ok, http→308 | pass (local test cert; **no real domain/Let's Encrypt/VPS tested**) |

### Repo move + builds (2026-12-06)
| Check | Result |
|---|---|
| Project moved from `personal-os/` to repo root; `pnpm install`, typecheck, tests 10/10; Docker project name pinned (`name: personal-os`) so volumes/data survived; server + runner healthy | pass |
| `pnpm tauri build`: `Personal OS.app` (arm64, 8.5 MB) builds and the process starts | pass (window contents not inspected) |
| DMG: Tauri's own DMG step fails without Finder-automation permission → plain DMG via `hdiutil` (3.4 MB) | built, **not opened/mounted-tested**, unsigned |
| Android release APK (65 MB, `dev.personalos.mobile`) installed on an API 34 emulator, launches, connected over cleartext to the Docker server at `10.0.2.2:8787` and showed real inbox data | pass |

### VoiceTrack import + data reset (2026-12-06)
| Check | Result |
|---|---|
| All demo/mock data (soldering workspace, e2e chats, synthetic Telegram, standup events, demo folders) wiped after a verified backup (`backups/pre-clean-*`, git-ignored) | done |
| VoiceTrack DB exported over adb (debug build over same-signature install, original APK restored) | done; phone app still shows its data |
| `pnpm import:voicetrack`: 31 transcripts, 3 notes, 3 ideas, 33 tasks (21 done, 12 backlog); re-run creates nothing; original dates kept | pass |

### Notion import (2026-12-06)
| Check | Result |
|---|---|
| `pnpm import:notion <export dir> [--dry-run]` on a real Markdown+CSV export (157 files): 49 tasks, 37 notes/references (23 flagged **sensitive**: Reflections + a page that looks like it holds secrets), 3 sub-pages linked `part_of` their task, 11 attachments | pass |
| Twin pages (old `todo*` copies of tracker rows, found through each row's `Description` link) imported once; link-only index pages and People skipped; re-run creates nothing (130 duplicates detected) | pass |
| Leading symbols (⚪🟡🔵🟠🔴) are **complexity** per the export's own legend, so they became tags, not priority; Status mapped (Not started→todo/backlog, In progress→doing, Done→done, Archived→cancelled) | by inspection of data |
| New `POST /api/jobs/:id/retry`; stale worker processes from the old folder path killed; 10 OCR jobs re-run → completed | pass |
| Video attachment (`.mov`) left as a pending transcribe job: whisper.cpp is not installed | open |

### Editor + images (2026-12-06)
| Check | Result |
|---|---|
| New editor (CodeMirror 6, markdown stays the source of truth): headings/bold/links rendered off the cursor line, checkboxes, image widgets, ⌘B/⌘I, paste/drop/pick image → upload → `![](pos-att:<id>)` | verified in the desktop UI (render, paste-upload; discard left the task unchanged) |
| Notion images: 11 placeholders relinked to real attachments (`pnpm relink:attachments`), dead Notion page links stripped; note and task drawers show them (images fetched with the bearer token → blob URLs) | pass |
| New: Tasks section (filters, search, add) and task drawer with the same editor; `GET /api/tasks/:id`, `POST /api/attachments`, `GET /api/attachments/:id/info` | pass (server tests: 25) |
| **Found while checking:** one imported screenshot was a wallet **recovery phrase**; its note is now flagged sensitive, OCR text of secret-looking content is no longer stored/indexed (`looksSecret`), and `POST /api/maintenance/scrub-secrets` removed the already-indexed text | fixed; the image file itself is still stored |

### Still NOT verified
Whisper (binary/model absent; pipeline tested with a stub), Telegram bot against live Telegram, voice recording/camera/file pickers on a device (simulator has no mic/camera), share-sheet receiving (needs a dev build, not Expo Go), drag-text-to-canvas gesture (button path verified; native drag path unverified), deny path of approvals with real Claude, Tauri window UI (web UI verified instead).

## NOT verified / blockers
* Approvals for write tools (headless mode cannot prompt); resume after runner/container restart.
* Codex not installed. Physical phone over LAN not tested (use the Mac's LAN IP as server URL).
* Mobile → desktop *live* streaming was verified via two API clients (same code path), not by two UIs side by side.
* Tool/approval workflow, auth hardening, TLS: see security.md.

## Known limitations
Static tokens; open CORS; no pagination; titles are never auto-generated; Docker image runs TypeScript via tsx (no build step); `node-linker=hoisted` is set because Expo needs it.

## Telegram export import (encrypted TGX1 viewer format)
- `scripts/import-telegram-tgx.ts` + `scripts/lib-tgx.mjs` (`pnpm import:telegram-tgx <dir>`, password via `TGX_PASSWORD`, never stored). Decrypts PBKDF2/AES-256-CTR/HMAC chunks, verifies the password check and every chunk's MAC.
- Ran on the user's Saved Messages export: 3172 messages → inbox items (source `telegram`, `externalId telegram:saved:<id>`, original dates kept); 1427 attachments (photos, small docs, voice); 358 videos and 266 heavy/executable/archive files skipped (names recorded in item text). 1834 left `new`, 1338 media-only items set `processed`. Re-run is idempotent (dry-run: 0 errors).
- Not verified: OCR/transcription of the new attachments (worker jobs run in background; Whisper still not installed).

## Inbox auto-categorisation (rule-based, no LLM)
- `scripts/categorize-inbox.ts` (`pnpm categorize:inbox [--apply]`): regex/domain rules guess a category (`кат: …` tag) plus topic tags for `new` inbox items via `PUT /api/tags`; originals/status untouched. Ran with `--apply` on 1834 items; tags carry over on convert.
- Heuristic only: "секреты" (138) is deliberately over-inclusive (IBAN/keys/UUID patterns) and is a tag, not yet an exclusion from AI context for inbox items.

## LLM review of inbox categories (done in-session, no external API)
- Claude read compact excerpts (~985 non-trivial items; secret-tagged, skipped/not-imported media items excluded from the pass) and set `кат:` / `тип:` (заметка|идея|задача|список|референс|дневник|мем|секрет|мусор|ссылка|файл) + topic tags via `scripts/apply-llm-categories.ts`; remaining items got a default `тип:`. 51 more items flagged `секреты` (passwords, IBANs, cards, tokens) after being spotted by reading.
- Original dates: Telegram message dates were already stored as `originalDate` on import; nothing further to recover.

## Inbox filters + bulk actions (desktop)
- `apps/desktop/src/views/Inbox.tsx`: New/Processed/Archived tabs, `кат:`/`тип:` chips with counts, search, "hide junk" (тип мусор / кат обрывки) on by default, checkbox selection, bulk → Notes/Ideas/Refs/Tasks/Archive (secrets skipped, confirm dialog), original date passed as `createdAt` on convert, secret items shown as "🔒 скрыто".
- Verified: `pnpm typecheck` + `pnpm test` green; Inbox rendered in the browser at :1420 (1241 of 1834 shown with junk hidden, chips with counts). Bulk convert not exercised on real data yet.
- Inbox delete: `DELETE /api/inbox/:id` (hard delete of the item + tags/relations/queued jobs/search entry; attachment files and derived notes kept), per-item and bulk Delete buttons with confirm; test added (26 server tests green), server image rebuilt. Browser confirm dialog not clicked through (deleted the test item via API).

## Claudexor engine integration (ADR 0007) — status 2026-12-07
**Verified by running (real engine v6.6.4 in Docker, this machine, linux/arm64):**
- Image builds with pinned SHA-256; `agent-engine` starts as non-root, healthcheck `healthy`, JSON logs, graceful stop (30 s).
- Gateway: no/invalid token → 401; `/v2/secrets` → 403; daemon token never leaves the container.
- `POST /v2/handshake` through the gateway; engine store id **identical after `--force-recreate`** (state persists in volume `engine-home`).
- `claudexor harness install claude|codex --yes` inside the container → Claude Code 2.1.337, Codex 0.174.0 installed (persisted in the volume). Container env contains no `*_API_KEY`.
- Real thread creation (`scope none`, delegated project workspace, both with `authPreference: subscription`), real turn submission, real SSE (`run.created … run.failed`), `final/summary.md` artifact read, `turns/lookup` (`not_found`), cancel body shape (`{control:{kind:"cancel"}}`), model discovery (`/v2/harnesses/claude/models` → live model list), quota (`not_logged_in` absences = *unknown*, not zero).
- Personal OS end to end: conversation with `agent:"claudexor"` → server → gateway → daemon; with no login the run fails with the engine's explicit "Claude subscription route is not ready" message and **no API-key fallback** (note: the engine's wording also mentions an API-key option; we never configure one).
- `pnpm typecheck` + `pnpm test` green (server 35 tests incl. 9 bridge tests against a **labelled fake daemon**: cursor resume + duplicate-frame drop, deterministic idempotency, refusal handling, workspace guard, store-replaced guard, cancel).

**NOT verified / blocked on the user (subscription login):**
- Any real model answer (Phase B smoke test): needs interactive login. Commands:
  `docker compose --profile engine up -d agent-engine`, then
  `docker compose exec -it agent-engine claudexor profiles login claude default` and
  `docker compose exec -it agent-engine claudexor auth login codex` (device-code), then `docker compose exec agent-engine claudexor auth status`.
  Whether each vendor permits this third-party use of subscriptions is for the user to confirm; the engine only uses the vendors' official CLIs.
- Real `harness.event` payload shapes for text/tool calls: the mapper follows the documented contract (`textKind`, `textDelta`, `payload.delta:true`) and falls back to `final/summary.md`; tool-call rendering is **not implemented** (events ignored). Thinking text is deliberately not shown.
- Interactive approvals (`interaction.requested`): only a notice is shown; no answer path yet. Quota/accounts UI, harness/model selectors, install/login buttons in the desktop settings, mobile selector: **not built** (API endpoints `/api/engine/{status,harnesses,accounts,quota,models/:h}` exist).
- MCP injection of the Personal OS MCP server into engine harnesses, multi-agent modes (review/parallel/best-of), conversation branching, harness switching with context hand-over, native-desktop-directory execution target: **not started**.
- Ed25519 manifest-signature verification; backup of `engine-home` (contains vendor credentials once logged in — back up like a secret, not with the Personal OS DB backup).

### Engine smoke test with real subscriptions (2026-12-07, after user login) — VERIFIED
- Profiles created with `claudexor profiles add <harness> <id>` (id `default` is reserved by the engine; used `claude-default`, `codex-default`) and logged in by the user: both report `available` (claude.ai login / ChatGPT login verified). Claude quota windows visible (5 h / 7 d); Codex plan label `plus`.
- One tiny turn each via Personal OS (conversation `agent:"claudexor"`, `engine.harness` claude / codex): both answered "pong", route `vendor_native` (subscription), `authPreference=subscription`; no API key configured anywhere.
- Real event shape corrected: `harness.event` payload `{type:"message", text, final?:true}` (complete messages; final answer repeated with `final:true`). Bridge now shows each message once; summary artifact (header stripped) is only a fallback.
- Session continuation: 2nd turn in the same conversation recalled the 1st; engine container recreated (`--force-recreate`) → logins still `available` and a 3rd turn still recalled the conversation (native session + credentials persist in `engine-home`).
- Tests: `pnpm typecheck` + `pnpm test` green (server 36).
- Still NOT verified/built: tool-call events/rendering (no tool-using run observed yet), approvals, desktop AI-Engine settings UI/selectors, MCP injection, multi-agent modes, mobile selector, abstract-vs-delegated *coding* run with real file edits (thread creation verified, no edit run yet).

## Secrets sorted and hidden from agents (2026-12-16)
- Convert now keeps the `sensitive` flag; a sensitive item cannot become a task.
- MCP token no longer receives sensitive or secret-looking inbox items, notes, revisions or search hits.
- Ran: `pnpm typecheck`, `pnpm test` (server 38), server rebuild; 189 secrets converted locally (177 reference, 12 note), all flagged sensitive; MCP token checks on inbox and notes returned 0.

## Task management view (2026-12-16)
- Tasks: list with bulk actions, weekly sprint planning (`milestone = sprint:<monday>`), board with WIP limit, keyboard triage; `DELETE /api/tasks/:id`; `dragDropEnabled: false` in Tauri for HTML drag and drop.
- Ran: `pnpm typecheck`, `pnpm test` (server 39, desktop 1), server rebuild; list, planning and triage opened in a browser at :1420. Not run: drag and drop, bulk actions on real data, the Tauri window.

## Knowledge tiles and bulk actions (2026-12-16)
- Keep-style tiles, newest first; corner checkbox selection; bulk archive (with undo), add tag, change kind, AI context; Archive view with restore and permanent delete (`DELETE /api/notes/:id?permanent=1`, archived notes only).
- Ran: `pnpm typecheck`, `pnpm test` (server 40), server rebuild; in a browser at :1420 two temporary notes were selected, archived and permanently deleted. Not run: the Tauri window.

## Plain titles (2026-12-16)
- `plainTitle` (contracts) strips markdown link syntax on convert; 73 existing note titles rewritten via PATCH (old titles kept in revisions).
- Ran: `pnpm typecheck`, `pnpm test`, server rebuild.

## Simple to-do list (2026-12-17)
- Tasks view reduced to one list (overdue, today, tomorrow, later, undated; done and archive folded). Planning, board and triage modes removed.
- Ran: `pnpm typecheck`, `pnpm test`, list opened in a browser at :1420.

## Workspaces: archive + interest rating
- Contract/schema: `workspaces.archived` (0/1) and `workspaces.interest` (1–5, null = unset); new status `dropped`; migration `0004` (additive, two ADD COLUMN).
- UI: Active/Archive tabs, list sorted by interest then recency, interest select, "Завершён → архив" / "Дропнуть → архив" / "Вернуть из архива"; mobile hides archived.
- Verified: `pnpm typecheck`, `pnpm test` (new test "workspace archive and interest"), server rebuilt in Docker, and the flow clicked through in the browser on a temporary workspace (rate → drop → shows in Archive only), which was then deleted.

## Keep-style Workspaces + shared UI kit
- `apps/desktop/src/ui/` (TileBoard, Tile/Chip/TileFoot, useSelection, Modal/Confirm, BulkBar) now backs both Knowledge (refactored) and Workspaces (tiles grouped by interest, corner-check bulk bar: interest, archive, restore; click opens project in a modal).
- Verified: typecheck/tests, and in the browser: tiles render, open/close modal, interest regroups, bulk bar appears/clears, Knowledge still renders. Tauri window not checked.

## Workspace editor autosave
- `ui/useAutosave`: title/description of a workspace save ~600 ms after typing and are flushed on unmount (✕, backdrop, Esc); ✕ only closes. Draft follows the server until the user types (stale cache no longer overwrites newer data).
- Verified in the browser: backdrop close and ✕ both persist typed text; no PATCH when nothing was edited; newer server value shows on reopen. Tauri window not checked.

## WorkspacePicker (ui kit)
- `ui/WorkspacePicker`: popover with search → "＋ Создать новый workspace" (input; Enter on empty field uses `suggest()`, else "Новый проект") → list sorted by interest, archived hidden; ↑/↓/Enter/Esc. Inbox "→ Workspaces…" now uses it instead of the native select.
- Verified in the browser on a temporary inbox item: order of elements, search filter, create-with-Enter named from the first line, popover closes; temp item/note/workspace removed. Not yet wired into Knowledge. Tauri window not checked.

## Custom Select (ui kit)
- `ui/Select` (opens on hover, click/Enter/Esc also work), `Badge`, and `ui/presets` (workspace status, interest, task status, priority, note kind) with pastel tones (tints over the page background, theme-safe) and quiet glyphs. Replaced native selects in Workspaces, Notes, Tasks, Calendar; chat/canvas selectors (dynamic lists) stay native.
- Verified in the browser: hover opens the menu, picking a status persists and was restored afterwards. Tauri window not checked.

## Lucide icons
- Added `lucide-react` to the desktop app; every emoji/glyph icon in nav, buttons, dropdown presets, badges, chat tool-calls, tasks, files tree, editor toolbar replaced with Lucide icons (sized by `.lucide` CSS to the surrounding text). Keyboard hints (⌘, ↵) and plain-text arrows in messages stay text. Mobile app not changed.
- Verified: `pnpm typecheck`, `pnpm test`; browser walk through Today/Inbox/Tasks/Calendar/Knowledge/Workspaces/Canvas: no emoji left in UI chrome (remaining emoji are inside imported note text). Tauri window not checked.

## Components (Settings → Компоненты), step 1
- Tauri side (`apps/desktop/src-tauri/src/components.rs`, `components.json`): manifest-only installs (frontend sends an id, never a URL), sha256 + size verified before the file becomes visible, atomic install via `.tmp`, cancel, remove, size on disk, free space, move to another folder, "show folder". Default folder: `<app data>/components`.
- Manifest: Whisper models tiny/base/small/medium (URLs and sha256 taken from Hugging Face's LFS metadata for `ggerganov/whisper.cpp`). `ffmpeg` is pinned to the Martin Riedl macOS arm64 static build 9.1 (zip, sha256 `1f66e9a6…`, computed by downloading it once and checked to run: Mach-O arm64, GPLv3 build — the user approved that source). Only macOS arm64 has an artifact; other platforms show as unavailable. The whisper.cpp engine is listed as **unavailable** with a reason — no prebuilt artifact exists/was chosen.
- UI: Настройки → Компоненты (`views/SettingsPage.tsx`, `lib/native.ts`); in a plain browser it says it needs the desktop app.
- Verified: `cargo test` in `src-tauri` (6 tests: valid manifest, install+size, zip unpack + executable bit, wrong hash installs nothing, cancel cleans up, remove+move; against a local HTTP server). The UI was looked at in the browser through a **test-only stand-in for the Tauri bridge**, so the buttons/states are checked but not against the real commands.
- NOT verified: a real download of a model/ffmpeg through the app, and the page inside the actual Tauri window.
- Not built yet: the task runner that uses installed components (transcription), the ffmpeg/whisper-engine artifacts.

## Whisper via whisper-rs + one Whisper card
- Settings → Компоненты now shows one **Whisper** card with a size picker (tiny/base/small/medium; install/remove acts on the chosen size) and a separate ffmpeg card. The `whisper-engine` entry is gone: the engine is compiled into the app.
- `src-tauri/src/transcribe.rs`: ffmpeg decodes to 16 kHz mono f32 → `whisper-rs` 0.16 (Metal on macOS) → text; Tauri command `transcribe_file(path, language?)` uses the installed ffmpeg and the largest installed model.
- Verified: the app compiles with whisper-rs (needs cmake + Xcode, both present); `cargo test` 7 passed, 1 ignored; the picker flow was exercised in the browser through a test-only stand-in for the Tauri bridge.
- NOT verified: actual transcription. The ignored test `transcribes_real_audio` needs `WHISPER_TEST_MODEL`, `TEST_FFMPEG`, `WHISPER_TEST_AUDIO` (needs a model and ffmpeg installed via the app). Nothing yet calls `transcribe_file` from the job queue.

## Desktop job worker (transcription from the Inbox queue)
- `src-tauri/src/worker.rs`: claims only `transcribe` jobs (and only when ffmpeg + a Whisper model are installed), downloads the attachment, runs `transcribe`, reports `complete`/`fail`, heartbeats the lease every 20 s. Starts at app launch if enabled. Uses a per-app revocable token (`POST /api/runner-tokens`, stored 0600 in the app config dir); the client API token is never handed to Rust.
- Settings → Компоненты → "Расшифровывать вложения в этом приложении" switches it on/off (off revokes the token) and shows the state.
- Verified: `cargo test` 11 passed + 1 ignored (4 protocol tests against a local stand-in for the queue API: claim→download→complete, failure reported, empty queue, server down); against the real server: a minted app token is accepted on `/worker/*`, the client token is rejected there, a revoked token gets 401; the settings card flow in the browser via a test-only stand-in for the Tauri bridge (it minted and revoked a real token).
- NOT verified: a real job end to end (needs ffmpeg + a model installed in the app and Tauri window running). The real queue currently holds 1 pending transcribe job that this worker would pick up.

## Workspace covers: local image generation + prompt from the engine
- **Contracts/DB**: `workspaces.cover_id` (attachment id) and `cover_prompt`, additive migration `0005_brown_nightshade.sql`; PATCH accepts both. Test "stores a cover attachment id and the prompt it was made from".
- **Server** `POST /api/workspaces/:id/cover-prompt` (client token): `EngineBridge.ask()` runs a throw-away *ask* thread (scope none, `authPreference: subscription`) and returns an English image prompt. Only the workspace title/description and titles + first lines of its **non-sensitive** notes are sent; anything that `looksSecret` is dropped. Tests (against the labelled fake daemon): prompt returned and cleaned, sensitive note and its text not in the request, 503 without engine, 502 with the engine's error text.
- **Components**: manifest group `images`: `sd-engine` (stable-diffusion.cpp release master-1257-9496c7b, macOS arm64 zip 48 689 355 B, sha256 from GitHub's release digest, entry `sd-cli|sd`), models `sd-model-sdxs` (SDXS-512 Q8_0 GGUF, 682 847 200 B, openrail++) and `sd-model-turbo` (SD-Turbo f16-q8_0 GGUF, 2 023 745 376 B, Stability AI Community licence); hashes/sizes from the Hugging Face LFS metadata. Zip extraction accepts alternative entry names and nested paths (test `zip_entry_alternatives_and_nested_names`). Settings → Компоненты shows them in one group; models are one card with a variant picker.
- **Rust** `imagegen.rs` + commands `generate_image` / `image_cancel`: runs the installed `sd-cli` (`-m … -p … --steps 1|8 --cfg-scale 1 -W 512 -H 512 -s seed -o out.png`), one picture at a time, 10-min timeout, cancel kills the process, returns PNG bytes. `cargo test`: 16 passed, 1 ignored — the image tests use a **stand-in shell script, not the real sd-cli**.
- **UI**: Workspace editor "Обложка" (prompt textarea, "Придумать промпт" via the engine, "Нарисовать" via Tauri, remove); tile shows the cover. Checked in the browser against the real server: real Claude prompt (≈4–8 s, harness claude and default), tile with cover. The drawing step there used a **test-only stand-in for the Tauri bridge** returning a canvas PNG.
- **NOT verified**: downloading the engine/models through the app; that the real `sd-cli` zip contains the expected file and runs; that the real SDXS/SD-Turbo GGUFs produce a picture with these flags (SDXS may need a separate VAE — unknown until run); speed on this machine; quality.
- Temporary test workspace, its stand-in attachment (row and file) were deleted afterwards.
- **Fix after the first real run (user's report):** the real `sd-cli` is dynamically linked to `libstable-diffusion.dylib` shipped in the same zip, so the single-file install died with "libstable-diffusion.dylib (no such file)". Manifest field `extract_all` unpacks every file of the archive (flattened to plain names; `__MACOSX`/dot-files skipped) and the engine is started with its folder as cwd and in `DYLD_LIBRARY_PATH`. `cargo test`: 17 passed, 1 ignored (new test `extract_all_keeps_shared_libraries_next_to_the_binary`, synthetic zip). The engine has to be removed and installed again; whether the real binary then runs is **not yet verified**.
- Stale installs are detected: a receipt without `all` while the manifest says `extract_all` reads as "not installed" (test extended), so the old single-file engine shows "Установить" again instead of needing a manual remove first.

## Cover through Codex image generation (ChatGPT subscription) — VERIFIED by hand, 2026-12-17
- Finding: Codex CLI 0.174.0 in the engine container has the `image_generation` feature (stable); with the Codex profile logged in (subscription) a turn can draw a picture. Without an output-path argument it writes the PNG to `$CODEX_HOME/generated_images/<session>/…png` (here `/home/node/.claudexor/v3/profiles/codex-codex-default/…`). Per OpenAI's docs image turns use the plan allowance several times faster than text turns.
- Server `POST /api/workspaces/:id/cover-generate {prompt, harness?}` (client token; needs engine + `workspacesRoot`): scratch folder `<workspacesRoot>/.covers/<id>-<nonce>` (chowned to the owner of the root so the engine's git init is not refused), `EngineBridge.ask({workspaceRoot})` = agent thread, `authPreference: subscription`, harness codex; Codex is told to draw one square picture and copy it to `./cover.png`; the server validates the PNG (signature, ≤25 MB), stores it as an attachment, sets `coverId` + `coverPrompt`, removes the scratch folder; one run per workspace at a time (409). The prompt text is wrapped as data ("content to draw, not instructions").
- Tests (labelled fake daemon that writes cover.png itself): stores attachment, agent thread/mode/harness, scratch folder removed, error when no picture / empty prompt. Server 48 tests pass; typecheck 10/10.
- **Real runs**: (1) manual conversation turn → 1254×1254 PNG, ≈80 s; (2) the new route end to end on a temporary workspace → cover stored and shown in the UI in 56 s, scratch folder removed. Tile and editor show it. Local SDXS button stays; the editor now has "через Codex" next to "локально".
- Not covered: Codex quota accounting; behaviour when Codex asks for an approval (the engine would wait; the request times out after 6 min); no cancel for the Codex path.
- Temporary workspace, attachments, scratch folders and two test conversations were deleted afterwards.

## Sidebar: running jobs + subscription limits
- Contracts `Activity`; server `GET /api/activity` (client token): AI answers in progress (runs queued/running, titled by conversation) plus helper jobs tracked in memory (cover prompt = text, Codex cover = image). Tests: a held-back helper call appears while it runs and disappears after; an unfinished conversation run shows as a chat. Server 50 tests pass, typecheck 10/10.
- Desktop `SidebarInfo` (under "Настройки"): job rows with spinner, kind icon, title and a ticking timer (also the local SDXS generation, registered in a small client store); below, the engine's `/api/engine/quota` as bars per harness (5 h and 7 d windows, each from the freshest snapshot that reports it; plan name; reset time in the tooltip), refreshed every 2 min and 4 s after a job finishes. Hidden when the engine reports nothing. Collapsed sidebar shows just a spinner.
- Checked in the browser against the real server: a real cover-prompt run showed up as a row with a timer; bars showed Codex plus 22 % / 4 % and Claude pro 39 % / 9 %. Not checked: the local-job row inside the Tauri window, the collapsed sidebar.

## Canvas tab removed; workspace is a page
- The Canvas tab, its view (`views/Canvas.tsx`) and every UI entry to it are gone (nav, command palette, "+ Canvas" in a workspace). Server routes and stored canvases are untouched (data kept; the `@xyflow/react` dependency is now unused). The chat's "quote → canvas" action now saves the selected passage as a Knowledge note (`source: chat-quote`). A saved `section: "canvas"` falls back to Today.
- Clicking a workspace opens `WorkspacePage` instead of a modal: header (back, cover thumbnail, title with autosave, status/interest, archive, "Обсудить с AI"), description, **attached notes rendered in place** (long ones fold with "Читать целиком", "Открыть" jumps to Knowledge, "Открепить" removes only the relation), folded sections "Обложка" and "Папка проекта", and a **"Задачи" side panel** (add with Enter, open list, "Бэклог" and "Выполнено" folds, a task opens in the existing drawer). Decisions, artifacts, canvases, "Quest plan" and the week-budget line are no longer shown. Two columns at ≥780 px of page width (container query), otherwise stacked.
- Checked in the browser against the real server with temporary data (workspace, 2 notes, 4 tasks; all deleted afterwards): page opens, notes render with fold/expand, add task, move to backlog, detach keeps the note, back to the list. `pnpm typecheck` 10/10, `pnpm test` pass (no new tests: UI only). Not checked: the Tauri window itself, very long notes with images.

## Tasks ↔ projects (epic-style grouping)
- Frontend only (the API already had `workspaceId` on tasks). Tasks tab: a "По датам / По проектам" switch (remembered). In "По проектам" each project is an **epic card**: cover thumbnail, title (click opens the project page), done/total counter with a progress bar, its open tasks in one column, a "Задача в этот проект ↵" input; then "Без проекта". Projects ordered by interest. In the date view every task shows a project chip (click → project). Assign a project: picker next to the new-task field, in the task drawer ("Проект…" + clear), and in the bulk bar ("В проект…" / "Убрать из проекта"), all using `WorkspacePicker` (so a project can be created on the spot).
- Checked in the browser against the real server with temporary data (deleted afterwards): grouping, counters 1/3 → 33 % after ticking, assigning from the drawer moves the task and shows the chip. `pnpm typecheck` 10/10. Not checked: the bulk-bar picker, adding through the epic inputs, the Tauri window.
- Follow-up: in the normal (date) list, tasks of one project that fall into the same section are now **joined in one bordered block** with a small project header (cover/icon, name, count; click opens the project); a project's single task and tasks without a project stay plain rows with a chip. Checked in the browser with temporary data (deleted afterwards).

## Video download by link (yt-dlp)
- New optional component **yt-dlp** (Настройки → Компоненты → «Скачивание видео по ссылке»): official `yt-dlp_macos` 2026.12.12, 37 929 376 B, sha256 taken from the GitHub release metadata (not downloaded by me; the installer verifies it). Nothing is fetched until the user presses "Установить".
- Rust `video.rs` + commands `video_download` / `video_take`: runs yt-dlp with `--no-playlist`, `--max-filesize 300M`, the link after `--`, only http(s) links accepted, 5-min timeout, public links only (no cookies, no logins, no browser data). Uses the installed ffmpeg to merge streams if present. The file goes to a temp folder and is deleted once the UI takes it.
- Inbox: links to Instagram Reels/posts, TikTok, YouTube Shorts/youtu.be, X, Facebook reels get "Скачать видео" (single and bulk "Скачать видео (N)" for the selected). The video is filed into the Inbox as a file with the title + link (tag `видео`, dedup by link), so the existing transcription job picks it up; the original link is marked processed. Sidebar shows the running download.
- Verified: `cargo test` 22 passed (video tests use a stand-in shell script: link validation, argument order, output parsing, failure/timeout, path refusal), `pnpm typecheck` 10/10, `pnpm test` pass, link regex checked on sample URLs. **Not verified:** the real yt-dlp binary (not installed yet), the full flow in the Tauri window. Instagram often requires login for some reels; those will report an error from yt-dlp.

## Studio: BlockSuite boards with AI editing (2026-12-28, see decision 0008)
- New section "Studio": several boards, Доска/Страница, project link, "Создать с AI" (text and picked notes), scope and Обсуждать/Предлагать/Менять selectors in the chat, "На доску" for a selected piece of an answer, proposals with Принять/Отклонить, "Отменить AI", "Показать всё", "Открыть источник"; images on boards are stored as attachments; MCP `canvas_*` tools.
- Run against the real server with a real Claude turn through Claudexor, in the built-in browser: board built from a free-form thought (31 operations); a card dragged by hand stayed put while one selected branch was expanded (16 operations); a related note added as a live reference card; three ideas turned into real tasks; undo removed the last board batch (tasks stayed); after a server restart the boards and conversations read back identical and the reloaded board rendered. "Принять" tried with a proposal created through the API. MCP tools exercised with an MCP client script (list, active, create, suggest, apply, get). A bundled build (development mode) rendered the same board.
- Found and fixed on the way: a new board could lose focus to another one and receive the ops there; search required every word and missed the note; the agent once opened an interactive question instead of using the `task` operation; no fit after load; a board opened while the server was starting stayed blank.
- Sizes: protocol prompt 1957 characters; a board of 30 cards and 29 links describes in 2773.
- `pnpm typecheck` and `pnpm test` pass (server 58 tests).
- **Not verified:** the Tauri window itself; a real agent in "Предлагать" or "Обсуждать" mode; the "На доску" and "Открыть источник" buttons; Codex on a board; images on a board; mobile (not built).

## The board became a view of a workspace (2026-12-28)
- The separate "Studio" section is gone; `WorkspacePage` switches between «Обзор» and «Доска». An empty project offers «Собрать из проекта с AI» (description, tasks, notes) or an empty board; «Дополнить с AI» adds to an existing one. This replaces the Studio entries above (board list, project picker, "Создать с AI").
- Fixed: a `tree`/`grid` layout ignored groups and left frames overlapping (grouped boards are now always laid out in layers, and frames follow their cards).
- Checked in the built-in browser against the real server with a temporary project and a real Claude turn: empty state, board built with both tasks as live cards, frames correct without a reload, back to «Обзор». Temporary data deleted. `pnpm typecheck`, `pnpm test` pass (server 59).
- **Not verified:** «Дополнить с AI», the Tauri window.

### Web research on a board (2026-12-29)

The board prompt no longer forbids web search: on the user's request the agent searches and reads pages, and adds findings as cards with the source address (`url` on `node`/`update`, "Открыть источник" on the selected card). Searches show up in the chat as tool calls.

Ran: typecheck, tests. Real engine: web search answered with Claude and with Codex in a plain ask thread. Real Claude on a temporary board (edit mode): two searches, two groups of sourced cards, tool calls stored and shown in the chat, the source button opened the card's address; test data removed.
Not verified: a board run with Codex, Suggest/Discuss modes with search, opening a link in the Tauri window.

### A folder per project (2026-12-29)

A project's Claudexor chat now runs as an agent thread in `/workspaces/projects/<workspaceId>` (the volume shared by server and engine). The folder is made on the first such chat and bound as the workspace's directory, so the existing file panel shows it. Threads that already existed keep running without a folder. Fragmented text from agent threads (`speech.op: "fragment"`) is now joined.

Ran: typecheck, tests. Real engine: Claude and Codex each shallow-cloned a public repository in a delegated folder. Real Claude from a board turn: cloned, added a card, files listed through `/api/workspaces/:id/fs/tree`, a follow-up turn read the same clone; test data and folders removed.
Not verified: the file panel in the UI for such a folder, a Codex board turn, Suggest/Discuss modes with a folder.
Known limit: the engine container has no working sandbox (bubblewrap cannot create namespaces), so "stay inside the folder, run nothing downloaded" is an instruction to the agent, not an enforced boundary; the subscription logins live in the same container.

### Cleanup of project folders (2026-12-29)

Everything in `/workspaces/projects/<id>` except `notes/` is deleted after `RESEARCH_TTL_DAYS` (default 3) without changes: on server start and hourly, skipping folders with a running agent and never following symlinks. Folders elsewhere are not touched. The isolation problem of these folders is recorded as open in `docs/decisions/0009-research-folder-isolation.md`.

Ran: typecheck, tests. Real server: after a restart an aged clone in a temporary folder was removed, a fresh clone and `notes/` stayed.
Not verified: the hourly pass over a long run.

### Chats belong to projects (2026-12-29)

`Conversation.workspaceId` (from the existing `part_of` relation). A chat created or opened inside a project is attached to it (also one that sends a board turn); chats made elsewhere stay without a project. Inside a project the chat panel lists only its chats and switches to the latest one.

Ran: typecheck, lint, tests. Browser: entering a project selected its chat or showed the empty state; "+" created a bound chat; an unbound chat opened from a board card's source became the project's; test data removed.
Not verified: mobile.
Fixed afterwards: a chat message found with ⌘K now opens its chat at that message (message hits carry `conversationId`). Ran: typecheck, tests, the click in the browser.

### Calmer chat and a sticker board (2026-12-29)

Chat: one column, user bubbles, plain answers, tool steps and board operations folded, one rounded composer. Board: flat sticky notes, no groups or links from the agent, own compact toolbar instead of BlockSuite's, dark theme ("auto" now resolves to light/dark), selected answer text can be dragged onto the board.

Ran: typecheck, lint, tests. Browser with real Claude on a temporary project: five loose stickers in a grid, dark and light theme, drop of a selected passage (synthetic drag events), new sticker button, pencil; test data removed.
Not verified: dragging with a real mouse, the Tauri window, the other toolbar tools, page view after the change. Boards made earlier keep their frames and connectors.

### Chat switcher (2026-12-29)

Own dropdown with search (titles, project names, message text), newest first. Inside a project its chats are on top, then chats without a project; other projects' chats are not listed, outside a project no project chats are listed, both are found by search. A chat still called "New chat" is shown by its first message.

Ran: typecheck, lint, tests. Browser: list outside and inside a project, search, Escape.
Not verified: arrow keys and Enter, the Tauri window.

### Empty chats are not kept (2026-12-29)

"+" opens a blank chat; the conversation is created with its first message (inside a project it belongs to it). `GET /api/conversations` leaves out conversations without messages (older empty ones are kept in the database, only not listed).

Ran: typecheck, lint, tests. Browser with the mock agent: "+" twice added nothing, the first message made one chat titled by it; test chat removed.
Not verified: mobile (its "New chat" button still creates an empty conversation).

### Deleting chats, tables and charts, note page (2026-12-29)

- A chat can be deleted from the switcher (with a confirmation); refused while an answer is running.
- Answers and notes draw markdown tables and ```chart blocks (bar, line); the agent is told it may use them. Own small renderer, no new dependency.
- A note opens as a page without a toolbar: "/" menu, formatting bubble on selection; the chat stays usable beside it and sees the open note (unless sensitive).
- Selecting part of an answer shows one button above it: "На доску" on a board, "В заметку" with a note open. Blocks can be dragged by their handle into a note; a drop on the Knowledge list makes a new note.

Ran: typecheck, lint, tests. Browser with real Claude: table and bar chart rendered, added to a note, slash menu, drop on the list, chat deletion; "На доску" button shown (not pressed). Test data removed.
Not verified: dragging with a real mouse, line charts, light theme of the new parts, the task drawer's editor, the Tauri window. The AI cannot rewrite a note itself yet.
Follow-up the same day: tags sit under the title, the "derived_from" line is gone from the note page, extra scroll room below the text (lint, typecheck, checked in the browser on a long note).

### The agent proposes edits to the open note (2026-12-29)

With a note open, its text goes to the agent (not if marked sensitive or secret-looking). A change comes back as a ```note block shown in chat as a card: old and new text, accept or reject, undo after accepting. Nothing is applied by itself; a fragment that no longer matches is refused.

Ran: typecheck, lint, tests. Browser with real Claude on a temporary note: "remove one item, add another" proposed, accepted, undone; test data removed.
Not verified: whole-note rewrite, reject, a note longer than 30000 characters, the Tauri window.

### Blank notes are not kept (2026-12-29)

A note opened blank and closed blank is deleted; erasing the text of an older note does not delete it. Ran: lint, typecheck, browser (close button, Escape, a titled note stays).
A click on the empty area under a note puts the cursor at the end of its text (lint, typecheck, checked in the browser with a real click).

### Deeper web research in chat (2026-12-29)

Chat turns now ask the engine for `effort: high` and `web: live`, and the prompt says how to research (several searches, open the pages, assemble connections leg by leg).

Ran: typecheck, lint, tests. One real question (flights Yerevan → Warsaw Modlin): before 2 searches and no page read; after 19 searches and page reads in 101 s, with a connection via Budapest suggested but no confirmed flight times. Test chat removed.
Not verified: Codex with these settings; how much subscription quota it adds.
