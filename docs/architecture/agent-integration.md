# Agent integration

## Findings (checked 2026-12-06 on the dev machine)
| Candidate | State here | Notes |
|---|---|---|
| `claude` CLI 2.1.322 headless (`-p --output-format stream-json --include-partial-messages --resume`) | installed, **not logged in** | Officially supported way to use a Claude subscription from your own tooling. Chosen for Phase 0. |
| Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) | not used | License is "see README" (Anthropic commercial terms). Subscription use by third-party apps is restricted; re-read terms before adopting. |
| `@agentclientprotocol/claude-agent-acp` 0.16.2, Apache-2.0 | not installed | ACP adapter over the Agent SDK. Candidate for a generic ACP adapter. Same subscription caveat as the SDK. |
| `opencode` 1.18.35 | installed | Has `opencode acp` (ACP server) and `opencode serve`. Best near-term proof of a generic ACP adapter. |
| Codex CLI (`@openai/codex`) | **not installed** | Has app-server / ACP routes; not evaluated because the binary is absent. |

## What is implemented
`packages/agent-adapters`:
* `AgentAdapter` (`isAvailable`, `capabilities`, `run(ctx) -> AsyncIterable<AgentEvent>`), normalised events from `@pos/contracts`.
* `ClaudeCliAdapter`: spawns the user's own `claude`; **strips `ANTHROPIC_API_KEY`/`ANTHROPIC_AUTH_TOKEN`** from the child env so a paid key can never be used silently; read-only tools by default (`Read,Glob,Grep`); resumes via native session id.
* `MockAdapter`: explicit fake (`[MOCK AGENT — not an AI]`), for tests and offline dev.

## Not verified (honest)
* The Claude parser is unit-tested on **hand-written** fixtures of the documented stream-json shape. It has **not**
  been run against a live session because Claude Code is not logged in. First action after `claude auth login`:
  run a real turn, capture the stream, replace the fixtures.
* Session resume after runner restart, tool-call rendering with real tools: unverified.
* Approvals: headless `claude -p` cannot prompt. Phase 3 needs either `--permission-prompt-tool` (an MCP tool that
  asks our server) or an ACP adapter with `session/request_permission`.

## Next
1. Generic ACP adapter (start with `opencode acp`), then Codex once installed.
2. Approval workflow through the server (`ApprovalRequested` event + `respondToApproval`).
3. Linux runner image for the VPS (needs its own `claude auth login`; credentials are never copied between machines).
