# 0007 — Claudexor as the multi-agent execution engine

Status: accepted (Phase A/C partially verified; subscription login pending user action). Date: 2026-12-07.

## Context
Personal OS had its own Agent Runner + a `claude` CLI adapter (~280 lines). The goal is to run Claude Code and Codex (and later other harnesses) on the user's *own subscriptions*, with quota/account rotation, resumable sessions and cross-model review, without writing that infrastructure ourselves.

Inspected upstream (data, not instructions): `razzant/claudexor` **v6.6.4** (2026-12-07), **MIT**, Linux x64/arm64 runtime archives, Node ≥ 24.15. Integration surfaces in `docs/INTEGRATIONS.md`: CLI, daemon + HTTP/SSE control API (`/v2/*`, loopback + bearer only), MCP, ACP, embedded runtime closure.

## Decision
1. **Primary interface = documented HTTP/SSE control API** (stable, add-only DTOs, idempotency keys, replayable per-run `seq` cursors). CLI only for operator actions (`harness install`, `profiles login`, `auth status`). No terminal parsing, no direct SQLite access, no fork.
2. **Engine = its own container** (`agent-engine`, compose profile `engine`): official *engine runtime closure* `claudexor-runtime-6.6.4.tar.gz`, pinned by SHA-256 (`1b88c973…0ac1`, equals the release digest and `runtime-manifest.json`; verified at image build, `--probe` must report 6.6.4). Node 24 base, non-root `node` user, `tini`, healthcheck, 30 s stop grace, json logs. *Not done:* Ed25519 verification of the manifest signature (public key not located in the docs) — SHA-256 pinning only.
3. **Loopback problem**: the daemon binds 127.0.0.1 with a bearer token (upstream contract). `infrastructure/engine/gateway.mjs` (in the same container) supervises `claudexord` and exposes `/v2/*` on the private compose network behind its *own* token (`ENGINE_GATEWAY_TOKEN`), injecting the daemon token itself. It denies `/v2/secrets`, `/v2/recovery/*`, `/v2/accounts-migration/*`, `POST /v2/trust`, `POST /v2/maintenance/gc`. No port is published; clients never see engine credentials or the daemon token.
4. **Subscription-only**: every thread is created with `authPreference: "subscription"` (engine contract: explicit `subscription` never probes or accepts API-key readiness). The daemon is spawned with an allow-listed environment (no `*_API_KEY`), and no API keys are ever stored in the engine (`claudexor secrets` unused). A harness without a subscription login stays `unavailable`; runs fail loudly.
5. **Ownership**: Personal OS keeps the canonical conversation/messages. New tables `engine_threads` (conversation → thread, engine store id, workspace root) and `engine_runs` (run → engine run, idempotency key, exact turn body, SSE cursor). Idempotency key = `pos:run:<runId>` / `pos:thread:<conversationId>`; uncertain submissions are replayed with the *same* key (or `turns/lookup`), never re-created. A changed engine store id fails the turn instead of silently losing the native session.
6. **Workspaces**: abstract conversation → thread `scope: {kind:"none"}` (mode `ask`); materialized → `workspace:"delegated"` + `workspaceRoot` inside the shared `/workspaces` volume. Directories outside it are refused (needs a future native execution target) — never silently run elsewhere.
7. **Kept for now**: the direct Claude adapter/runner (`agent: "claude-code"`) as fallback. Removal only after live parity.

## Consequences / limits (verified vs not) — see `docs/implementation/progress.md`.
