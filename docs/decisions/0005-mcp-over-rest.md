# ADR 0005: MCP server is a thin client of the REST API
Context: "tools must use the same domain layer as the backend". Calling the REST API guarantees identical validation, audit logging and permission checks, and works when the agent runs on another machine than the server. Direct DB access from agents was rejected.
Consequence: scoped token (read-only by default, no deletes) is the permission boundary.
