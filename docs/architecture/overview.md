# Architecture overview

Status: **Phase 0 vertical slice implemented** (see `docs/implementation/progress.md`).

```mermaid
flowchart TD
    Desktop[Desktop: Tauri + React] -->|HTTP + WS| Server
    Mobile[Mobile: Expo] -->|HTTP + WS| Server
    subgraph Docker
      Server[Backend: Fastify + SQLite]
    end
    Runner[Agent Runner on HOST] -->|long-poll claim, POST events| Server
    Runner --> Claude[claude CLI headless]
    Runner --> Mock[Mock adapter - explicit fake]
    Runner -.planned.-> ACP[ACP agents: Codex / OpenCode]
    Server --> DB[(SQLite)]
```

## Key decisions realised so far
* **Server is the single source of truth** (conversations, messages, tool calls, runs, native session ids).
* **Runner is outbound-only**: it long-polls `POST /runner/claim` and posts events back. No inbound port on the
  runner machine, so the same protocol works for a host Mac now and a VPS later, and the server can sit in Docker
  while the runner uses host CLIs and subscription login.
* **Events are idempotent**: runner numbers events per run (`seq`); the server ignores `seq <= last_seq`.
* **Liveness**: runner heartbeats every 5 s while idle in a run; a run silent for 120 s is failed ("runner lost").
* **Cancellation** is cooperative: `POST /api/runs/:id/cancel` → flag → runner sees it in the response to its next
  event post → aborts the child process → `/runner/runs/:id/cancelled`.
* **One native session per (conversation, agent)**. Switching agent hands prior turns over as plain context
  (wrapped as data) instead of pretending sessions are interchangeable.
* **Realtime**: WebSocket, first frame must be `{type:"auth", token}`. Clients refetch on every (re)connect so a
  missed event never leaves a stale view.
* **Shared code**: `@pos/contracts` (zod), `@pos/api-client` (fetch+WebSocket client and a pure event reducer used by
  desktop and mobile). UI components are *not* shared between DOM and React Native.

## Not yet implemented
Everything outside the chat slice: Inbox, notes, workspaces, canvas, organizer, local processing, MCP server,
approvals, Telegram. See the roadmap.
