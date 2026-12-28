# ADR 0001: Runner pulls work from the server
Context: server runs in Docker, agents need host CLIs/subscription login, later a VPS.
Decision: runner long-polls `/runner/claim` and posts events; no inbound connection to the runner.
Consequences: works behind NAT; ≤0.4 s claim latency; polling load negligible for one user; WebSocket upgrade possible later.
