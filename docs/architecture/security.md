# Security (current state + plan)

Implemented:
* Separate bearer tokens for clients (`API_TOKEN`) and runners (`RUNNER_TOKEN`), constant-time compare; server refuses to start with placeholder tokens.
* WebSocket auth via first frame (token not in URL/logs).
* Agent env strips API keys (no silent paid usage). Default Claude tools are read-only.
* Imported/previous-turn context is wrapped as data (`<previous_conversation>`) when handed to another agent.

Known gaps (do not expose beyond localhost/LAN yet):
* Tokens are static and the desktop stores its token in `localStorage`; mobile uses SecureStore.
* Plain HTTP; no TLS. Needed before VPS (reverse proxy + HTTPS).
* Runner trusts `cwd` from the server; no allow-list of directories or path-traversal guard yet.
* No audit log, no approval flow, no scoped tokens, no sensitive-content filter for AI context.
* CORS is open (`origin: true`) for dev.

## Added in the second session
* Scoped MCP token: reads always, writes only if `MCP_WRITE=1`, **never DELETE**, cannot decide approvals.
* Approvals: agent tools beyond the read-only allow-list block on a server-side approval that only the full client token can resolve; timeout = deny.
* Audit log of every mutating call with actor (`client|mcp|runner|worker`) — `GET /api/audit`.
* Context builder excludes notes flagged *sensitive* and anything matching secret patterns (keys, tokens, private keys); user previews exactly what is sent.
* File storage is content-addressed with a traversal guard (tested).
* Imported/quoted context is wrapped as data.
Still open: no TLS, no per-runner tokens, MCP token reaches the agent's MCP subprocess env (blast radius = the scoped token), Telegram bot token handling is plain env, audit log is not tamper-evident.

## Files / git / terminal (Phase 7)
`/api/workspaces/:id/{fs,git,exec}` are **client-token only** (MCP → 403, runner token is not valid on `/api`) and confined to `WORKSPACES_ROOT` (realpath check against `..` and symlinks). `exec` is arbitrary shell as the server's user inside the container: anyone holding `API_TOKEN` has it. Mitigations: container isolation, no secrets mounted besides the data volume, 30 s timeout, output cap, audit-logged. Do not expose the server publicly without TLS (Phase 8).
