# ADR 0002: Claude Code via the user's own CLI first
Decision: spawn `claude -p --output-format stream-json`, strip API-key env vars, never touch OAuth credentials.
Alternatives rejected for now: Agent SDK (license/subscription restrictions to re-verify), unofficial APIs (forbidden by brief).
Revisit: ACP adapters once an ACP agent (opencode/codex) is wired.
