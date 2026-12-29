# 0009 — Isolation of agents that study downloaded repositories

Status: **open — needs a decision.** Date: 2026-12-29.

## Problem
Project chats run as agent threads in `/workspaces/projects/<workspaceId>` inside the `agent-engine` container, where they clone repositories and read web pages. Nothing enforces the folder boundary: bubblewrap cannot create namespaces in this container (Codex reports it and carries on), and the same container holds the subscription logins (`engine-home`). "Run nothing downloaded, stay inside the folder" is only an instruction in the prompt, so text in a hostile repository or page could talk the agent into reading those files or sending data out.

## Until it is decided
Do not ask the agent to study repositories you do not trust at all.

## Options to weigh
- Make the engine's own sandbox work (user namespaces / seccomp profile for the container) and ask for `workspace_write` access.
- A separate engine container for research with its own login, without access to the app's volumes.
- Fetch repositories outside the agent and give it a read-only copy.
- Restrict outbound network from the engine to the providers and known code hosts (breaks open web research).

None of these has been tried.
